"""FRIENDS LUCKY 7종 미니게임 + 사용자 지정 복불복 + 서버 공정 난수 검증 엔진 (MODULE 2, 3, 5)."""
from __future__ import annotations

import json
import time
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Set

from app import db
from app.fairness import (
    fair_choice,
    fair_sample_unique,
    fair_shuffle,
    fair_uniform,
    generate_seed_pair,
    seeded_rng,
    verify_seed,
)

LUCKY_GAME_TYPES = {
    "roulette": "룰렛",
    "draw_lots": "제비뽑기",
    "ladder": "사다리 타기",
    "bomb": "폭탄 돌리기",
    "random_order": "랜덤 순서 정하기",
    "random_winner": "랜덤 당첨자 뽑기",
    "dud_pick": "꽝 뽑기",
    "custom": "나만의 복불복",
}


def _get_room(conn, room_code: str):
    row = conn.execute("SELECT * FROM lucky_rooms WHERE room_code = ?", (room_code.strip().upper(),)).fetchone()
    if not row:
        raise ValueError("복불복 게임방을 찾을 수 없습니다.")
    return row


def create_lucky_room(
    host: Dict[str, Any],
    *,
    game_type: str,
    title: str = "",
    max_players: int = 20,
    settings: Optional[Dict[str, Any]] = None,
) -> Dict[str, Any]:
    if game_type not in LUCKY_GAME_TYPES:
        raise ValueError(f"지원하지 않는 복불복 게임 유형입니다: {game_type}")
    max_players = max(2, min(20, int(max_players)))
    rid = db.new_id("lky")
    ts = db.now_iso()
    room_title = title.strip() or f"FRIENDS LUCKY · {LUCKY_GAME_TYPES[game_type]}"
    cfg = {
        "participants_names": [],
        "outcomes": ["당첨!", "커피 쏘기", "간식 당번", "통과", "벌칙 수행"],
        "winner_count": 1,
        "dud_count": 1,
        "penalty_text": "벌칙 당첨 (커피 쏘기)",
        "reward_text": "안전 통과",
        "reveal_mode": "one_by_one",
        "duration_sec": 12,
        "turn_limit_sec": 5,
        "theme": "neon",
        "sound_enabled": True,
        **(settings or {}),
    }

    with db.get_conn() as conn:
        code = db.gen_room_code(4)
        for _ in range(30):
            if not conn.execute("SELECT 1 FROM lucky_rooms WHERE room_code = ?", (code,)).fetchone():
                break
            code = db.gen_room_code(4)
        conn.execute(
            """
            INSERT INTO lucky_rooms (id, room_code, host_id, game_type, title, max_players, status, round_no, state_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 'waiting', 1, '{}', ?)
            """,
            (rid, code, host["id"], game_type, room_title, max_players, ts),
        )
        conn.execute(
            """
            INSERT INTO lucky_participants (id, room_id, user_id, display_name, avatar_emoji, is_ready, is_host, joined_at)
            VALUES (?, ?, ?, ?, ?, 1, 1, ?)
            """,
            (db.new_id("lp"), rid, host["id"], host["nickname"], host["avatar_emoji"], ts),
        )
        conn.execute(
            "INSERT INTO lucky_game_settings (room_id, settings_json, updated_at) VALUES (?, ?, ?)",
            (rid, json.dumps(cfg, ensure_ascii=False), ts),
        )

    return get_lucky_room_state(code, host["id"])


def join_lucky_room(room_code: str, user: Dict[str, Any]) -> Dict[str, Any]:
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        room = _get_room(conn, code)
        existing = conn.execute(
            "SELECT * FROM lucky_participants WHERE room_id = ? AND user_id = ?", (room["id"], user["id"])
        ).fetchone()
        if not existing:
            cnt = conn.execute("SELECT COUNT(*) AS c FROM lucky_participants WHERE room_id = ?", (room["id"],)).fetchone()["c"]
            if cnt >= int(room["max_players"]):
                raise ValueError(f"최대 참여 인원({room['max_players']}명)을 초과했습니다.")
            conn.execute(
                """
                INSERT INTO lucky_participants (id, room_id, user_id, display_name, avatar_emoji, is_ready, is_host, joined_at)
                VALUES (?, ?, ?, ?, ?, 0, 0, ?)
                """,
                (db.new_id("lp"), room["id"], user["id"], user["nickname"], user["avatar_emoji"], db.now_iso()),
            )
    return get_lucky_room_state(code, user["id"])


def toggle_lucky_ready(room_code: str, user_id: str, ready: Optional[bool] = None) -> Dict[str, Any]:
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        room = _get_room(conn, code)
        part = conn.execute(
            "SELECT * FROM lucky_participants WHERE room_id = ? AND user_id = ?", (room["id"], user_id)
        ).fetchone()
        if not part:
            raise PermissionError("방 참가자가 아닙니다.")
        nxt = (0 if part["is_ready"] else 1) if ready is None else (1 if ready else 0)
        conn.execute("UPDATE lucky_participants SET is_ready = ? WHERE id = ?", (nxt, part["id"]))
    return get_lucky_room_state(code, user_id)


def update_lucky_settings(room_code: str, user_id: str, settings_patch: Dict[str, Any]) -> Dict[str, Any]:
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        room = _get_room(conn, code)
        if room["host_id"] != user_id:
            raise PermissionError("방장만 게임 설정을 변경할 수 있습니다.")
        row = conn.execute("SELECT settings_json FROM lucky_game_settings WHERE room_id = ?", (room["id"],)).fetchone()
        cur = db.loads(row["settings_json"], {}) if row else {}
        cur.update(settings_patch)
        conn.execute(
            "INSERT INTO lucky_game_settings (room_id, settings_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(room_id) DO UPDATE SET settings_json = excluded.settings_json, updated_at = excluded.updated_at",
            (room["id"], json.dumps(cur, ensure_ascii=False), db.now_iso()),
        )
    return get_lucky_room_state(code, user_id)


def _resolve_roster(conn, room_id: str, settings: Dict[str, Any]) -> List[Dict[str, Any]]:
    """
    온라인 접속 참가자 + 방장이 추가 입력한 오프라인 이름 목록을 합쳐 2~20명 로스터를 구성한다.
    """
    db_parts = conn.execute(
        "SELECT * FROM lucky_participants WHERE room_id = ? ORDER BY joined_at ASC", (room_id,)
    ).fetchall()
    roster: List[Dict[str, Any]] = []
    seen_names: set[str] = set()

    custom_names = [str(n).strip() for n in (settings.get("participants_names") or []) if str(n).strip()]
    if custom_names:
        # 방장이 참가자 이름을 명시적으로 입력한 경우 온라인 참가자 user_id와 이름 매칭
        uid_by_name = {p["display_name"]: p["user_id"] for p in db_parts}
        for nm in custom_names[:20]:
            if nm not in seen_names:
                seen_names.add(nm)
                roster.append({"name": nm, "user_id": uid_by_name.get(nm, "")})
    else:
        for p in db_parts[:20]:
            nm = p["display_name"]
            if nm not in seen_names:
                seen_names.add(nm)
                roster.append({"name": nm, "user_id": p["user_id"] or ""})

    if len(roster) < 1:
        raise ValueError("참가자가 1명 이상 있어야 시작할 수 있습니다.")
    return roster


def _build_ladder(n_cols: int, raw_seed: str, rows: int = 9) -> Dict[str, Any]:
    """인접 가로줄이 겹치지 않는 정통 사다리 구조와 각 참가자 이동 경로를 서버에서 계산한다."""
    rng = seeded_rng(raw_seed, "ladder")
    rungs: List[Dict[str, int]] = []
    # 행별 연결 여부 추적
    grid = [[False] * (n_cols - 1) for _ in range(rows)]
    for r in range(rows):
        c = 0
        while c < n_cols - 1:
            if rng.random() < 0.48:
                grid[r][c] = True
                rungs.append({"row": r, "col": c})
                c += 2  # 인접 가로줄 충돌 방지
            else:
                c += 1
    # 각 세로줄 최소 1개 이상 가로다리 보장
    for c in range(n_cols - 1):
        if not any(grid[r][c] for r in range(rows)):
            for r in range(rows):
                left_ok = c == 0 or not grid[r][c - 1]
                right_ok = c == n_cols - 2 or not grid[r][c + 1]
                if left_ok and right_ok:
                    grid[r][c] = True
                    rungs.append({"row": r, "col": c})
                    break

    paths: List[List[Dict[str, int]]] = []
    end_cols: List[int] = []
    for start_c in range(n_cols):
        cur_c = start_c
        path = [{"row": -1, "col": cur_c}]
        for r in range(rows):
            path.append({"row": r, "col": cur_c})
            if cur_c < n_cols - 1 and grid[r][cur_c]:
                cur_c += 1
                path.append({"row": r, "col": cur_c})
            elif cur_c > 0 and grid[r][cur_c - 1]:
                cur_c -= 1
                path.append({"row": r, "col": cur_c})
        path.append({"row": rows, "col": cur_c})
        paths.append(path)
        end_cols.append(cur_c)

    return {"rows": rows, "cols": n_cols, "rungs": rungs, "paths": paths, "end_cols": end_cols}


def _record_lucky_history(room_code: str, game_type: str, roster: List[Dict[str, Any]], winners: set[str], losers: set[str]) -> None:
    """복불복 결과를 통합 game_history에 기록 (스도쿠 실력 랭킹과 분리 관리됨)."""
    for p in roster:
        uid = p.get("user_id")
        if not uid:
            continue
        name = p["name"]
        is_win = name in winners
        is_picked = is_win or (name in losers)
        db.record_game_history(
            user_id=uid,
            game_category="lucky",
            sub_mode=game_type,
            room_code=room_code,
            won=is_win,
            is_first_place=is_win,
            is_picked=is_picked,
            completed=True,
            score=20 if is_win else 10,
            activity_points=15 if is_win else 10,
            meta={"name": name, "loser": name in losers},
        )


def reset_lucky_room(room_code: str, user_id: str) -> Dict[str, Any]:
    """게임 진행 중 또는 종료 후 방장이 설정/대기 화면으로 되돌린다."""
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        room = _get_room(conn, code)
        if room["host_id"] != user_id:
            raise PermissionError("방장만 설정 화면으로 되돌릴 수 있습니다.")
        conn.execute(
            """
            UPDATE lucky_rooms
            SET status = 'waiting', state_json = '{}', seed_hash = '', raw_seed = ''
            WHERE id = ?
            """,
            (room["id"],),
        )
    return get_lucky_room_state(code)


def start_lucky_game(room_code: str, user_id: str) -> Dict[str, Any]:
    """
    서버 측 난수 시드 생성 및 7종 복불복 게임 실행.
    - 시작 전에는 결과를 절대 보여주지 않으며,
    - 즉시 완료형(룰렛/사다리/랜덤순서/랜덤당첨자)은 결과 + 시드 공개,
    - 인터랙티브형(제비뽑기/꽝뽑기/폭탄돌리기)은 playing 상태로 전환해 seed_hash만 먼저 공개하고
      진행 완료 시 결과와 raw_seed를 공개한다!
    """
    code = room_code.strip().upper()
    history_payload = None

    with db.get_conn() as conn:
        room = _get_room(conn, code)
        if room["host_id"] != user_id:
            raise PermissionError("방장만 게임을 시작할 수 있습니다.")
        # 방장 강제 시작: 대기 중인 참가자도 모두 준비 완료 처리
        conn.execute("UPDATE lucky_participants SET is_ready = 1 WHERE room_id = ?", (room["id"],))
        s_row = conn.execute("SELECT settings_json FROM lucky_game_settings WHERE room_id = ?", (room["id"],)).fetchone()
        settings = db.loads(s_row["settings_json"], {}) if s_row else {}
        roster = _resolve_roster(conn, room["id"], settings)
        names = [p["name"] for p in roster]
        game_type = room["game_type"]
        round_no = int(room["round_no"])
        if room["status"] == "finished":
            round_no += 1

        seeds = generate_seed_pair()
        raw_seed = seeds["raw_seed"]
        seed_hash = seeds["seed_hash"]

        outcomes_cfg = [str(o).strip() for o in (settings.get("outcomes") or []) if str(o).strip()]
        if not outcomes_cfg:
            outcomes_cfg = [f"항목 {i+1}" for i in range(len(names))]

        state: Dict[str, Any] = {"roster": roster, "game_type": game_type, "theme": settings.get("theme", "neon")}
        new_status = "finished"
        revealed_seed = raw_seed

        if game_type == "roulette":
            # 참가자 기준 또는 결과 항목 기준 룰렛
            wheel_items = outcomes_cfg if len(outcomes_cfg) >= 2 else names
            picked_idx = seeded_rng(raw_seed, f"roulette_item:{round_no}").randrange(len(wheel_items))
            picked_winner = fair_choice(names, raw_seed, salt=f"roulette_player:{round_no}")
            # 4~7바퀴 회전 + 당첨 섹터 중앙 각도 계산
            seg_deg = 360.0 / len(wheel_items)
            target_angle = 360.0 * seeded_rng(raw_seed, "spin").randint(5, 8) + (360.0 - (picked_idx + 0.5) * seg_deg)
            state.update(
                {
                    "wheel_items": wheel_items,
                    "picked_index": picked_idx,
                    "picked_outcome": wheel_items[picked_idx],
                    "winner": picked_winner,
                    "spin_angle": round(target_angle, 2),
                }
            )
            history_payload = (code, game_type, roster, {picked_winner}, set())

        elif game_type == "ladder":
            # 결과 개수를 참가자 수에 맞춤
            padded_outcomes = list(outcomes_cfg)
            while len(padded_outcomes) < len(names):
                padded_outcomes.append("통과")
            padded_outcomes = padded_outcomes[: len(names)]
            shuffled_outcomes = fair_shuffle(padded_outcomes, raw_seed, salt=f"ladder_out:{round_no}")
            ladder = _build_ladder(len(names), raw_seed, rows=9)
            mappings = [
                {
                    "index": idx,
                    "participant": names[idx],
                    "end_col": ladder["end_cols"][idx],
                    "outcome": shuffled_outcomes[ladder["end_cols"][idx]],
                }
                for idx in range(len(names))
            ]
            winners = {m["participant"] for m in mappings if "당첨" in m["outcome"] or "보상" in m["outcome"]}
            if not winners and mappings:
                winners = {mappings[0]["participant"]}
            state.update(
                {
                    "participants": names,
                    "outcomes": shuffled_outcomes,
                    "ladder": ladder,
                    "mappings": mappings,
                }
            )
            history_payload = (code, game_type, roster, winners, set())

        elif game_type == "random_order":
            ordered = fair_shuffle(names, raw_seed, salt=f"order:{round_no}")
            ranking_list = [{"rank": idx + 1, "name": nm} for idx, nm in enumerate(ordered)]
            state.update({"order": ranking_list, "first": ordered[0]})
            history_payload = (code, game_type, roster, {ordered[0]}, set())

        elif game_type == "random_winner":
            w_cnt = max(1, min(len(names), int(settings.get("winner_count", 1))))
            winners_list = fair_sample_unique(names, w_cnt, raw_seed, salt=f"winner:{round_no}")
            state.update({"winner_count": w_cnt, "winners": winners_list, "non_winners": [n for n in names if n not in winners_list]})
            history_payload = (code, game_type, roster, set(winners_list), set())

        elif game_type in ("draw_lots", "dud_pick", "custom"):
            # 카드/제비 선택형: 시작 시 카드 뒷면만 공개(서버 내부 _secret_cards에 숨김!), 선택 시 하나씩 공개!
            n_cards = len(names)
            if game_type == "dud_pick":
                dud_cnt = 1 if n_cards == 1 else max(1, min(n_cards - 1, int(settings.get("dud_count", 1))))
                penalty = str(settings.get("penalty_text") or "꽝! 벌칙 당첨")
                reward = str(settings.get("reward_text") or "통과 (안전)")
                pool = [{"label": penalty, "is_dud": True, "is_win": False}] * dud_cnt + [
                    {"label": reward, "is_dud": False, "is_win": True}
                ] * (n_cards - dud_cnt)
            elif game_type == "custom":
                w_cnt = max(0, min(n_cards, int(settings.get("winner_count", 1))))
                d_cnt = max(0, min(n_cards - w_cnt, int(settings.get("dud_count", 1))))
                pool = []
                for i in range(n_cards):
                    if i < len(outcomes_cfg):
                        lbl = outcomes_cfg[i]
                    elif i < w_cnt:
                        lbl = "당첨!"
                    elif i < w_cnt + d_cnt:
                        lbl = "꽝!"
                    else:
                        lbl = "통과"
                    is_d = ("꽝" in lbl or "벌칙" in lbl) or (w_cnt <= i < w_cnt + d_cnt)
                    is_w = (not is_d) and (i < w_cnt or "당첨" in lbl)
                    pool.append({"label": lbl, "is_dud": is_d, "is_win": is_w})
            else:
                # 제비뽑기: 당첨 인원 vs 꽝
                w_cnt = 1 if n_cards == 1 else max(1, min(n_cards - 1, int(settings.get("winner_count", 1))))
                pool = [{"label": "당첨!", "is_dud": False, "is_win": True}] * w_cnt + [
                    {"label": "꽝", "is_dud": True, "is_win": False}
                ] * (n_cards - w_cnt)

            shuffled_cards = fair_shuffle(pool, raw_seed, salt=f"cards:{round_no}")
            cards = [
                {
                    "index": idx,
                    "label": c["label"],
                    "is_dud": c["is_dud"],
                    "is_win": c["is_win"],
                    "picked_by": "",
                    "revealed": settings.get("reveal_mode") == "instant",
                }
                for idx, c in enumerate(shuffled_cards)
            ]

            if settings.get("reveal_mode") == "instant":
                for idx, c in enumerate(cards):
                    c["picked_by"] = names[idx]
                    c["revealed"] = True
                winners = {c["picked_by"] for c in cards if c["is_win"]}
                losers = {c["picked_by"] for c in cards if c["is_dud"]}
                state.update({"cards": cards, "reveal_mode": "instant"})
                history_payload = (code, game_type, roster, winners, losers)
            else:
                new_status = "playing"
                revealed_seed = ""
                state.update({"cards": cards, "reveal_mode": "one_by_one", "next_picker_idx": 0})

        elif game_type == "bomb":
            # 폭탄 돌리기: 서버에서 비밀 폭발 시각 결정 (클라이언트에 절대 비공개!)
            min_sec = max(5.0, float(settings.get("duration_sec", 12)) * 0.55)
            max_sec = max(min_sec + 3.0, float(settings.get("duration_sec", 12)) * 1.25)
            turn_limit = max(3.0, float(settings.get("turn_limit_sec", 5)))
            bomb_duration = fair_uniform(min_sec, max_sec, raw_seed, salt=f"bomb_time:{round_no}")
            now_ts = time.time()
            turn_order = fair_shuffle(names, raw_seed, salt=f"bomb_order:{round_no}")
            new_status = "playing"
            revealed_seed = ""
            state.update(
                {
                    "turn_order": turn_order,
                    "holder_idx": 0,
                    "holder_name": turn_order[0],
                    "pass_count": 0,
                    "turn_limit_sec": turn_limit,
                    "turn_deadline": round(now_ts + turn_limit, 2),
                    "started_ts": round(now_ts, 2),
                    "_secret_explode_at": round(now_ts + bomb_duration, 2),
                    "_secret_bomb_duration": round(bomb_duration, 2),
                    "exploded": False,
                    "loser": "",
                    "survivors": [],
                }
            )

        conn.execute(
            """
            UPDATE lucky_rooms
            SET status = ?, round_no = ?, seed_hash = ?, raw_seed = ?, raw_seed_revealed = ?, state_json = ?
            WHERE id = ?
            """,
            (new_status, round_no, seed_hash, raw_seed, revealed_seed, json.dumps(state, ensure_ascii=False), room["id"]),
        )
        if new_status == "finished":
            conn.execute(
                """
                INSERT INTO lucky_results (id, room_id, round_no, game_type, result_json, seed_hash, raw_seed, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (db.new_id("lr"), room["id"], round_no, game_type, json.dumps(state, ensure_ascii=False), seed_hash, raw_seed, db.now_iso()),
            )

    if history_payload:
        _record_lucky_history(*history_payload)

    return get_lucky_room_state(code, user_id)


def pick_lucky_card(room_code: str, user_id: str, card_index: int, picker_name: str = "") -> Dict[str, Any]:
    """제비뽑기 / 꽝뽑기 / 사용자 지정 복불복에서 카드 1장 선택 및 뒤집기 공개."""
    code = room_code.strip().upper()
    history_payload = None

    with db.get_conn() as conn:
        room = _get_room(conn, code)
        if room["status"] != "playing":
            raise ValueError("현재 카드를 선택할 수 있는 상태가 아닙니다.")
        state = db.loads(room["state_json"], {})
        cards: List[Dict[str, Any]] = state.get("cards", [])
        if not (0 <= card_index < len(cards)):
            raise ValueError("유효하지 않은 카드 번호입니다.")
        if cards[card_index]["revealed"]:
            raise ValueError("이미 선택된 카드입니다.")

        roster = state.get("roster", [])
        next_idx = int(state.get("next_picker_idx", 0))
        actor = picker_name.strip()
        if not actor:
            u = db.get_user(user_id)
            actor = roster[next_idx]["name"] if next_idx < len(roster) else (u["nickname"] if u else "참가자")

        cards[card_index]["revealed"] = True
        cards[card_index]["picked_by"] = actor
        state["next_picker_idx"] = next_idx + 1

        all_done = all(c["revealed"] for c in cards)
        new_status = "finished" if all_done else "playing"
        revealed_seed = room["raw_seed"] if all_done else ""

        conn.execute(
            "UPDATE lucky_rooms SET status = ?, raw_seed_revealed = ?, state_json = ? WHERE id = ?",
            (new_status, revealed_seed, json.dumps(state, ensure_ascii=False), room["id"]),
        )
        if all_done:
            conn.execute(
                """
                INSERT INTO lucky_results (id, room_id, round_no, game_type, result_json, seed_hash, raw_seed, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (db.new_id("lr"), room["id"], room["round_no"], room["game_type"], json.dumps(state, ensure_ascii=False), room["seed_hash"], room["raw_seed"], db.now_iso()),
            )
            winners = {c["picked_by"] for c in cards if c.get("is_win")}
            losers = {c["picked_by"] for c in cards if c.get("is_dud")}
            history_payload = (code, room["game_type"], roster, winners, losers)

    if history_payload:
        _record_lucky_history(*history_payload)

    return get_lucky_room_state(code, user_id)


def reveal_all_lucky_cards(room_code: str, user_id: str) -> Dict[str, Any]:
    """남은 제비/카드를 한 번에 모두 공개하고 라운드를 종료한다."""
    code = room_code.strip().upper()
    history_payload = None
    with db.get_conn() as conn:
        room = _get_room(conn, code)
        if room["status"] != "playing":
            return get_lucky_room_state(code, user_id)
        state = db.loads(room["state_json"], {})
        cards: List[Dict[str, Any]] = state.get("cards", [])
        roster = state.get("roster", [])
        already = {c["picked_by"] for c in cards if c.get("picked_by")}
        remaining_names = [p["name"] for p in roster if p["name"] not in already]
        r_idx = 0
        for c in cards:
            if not c["revealed"]:
                c["revealed"] = True
                if not c["picked_by"] and r_idx < len(remaining_names):
                    c["picked_by"] = remaining_names[r_idx]
                    r_idx += 1
        conn.execute(
            "UPDATE lucky_rooms SET status = 'finished', raw_seed_revealed = raw_seed, state_json = ? WHERE id = ?",
            (json.dumps(state, ensure_ascii=False), room["id"]),
        )
        conn.execute(
            """
            INSERT INTO lucky_results (id, room_id, round_no, game_type, result_json, seed_hash, raw_seed, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (db.new_id("lr"), room["id"], room["round_no"], room["game_type"], json.dumps(state, ensure_ascii=False), room["seed_hash"], room["raw_seed"], db.now_iso()),
        )
        winners = {c["picked_by"] for c in cards if c.get("is_win")}
        losers = {c["picked_by"] for c in cards if c.get("is_dud")}
        history_payload = (code, room["game_type"], roster, winners, losers)

    if history_payload:
        _record_lucky_history(*history_payload)
    return get_lucky_room_state(code, user_id)


def pass_bomb(room_code: str, user_id: str, force_check_only: bool = False) -> Dict[str, Any]:
    """
    폭탄 돌리기 진행:
    - 서버 폭발 시각(_secret_explode_at) 경과 또는 턴 제한 시간 초과 시 현재 들고 있는 참가자 패배(폭발!)
    - 폭발 전이라면 다음 참가자에게 안전하게 폭탄 전달
    """
    code = room_code.strip().upper()
    history_payload = None

    with db.get_conn() as conn:
        room = _get_room(conn, code)
        if room["game_type"] != "bomb":
            raise ValueError("폭탄 돌리기 방이 아닙니다.")
        if room["status"] != "playing":
            return get_lucky_room_state(code, user_id)

        state = db.loads(room["state_json"], {})
        now_ts = time.time()
        explode_at = float(state.get("_secret_explode_at", now_ts + 5))
        deadline = float(state.get("turn_deadline", now_ts + 5))
        turn_order: List[str] = state.get("turn_order", [])
        holder_idx = int(state.get("holder_idx", 0))

        exploded = (now_ts >= explode_at) or (now_ts > deadline)
        if exploded:
            loser = turn_order[holder_idx] if holder_idx < len(turn_order) else ""
            survivors = [n for n in turn_order if n != loser]
            state["exploded"] = True
            state["loser"] = loser
            state["survivors"] = survivors
            state["explode_reason"] = "서버 폭발 시각 도달!" if now_ts >= explode_at else "제한 시간 내 전달 실패!"
            state["actual_bomb_duration"] = state.get("_secret_bomb_duration", 0)
            conn.execute(
                "UPDATE lucky_rooms SET status = 'finished', raw_seed_revealed = raw_seed, state_json = ? WHERE id = ?",
                (json.dumps(state, ensure_ascii=False), room["id"]),
            )
            conn.execute(
                """
                INSERT INTO lucky_results (id, room_id, round_no, game_type, result_json, seed_hash, raw_seed, created_at)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (db.new_id("lr"), room["id"], room["round_no"], "bomb", json.dumps(state, ensure_ascii=False), room["seed_hash"], room["raw_seed"], db.now_iso()),
            )
            history_payload = (code, "bomb", state.get("roster", []), set(survivors), {loser})
        elif not force_check_only:
            next_idx = (holder_idx + 1) % max(1, len(turn_order))
            state["holder_idx"] = next_idx
            state["holder_name"] = turn_order[next_idx]
            state["pass_count"] = int(state.get("pass_count", 0)) + 1
            state["turn_deadline"] = round(now_ts + float(state.get("turn_limit_sec", 5.0)), 2)
            conn.execute("UPDATE lucky_rooms SET state_json = ? WHERE id = ?", (json.dumps(state, ensure_ascii=False), room["id"]))

    if history_payload:
        _record_lucky_history(*history_payload)

    return get_lucky_room_state(code, user_id)


def get_lucky_room_state(room_code: str, viewer_user_id: Optional[str] = None) -> Dict[str, Any]:
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        room = _get_room(conn, code)
        parts = conn.execute(
            "SELECT * FROM lucky_participants WHERE room_id = ? ORDER BY joined_at ASC", (room["id"],)
        ).fetchall()
        s_row = conn.execute("SELECT settings_json FROM lucky_game_settings WHERE room_id = ?", (room["id"],)).fetchone()
        settings = db.loads(s_row["settings_json"], {}) if s_row else {}

    raw_state = db.loads(room["state_json"], {})
    # 보안 필터링 (MODULE 5): 게임 진행 중에는 비밀 폭발 시각 및 미공개 카드 결과를 절대 클라이언트에 전송하지 않음!
    safe_state = {k: v for k, v in raw_state.items() if not k.startswith("_secret")}
    if room["status"] == "playing" and "cards" in safe_state:
        safe_cards = []
        for c in safe_state["cards"]:
            if c.get("revealed"):
                safe_cards.append(c)
            else:
                safe_cards.append({"index": c["index"], "revealed": False, "picked_by": ""})
        safe_state["cards"] = safe_cards
    if room["status"] == "waiting":
        safe_state = {}

    raw_revealed = room["raw_seed_revealed"] or ""
    return {
        "id": room["id"],
        "room_code": room["room_code"],
        "host_id": room["host_id"],
        "game_type": room["game_type"],
        "game_label": LUCKY_GAME_TYPES.get(room["game_type"], room["game_type"]),
        "title": room["title"],
        "max_players": room["max_players"],
        "status": room["status"],
        "round_no": room["round_no"],
        "seed_hash": room["seed_hash"],
        "raw_seed_revealed": raw_revealed,
        "seed_verified": verify_seed(raw_revealed, room["seed_hash"]) if raw_revealed else None,
        "settings": settings,
        "state": safe_state,
        "server_time": round(time.time(), 2),
        "participants": [
            {
                "id": p["id"],
                "user_id": p["user_id"],
                "display_name": p["display_name"],
                "avatar_emoji": p["avatar_emoji"],
                "is_ready": bool(p["is_ready"]),
                "is_host": bool(p["is_host"]),
            }
            for p in parts
        ],
    }


def leave_lucky_room(room_code: str, user_id: str) -> Dict[str, Any]:
    """복불복 방 나가기: 대기실/종료 방에서 방장이 나가거나 참가자가 0명이 되면 방을 즉시 닫는다."""
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        row = conn.execute("SELECT * FROM lucky_rooms WHERE room_code = ?", (code,)).fetchone()
        if not row:
            return {"closed": True, "room_code": code}
        is_host = row["host_id"] == user_id
        conn.execute(
            "DELETE FROM lucky_participants WHERE room_id = ? AND user_id = ?",
            (row["id"], user_id),
        )
        rem = conn.execute(
            "SELECT COUNT(*) AS c FROM lucky_participants WHERE room_id = ?",
            (row["id"],),
        ).fetchone()["c"]
        if is_host or rem == 0 or row["status"] == "finished":
            conn.execute("UPDATE lucky_rooms SET status = 'closed' WHERE id = ?", (row["id"],))
            return {"closed": True, "room_code": code}
    return {"closed": False, "room_code": code}


def list_open_lucky_rooms(limit: int = 20, active_codes: Optional[Set[str]] = None) -> List[Dict[str, Any]]:
    """실제 접속 중이거나 방금 생성된 복불복 방 목록(유령 방 자동 제외)."""
    cutoff = (datetime.now(timezone.utc) - timedelta(minutes=2)).isoformat(timespec="seconds")
    with db.get_conn() as conn:
        rows = conn.execute(
            """
            SELECT r.id, r.room_code, r.title, r.game_type, r.max_players, r.status, r.created_at,
                   p.nickname AS host_nickname, p.avatar_emoji AS host_emoji,
                   (SELECT COUNT(*) FROM lucky_participants lp WHERE lp.room_id = r.id) AS player_count
            FROM lucky_rooms r
            LEFT JOIN profiles p ON p.id = r.host_id
            WHERE r.status IN ('waiting', 'playing')
            ORDER BY CASE WHEN r.status = 'waiting' THEN 0 ELSE 1 END, r.created_at DESC
            LIMIT ?
            """,
            (limit * 2,),
        ).fetchall()
    result = []
    for r in rows:
        d = dict(r)
        if int(d.get("player_count") or 0) <= 0:
            continue
        is_recent = str(d.get("created_at") or "") >= cutoff
        is_live = active_codes is not None and d["room_code"] in active_codes
        if not (is_live or is_recent):
            continue
        d["game_label"] = LUCKY_GAME_TYPES.get(d["game_type"], d["game_type"])
        d["can_join"] = int(d["player_count"]) < int(d["max_players"])
        result.append(d)
        if len(result) >= limit:
            break
    return result


# --- MODULE 3: 사용자 지정 복불복 저장 / 조회 / 수정 / 삭제 ---

def save_custom_lucky_game(owner_id: str, payload: Dict[str, Any]) -> Dict[str, Any]:
    cid = payload.get("id") or db.new_id("clg")
    ts = db.now_iso()
    with db.get_conn() as conn:
        conn.execute(
            """
            INSERT INTO custom_lucky_games (
                id, owner_id, title, base_game_type, participants_json, outcomes_json,
                winner_count, dud_count, reveal_mode, duration_sec, theme, sound_enabled,
                created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(id) DO UPDATE SET
                title = excluded.title,
                base_game_type = excluded.base_game_type,
                participants_json = excluded.participants_json,
                outcomes_json = excluded.outcomes_json,
                winner_count = excluded.winner_count,
                dud_count = excluded.dud_count,
                reveal_mode = excluded.reveal_mode,
                duration_sec = excluded.duration_sec,
                theme = excluded.theme,
                sound_enabled = excluded.sound_enabled,
                updated_at = excluded.updated_at
            """,
            (
                cid,
                owner_id,
                str(payload.get("title") or "나만의 복불복").strip(),
                str(payload.get("base_game_type") or "custom"),
                json.dumps(payload.get("participants", []), ensure_ascii=False),
                json.dumps(payload.get("outcomes", []), ensure_ascii=False),
                int(payload.get("winner_count", 1)),
                int(payload.get("dud_count", 1)),
                str(payload.get("reveal_mode") or "one_by_one"),
                int(payload.get("duration_sec", 15)),
                str(payload.get("theme") or "neon"),
                1 if payload.get("sound_enabled", True) else 0,
                ts,
                ts,
            ),
        )
    return get_custom_lucky_game(cid, owner_id)  # type: ignore[return-value]


def get_custom_lucky_game(game_id: str, owner_id: str) -> Optional[Dict[str, Any]]:
    with db.get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM custom_lucky_games WHERE id = ? AND owner_id = ?", (game_id, owner_id)
        ).fetchone()
    if not row:
        return None
    d = dict(row)
    d["participants"] = db.loads(d.pop("participants_json", None), [])
    d["outcomes"] = db.loads(d.pop("outcomes_json", None), [])
    d["sound_enabled"] = bool(d.get("sound_enabled", 1))
    return d


def list_custom_lucky_games(owner_id: str) -> List[Dict[str, Any]]:
    with db.get_conn() as conn:
        rows = conn.execute(
            "SELECT * FROM custom_lucky_games WHERE owner_id = ? ORDER BY updated_at DESC", (owner_id,)
        ).fetchall()
    out = []
    for r in rows:
        d = dict(r)
        d["participants"] = db.loads(d.pop("participants_json", None), [])
        d["outcomes"] = db.loads(d.pop("outcomes_json", None), [])
        d["sound_enabled"] = bool(d.get("sound_enabled", 1))
        out.append(d)
    return out


def delete_custom_lucky_game(game_id: str, owner_id: str) -> bool:
    with db.get_conn() as conn:
        cur = conn.execute("DELETE FROM custom_lucky_games WHERE id = ? AND owner_id = ?", (game_id, owner_id))
        return cur.rowcount > 0
