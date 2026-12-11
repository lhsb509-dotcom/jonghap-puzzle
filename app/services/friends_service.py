"""세 게임(SUDOKU / BINGO / LUCKY) 공통 친구 시스템 및 친구 전적 (MODULE 4)."""
from __future__ import annotations

from typing import Any, Dict, List

from app import db


def send_friend_request(user_id: str, target_code_or_username: str) -> Dict[str, Any]:
    key = target_code_or_username.strip()
    if not key:
        raise ValueError("친구의 초대 코드 또는 아이디를 입력하세요.")
    with db.get_conn() as conn:
        target = conn.execute(
            "SELECT * FROM profiles WHERE UPPER(invite_code) = UPPER(?) OR LOWER(username) = LOWER(?)",
            (key, key),
        ).fetchone()
        if not target:
            raise ValueError("해당 초대 코드/아이디의 사용자를 찾을 수 없습니다.")
        target_id = target["id"]
        if target_id == user_id:
            raise ValueError("자기 자신에게 친구 요청을 보낼 수 없습니다.")

        existing = conn.execute(
            """
            SELECT * FROM friendships
            WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)
            """,
            (user_id, target_id, target_id, user_id),
        ).fetchone()
        if existing:
            if existing["status"] == "accepted":
                raise ValueError("이미 친구로 등록된 사용자입니다.")
            if existing["requester_id"] == target_id and existing["status"] == "pending":
                # 상대가 이미 요청을 보냈다면 자동 수락!
                conn.execute(
                    "UPDATE friendships SET status = 'accepted', updated_at = ? WHERE id = ?",
                    (db.now_iso(), existing["id"]),
                )
                return {"status": "accepted", "friend_id": target_id, "nickname": target["nickname"]}
            raise ValueError("이미 친구 요청을 보냈습니다.")

        fid = db.new_id("frd")
        ts = db.now_iso()
        conn.execute(
            "INSERT INTO friendships (id, requester_id, addressee_id, status, created_at, updated_at) VALUES (?, ?, ?, 'pending', ?, ?)",
            (fid, user_id, target_id, ts, ts),
        )
    return {"id": fid, "status": "pending", "friend_id": target_id, "nickname": target["nickname"]}


def respond_friend_request(user_id: str, request_id: str, accept: bool) -> Dict[str, Any]:
    with db.get_conn() as conn:
        row = conn.execute("SELECT * FROM friendships WHERE id = ?", (request_id,)).fetchone()
        if not row or row["addressee_id"] != user_id:
            raise ValueError("처리할 친구 요청을 찾을 수 없습니다.")
        status = "accepted" if accept else "rejected"
        conn.execute("UPDATE friendships SET status = ?, updated_at = ? WHERE id = ?", (status, db.now_iso(), request_id))
    return {"id": request_id, "status": status}


def remove_friend(user_id: str, friend_id: str) -> bool:
    with db.get_conn() as conn:
        cur = conn.execute(
            """
            DELETE FROM friendships
            WHERE (requester_id = ? AND addressee_id = ?) OR (requester_id = ? AND addressee_id = ?)
            """,
            (user_id, friend_id, friend_id, user_id),
        )
        return cur.rowcount > 0


def get_friend_ids(user_id: str) -> List[str]:
    with db.get_conn() as conn:
        rows = conn.execute(
            """
            SELECT CASE WHEN requester_id = ? THEN addressee_id ELSE requester_id END AS fid
            FROM friendships
            WHERE (requester_id = ? OR addressee_id = ?) AND status = 'accepted'
            """,
            (user_id, user_id, user_id),
        ).fetchall()
    return [r["fid"] for r in rows]


def get_friends_overview(user_id: str) -> Dict[str, Any]:
    """친구 목록(공통 전적 포함), 받은 요청, 보낸 요청을 반환한다."""
    with db.get_conn() as conn:
        accepted = conn.execute(
            """
            SELECT f.id AS friendship_id, p.id, p.username, p.nickname, p.avatar_emoji, p.avatar_color, p.invite_code
            FROM friendships f
            JOIN profiles p ON p.id = CASE WHEN f.requester_id = ? THEN f.addressee_id ELSE f.requester_id END
            WHERE (f.requester_id = ? OR f.addressee_id = ?) AND f.status = 'accepted'
            ORDER BY p.nickname ASC
            """,
            (user_id, user_id, user_id),
        ).fetchall()

        incoming = conn.execute(
            """
            SELECT f.id, f.created_at, p.id AS user_id, p.username, p.nickname, p.avatar_emoji, p.avatar_color, p.invite_code
            FROM friendships f
            JOIN profiles p ON p.id = f.requester_id
            WHERE f.addressee_id = ? AND f.status = 'pending'
            ORDER BY f.created_at DESC
            """,
            (user_id,),
        ).fetchall()

        outgoing = conn.execute(
            """
            SELECT f.id, f.created_at, p.id AS user_id, p.username, p.nickname, p.avatar_emoji, p.avatar_color, p.invite_code
            FROM friendships f
            JOIN profiles p ON p.id = f.addressee_id
            WHERE f.requester_id = ? AND f.status = 'pending'
            ORDER BY f.created_at DESC
            """,
            (user_id,),
        ).fetchall()

        # 친구별 함께 플레이한 방 기준 전적 집계
        friends_list: List[Dict[str, Any]] = []
        for f in accepted:
            fd = dict(f)
            fid = f["id"]
            shared = conn.execute(
                """
                SELECT g1.game_category, g1.won AS my_won, g2.won AS friend_won
                FROM game_history g1
                JOIN game_history g2 ON g1.room_code = g2.room_code AND g1.room_code != ''
                WHERE g1.user_id = ? AND g2.user_id = ?
                """,
                (user_id, fid),
            ).fetchall()
            fd["shared_matches"] = len(shared)
            fd["my_wins"] = sum(1 for r in shared if r["my_won"])
            fd["friend_wins"] = sum(1 for r in shared if r["friend_won"])
            friends_list.append(fd)

    me = db.get_user(user_id)
    return {
        "my_invite_code": me["invite_code"] if me else "",
        "friends": friends_list,
        "incoming_requests": [dict(r) for r in incoming],
        "outgoing_requests": [dict(r) for r in outgoing],
    }
