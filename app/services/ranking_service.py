"""세 게임(SUDOKU / BINGO / LUCKY) 통합 랭킹 서비스 (MODULE 6).
- SUDOKU 실력 랭킹과 LUCKY 무작위 복불복 결과를 명확히 분리
- 전체 / 친구 / 게임별 / 주간 / 월간 랭킹 + 통합 활동 점수 제공
"""
from __future__ import annotations

from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional

from app import db
from app.services.friends_service import get_friend_ids


def _since_iso(period: str) -> str:
    now = datetime.now(timezone.utc)
    if period == "weekly":
        return (now - timedelta(days=7)).isoformat(timespec="seconds")
    if period == "monthly":
        return (now - timedelta(days=30)).isoformat(timespec="seconds")
    return ""


def get_rankings(
    *,
    category: str = "overall",  # overall | sudoku | bingo | lucky
    scope: str = "all",         # all | friends
    period: str = "all",        # all | weekly | monthly
    viewer_user_id: Optional[str] = None,
) -> Dict[str, Any]:
    since = _since_iso(period)
    allowed_uids: Optional[set[str]] = None
    if scope == "friends" and viewer_user_id:
        allowed_uids = set(get_friend_ids(viewer_user_id)) | {viewer_user_id}

    with db.get_conn() as conn:
        profiles = {r["id"]: dict(r) for r in conn.execute("SELECT id, username, nickname, avatar_emoji, avatar_color FROM profiles").fetchall()}
        if since:
            rows = conn.execute("SELECT * FROM game_history WHERE played_at >= ?", (since,)).fetchall()
        else:
            rows = conn.execute("SELECT * FROM game_history").fetchall()

    agg: Dict[str, Dict[str, Any]] = {}
    for r in rows:
        uid = r["user_id"]
        if uid not in profiles:
            continue
        if allowed_uids is not None and uid not in allowed_uids:
            continue
        if uid not in agg:
            p = profiles[uid]
            agg[uid] = {
                "user_id": uid,
                "username": p["username"],
                "nickname": p["nickname"],
                "avatar_emoji": p["avatar_emoji"],
                "avatar_color": p["avatar_color"],
                # 통합 활동 점수
                "activity_points": 0,
                "total_plays": 0,
                # SUDOKU (실력 지표 — 복불복과 완전 분리)
                "sudoku_completed": 0,
                "sudoku_wins": 0,
                "sudoku_score": 0,
                "sudoku_time_sum": 0,
                "sudoku_avg_time": 0,
                # OMOK (실력 대국)
                "omok_plays": 0,
                "omok_wins": 0,
                "omok_score": 0,
                "omok_win_rate": 0.0,
                # BINGO
                "bingo_plays": 0,
                "bingo_completed": 0,
                "bingo_first_places": 0,
                "bingo_win_rate": 0.0,
                # LUCKY (무작위 복불복 — 실력 랭킹과 분리)
                "lucky_plays": 0,
                "lucky_picked": 0,
                "lucky_wins": 0,
            }

        item = agg[uid]
        item["activity_points"] += int(r["activity_points"])
        item["total_plays"] += 1
        cat = r["game_category"]

        if cat == "sudoku":
            if r["completed"]:
                item["sudoku_completed"] += 1
                item["sudoku_time_sum"] += int(r["elapsed_seconds"])
            if r["won"]:
                item["sudoku_wins"] += 1
            item["sudoku_score"] += int(r["score"])
        elif cat == "omok":
            item["omok_plays"] += 1
            if r["won"]:
                item["omok_wins"] += 1
            item["omok_score"] += int(r["score"])
        elif cat == "bingo":
            item["bingo_plays"] += 1
            if r["completed"]:
                item["bingo_completed"] += 1
            if r["is_first_place"]:
                item["bingo_first_places"] += 1
        elif cat == "lucky":
            item["lucky_plays"] += 1
            if r["is_picked"]:
                item["lucky_picked"] += 1
            if r["won"]:
                item["lucky_wins"] += 1

    entries = list(agg.values())
    for e in entries:
        if e["sudoku_completed"] > 0:
            e["sudoku_avg_time"] = int(round(e["sudoku_time_sum"] / e["sudoku_completed"]))
        if e["bingo_plays"] > 0:
            e["bingo_win_rate"] = round((e["bingo_first_places"] / e["bingo_plays"]) * 100.0, 1)
        if e["omok_plays"] > 0:
            e["omok_win_rate"] = round((e["omok_wins"] / e["omok_plays"]) * 100.0, 1)
        e.pop("sudoku_time_sum", None)

    if category == "sudoku":
        entries = [e for e in entries if e["sudoku_completed"] > 0 or e["sudoku_score"] > 0]
        entries.sort(key=lambda e: (-e["sudoku_score"], -e["sudoku_wins"], e["sudoku_avg_time"] or 99999))
    elif category == "omok":
        entries = [e for e in entries if e["omok_plays"] > 0]
        entries.sort(key=lambda e: (-e["omok_wins"], -e["omok_win_rate"], -e["omok_score"]))
    elif category == "bingo":
        entries = [e for e in entries if e["bingo_plays"] > 0]
        entries.sort(key=lambda e: (-e["bingo_first_places"], -e["bingo_win_rate"], -e["bingo_completed"]))
    elif category == "lucky":
        entries = [e for e in entries if e["lucky_plays"] > 0]
        entries.sort(key=lambda e: (-e["lucky_wins"], -e["lucky_picked"], -e["lucky_plays"]))
    else:
        # 전체 랭킹: 통합 활동 점수 기준 (복불복 무작위 당첨은 스도쿠 실력 점수와 분리 표기)
        entries.sort(key=lambda e: (-e["activity_points"], -e["sudoku_score"], -e["bingo_first_places"]))

    for idx, e in enumerate(entries, start=1):
        e["rank"] = idx

    return {
        "category": category,
        "scope": scope,
        "period": period,
        "note": (
            "스도쿠 실력 랭킹은 복불복 무작위 당첨 결과와 완전히 분리되어 집계됩니다."
            if category == "sudoku"
            else "오목 실력 랭킹은 AI 대전 및 친구 1:1 대결의 승수·승률 기준으로 집계됩니다."
            if category == "omok"
            else "전체 랭킹은 4개 게임(스도쿠·오목·빙고·복불복)의 통합 활동 점수 기준이며, 게임별 세부 성적이 분리 제공됩니다."
        ),
        "rankings": entries[:50],
    }
