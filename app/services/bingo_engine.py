"""FRIENDS BINGO 2~4인 턴제 멀티플레이 엔진 (5×5: 1~25 / 7×7: 1~49, 각자 한 번씩 숫자 선택)."""
from __future__ import annotations

import json
from datetime import datetime, timedelta, timezone
from typing import Any, Dict, List, Optional, Set, Tuple

from app import db
from app.fairness import fair_shuffle, generate_seed_pair, verify_seed

# 빙고 보드 크기 2가지 버전: 5×5 (1~25), 7×7 (1~49)
SUPPORTED_BOARD_SIZES = (5, 7)
MAX_BINGO_PLAYERS = 4

# 빙고 목표 줄 수 모드
BINGO_MODES: Dict[str, Dict[str, Any]] = {
    "1line": {"label": "1줄 빙고", "target_lines": 1},
    "2line": {"label": "2줄 빙고", "target_lines": 2},
    "3line": {"label": "3줄 빙고 (기본)", "target_lines": 3},
    "normal": {"label": "5줄 빙고", "target_lines": 5},
    "full": {"label": "풀빙고 (전체 완성)", "target_lines": 0},  # board_size에 따라 12줄(5x5) 또는 16줄(7x7)
}


def target_lines_for(mode: str, board_size: int) -> int:
    if mode == "full":
        return board_size * 2 + 2
    meta = BINGO_MODES.get(mode, BINGO_MODES["3line"])
    return min(board_size * 2 + 2, int(meta["target_lines"]))


def generate_bingo_board(raw_seed: str, user_id: str, round_no: int, board_size: int = 5) -> List[List[int]]:
    """
    참가자별로 서로 다른 N×N 빙고판을 서버에서 공정하게 생성한다.
    - 5×5 버전: 1 ~ 25 숫자
    - 7×7 버전: 1 ~ 49 숫자
    """
    n = 7 if int(board_size) == 7 else 5
    max_num = n * n
    nums = fair_shuffle(list(range(1, max_num + 1)), raw_seed, salt=f"board:{round_no}:{n}:{user_id}")
    return [nums[r * n : (r + 1) * n] for r in range(n)]


def evaluate_bingo_lines(grid: List[List[int]], marked_numbers: set[int]) -> Tuple[int, List[str]]:
    """
    서버 측 공식 N×N 빙고 완성 판정 (5×5 최대 12줄, 7×7 최대 16줄).
    가로 N줄 + 세로 N줄 + 대각선 2줄을 검증하고 완성된 줄 목록을 반환한다.
    """
    n = len(grid)
    if n == 0:
        return 0, []

    def is_marked(r: int, c: int) -> bool:
        val = grid[r][c]
        return val == 0 or (val in marked_numbers)

    lines: List[str] = []
    for r in range(n):
        if all(is_marked(r, c) for c in range(n)):
            lines.append(f"row:{r}")
    for c in range(n):
        if all(is_marked(r, c) for r in range(n)):
            lines.append(f"col:{c}")
    if all(is_marked(i, i) for i in range(n)):
        lines.append("diag:main")
    if all(is_marked(i, n - 1 - i) for i in range(n)):
        lines.append("diag:anti")
    return len(lines), lines


def create_bingo_room(
    host: Dict[str, Any],
    *,
    title: str = "FRIENDS BINGO",
    mode: str = "3line",
    board_size: int = 5,
    max_players: int = 4,
) -> Dict[str, Any]:
    if mode not in BINGO_MODES:
        mode = "3line"
    size = 7 if int(board_size) == 7 else 5
    # 최대 4명까지 제한 (2~4명)
    max_p = max(2, min(MAX_BINGO_PLAYERS, int(max_players)))
    rid = db.new_id("bng")
    ts = db.now_iso()

    with db.get_conn() as conn:
        # 중복 없는 4자리 숫자 방 번호 발급
        code = db.gen_room_code(4)
        for _ in range(30):
            if not conn.execute("SELECT 1 FROM bingo_rooms WHERE room_code = ?", (code,)).fetchone():
                break
            code = db.gen_room_code(4)
        conn.execute(
            """
            INSERT INTO bingo_rooms (
                id, room_code, title, host_id, mode, board_size, max_players, use_free_center,
                draw_interval_sec, status, round_no, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 'waiting', 1, ?)
            """,
            (rid, code, title.strip() or f"FRIENDS BINGO {size}×{size}", host["id"], mode, size, max_p, ts),
        )
        conn.execute(
            """
            INSERT INTO bingo_participants (
                id, room_id, user_id, nickname, avatar_emoji, avatar_color, is_ready, is_host, connected, joined_at
            ) VALUES (?, ?, ?, ?, ?, ?, 1, 1, 1, ?)
            """,
            (db.new_id("bp"), rid, host["id"], host["nickname"], host["avatar_emoji"], host["avatar_color"], ts),
        )

    return get_bingo_room_state(code, host["id"])


def _get_room_row(conn, room_code: str):
    row = conn.execute("SELECT * FROM bingo_rooms WHERE room_code = ?", (room_code.strip().upper(),)).fetchone()
    if not row:
        raise ValueError("빙고 방을 찾을 수 없습니다.")
    return row


def _assert_participant(conn, room_id: str, user_id: str):
    row = conn.execute(
        "SELECT * FROM bingo_participants WHERE room_id = ? AND user_id = ?", (room_id, user_id)
    ).fetchone()
    if not row:
        raise PermissionError("이 빙고 방의 참가자만 접근할 수 있습니다.")
    return row


def join_bingo_room(room_code: str, user: Dict[str, Any]) -> Dict[str, Any]:
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        room = _get_room_row(conn, code)
        existing = conn.execute(
            "SELECT * FROM bingo_participants WHERE room_id = ? AND user_id = ?", (room["id"], user["id"])
        ).fetchone()
        if existing:
            conn.execute("UPDATE bingo_participants SET connected = 1 WHERE id = ?", (existing["id"],))
        else:
            if room["status"] != "waiting":
                raise ValueError("이미 진행 중이거나 종료된 방입니다.")
            cnt = conn.execute(
                "SELECT COUNT(*) AS c FROM bingo_participants WHERE room_id = ?", (room["id"],)
            ).fetchone()["c"]
            limit = min(MAX_BINGO_PLAYERS, int(room["max_players"]))
            if cnt >= limit:
                raise ValueError(f"빙고 방 정원(최대 {limit}명)이 가득 찼습니다.")
            conn.execute(
                """
                INSERT INTO bingo_participants (
                    id, room_id, user_id, nickname, avatar_emoji, avatar_color, is_ready, is_host, connected, joined_at
                ) VALUES (?, ?, ?, ?, ?, ?, 0, 0, 1, ?)
                """,
                (db.new_id("bp"), room["id"], user["id"], user["nickname"], user["avatar_emoji"], user["avatar_color"], db.now_iso()),
            )
    return get_bingo_room_state(code, user["id"])


def toggle_bingo_ready(room_code: str, user_id: str, ready: Optional[bool] = None) -> Dict[str, Any]:
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        room = _get_room_row(conn, code)
        part = _assert_participant(conn, room["id"], user_id)
        next_val = (0 if part["is_ready"] else 1) if ready is None else (1 if ready else 0)
        conn.execute("UPDATE bingo_participants SET is_ready = ? WHERE id = ?", (next_val, part["id"]))
    return get_bingo_room_state(code, user_id)


def start_bingo_game(room_code: str, user_id: str) -> Dict[str, Any]:
    """
    2~3명 턴제 빙고 게임 시작:
    - 서버 시드 생성 & seed_hash 선공개
    - 참가자별 고유 5×5(1~25) 또는 7×7(1~49) 빙고판 개별 생성
    - 공정하게 턴 순서(turn_order) 결정 → 1번 차례 참가자부터 번갈아 1개씩 숫자 선택!
    """
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        room = _get_room_row(conn, code)
        if room["host_id"] != user_id:
            raise PermissionError("방장만 게임을 시작할 수 있습니다.")
        parts = conn.execute(
            "SELECT * FROM bingo_participants WHERE room_id = ? ORDER BY joined_at ASC", (room["id"],)
        ).fetchall()
        if len(parts) < 1:
            raise ValueError("참가자가 없어 게임을 시작할 수 없습니다.")
        if len(parts) > MAX_BINGO_PLAYERS:
            raise ValueError(f"빙고 게임은 최대 {MAX_BINGO_PLAYERS}명까지 참여할 수 있습니다.")

        # 방장이 강제 시작하면 준비하지 않은 참가자도 즉시 준비 완료 상태로 게임에 참여시킨다.
        conn.execute("UPDATE bingo_participants SET is_ready = 1 WHERE room_id = ?", (room["id"],))

        round_no = int(room["round_no"])
        board_size = 7 if int(room["board_size"] or 5) == 7 else 5
        seeds = generate_seed_pair()
        turn_order = fair_shuffle([p["user_id"] for p in parts], seeds["raw_seed"], salt=f"bingo_turn:{round_no}")

        conn.execute(
            """
            UPDATE bingo_rooms
            SET status = 'playing', seed_hash = ?, raw_seed = ?, raw_seed_revealed = '',
                turn_order_json = ?, current_turn_idx = 0, started_at = ?, finished_at = ''
            WHERE id = ?
            """,
            (seeds["seed_hash"], seeds["raw_seed"], json.dumps(turn_order), db.now_iso(), room["id"]),
        )
        conn.execute(
            "UPDATE bingo_participants SET bingo_lines = 0, finish_rank = NULL WHERE room_id = ?",
            (room["id"],),
        )
        conn.execute("DELETE FROM bingo_boards WHERE room_id = ? AND round_no = ?", (room["id"], round_no))
        conn.execute("DELETE FROM bingo_draws WHERE room_id = ? AND round_no = ?", (room["id"], round_no))

        seen_signatures: set[str] = set()
        for idx, p in enumerate(parts):
            board = generate_bingo_board(seeds["raw_seed"], p["user_id"], round_no, board_size=board_size)
            sig = json.dumps(board)
            retry = 0
            while sig in seen_signatures and retry < 5:
                retry += 1
                board = generate_bingo_board(seeds["raw_seed"], f"{p['user_id']}:{retry}:{idx}", round_no, board_size=board_size)
                sig = json.dumps(board)
            seen_signatures.add(sig)
            conn.execute(
                """
                INSERT INTO bingo_boards (id, room_id, round_no, user_id, grid_json, marked_json, created_at)
                VALUES (?, ?, ?, ?, ?, '[]', ?)
                """,
                (db.new_id("bb"), room["id"], round_no, p["user_id"], sig, db.now_iso()),
            )

    return get_bingo_room_state(code, user_id)


def select_bingo_number(room_code: str, user_id: str, number: int) -> Dict[str, Any]:
    """
    현재 차례인 참가자가 빙고판에서 숫자 1개를 직접 선택한다(각자 한 번씩 턴제!).
    - 본인 차례가 아니면 서버에서 차단
    - 이미 선택된 숫자이거나 보드 범위(1~25 또는 1~49)를 벗어나면 차단
    - 선택된 숫자는 모든 참가자 빙고판에 동시에 자동 체크되고 빙고 줄 수·우승 순위를 서버가 검증
    - 종료되지 않았으면 자동으로 다음 참가자에게 턴 이동
    """
    code = room_code.strip().upper()
    finished_now = False
    final_records: List[Dict[str, Any]] = []
    mode = "3line"
    board_size = 5
    chosen_num = int(number)

    with db.get_conn() as conn:
        room = _get_room_row(conn, code)
        caller = _assert_participant(conn, room["id"], user_id)
        if room["status"] != "playing":
            raise ValueError("게임이 진행 중이 아닙니다.")

        mode = room["mode"]
        board_size = 7 if int(room["board_size"] or 5) == 7 else 5
        max_num = board_size * board_size
        if not (1 <= chosen_num <= max_num):
            raise ValueError(f"{board_size}×{board_size} 빙고는 1~{max_num} 사이의 숫자만 선택할 수 있습니다.")

        turn_order: List[str] = db.loads(room["turn_order_json"], [])
        cur_idx = int(room["current_turn_idx"] or 0) % max(1, len(turn_order))
        current_turn_uid = turn_order[cur_idx] if turn_order else ""
        if current_turn_uid != user_id:
            holder = conn.execute(
                "SELECT nickname FROM bingo_participants WHERE room_id = ? AND user_id = ?",
                (room["id"], current_turn_uid),
            ).fetchone()
            holder_name = holder["nickname"] if holder else "다른 참가자"
            raise PermissionError(f"지금은 {holder_name}님의 차례입니다! 자신의 차례에 숫자를 눌러주세요.")

        round_no = int(room["round_no"])
        drawn_rows = conn.execute(
            "SELECT draw_order, number FROM bingo_draws WHERE room_id = ? AND round_no = ? ORDER BY draw_order ASC",
            (room["id"], round_no),
        ).fetchall()
        drawn_nums = [int(r["number"]) for r in drawn_rows]
        if chosen_num in drawn_nums:
            raise ValueError(f"숫자 {chosen_num}은(는) 이미 선택된 숫자입니다.")

        next_order = len(drawn_nums) + 1
        conn.execute(
            """
            INSERT INTO bingo_draws (id, room_id, round_no, draw_order, number, caller_id, caller_name, drawn_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (db.new_id("bd"), room["id"], round_no, next_order, chosen_num, user_id, caller["nickname"], db.now_iso()),
        )
        drawn_nums.append(chosen_num)
        drawn_set = set(drawn_nums)

        target_lines = target_lines_for(mode, board_size)
        parts = conn.execute(
            "SELECT * FROM bingo_participants WHERE room_id = ? ORDER BY joined_at ASC", (room["id"],)
        ).fetchall()
        boards = conn.execute(
            "SELECT * FROM bingo_boards WHERE room_id = ? AND round_no = ?", (room["id"], round_no)
        ).fetchall()
        board_map = {b["user_id"]: b for b in boards}

        new_winners: List[str] = []
        for p in parts:
            b = board_map.get(p["user_id"])
            if not b:
                continue
            grid = db.loads(b["grid_json"], [])
            # 모든 참가자 빙고판에서 선택된 숫자를 서버가 동시에 자동 체크
            valid_marked = set()
            for r in range(board_size):
                for c in range(board_size):
                    if grid[r][c] in drawn_set:
                        valid_marked.add(grid[r][c])
            line_cnt, _ = evaluate_bingo_lines(grid, valid_marked)

            conn.execute(
                "UPDATE bingo_boards SET marked_json = ? WHERE id = ?",
                (json.dumps(sorted(valid_marked)), b["id"]),
            )
            rank_val = p["finish_rank"]
            if rank_val is None and line_cnt >= target_lines:
                rank_val = 1
                new_winners.append(p["user_id"])
            conn.execute(
                "UPDATE bingo_participants SET bingo_lines = ?, finish_rank = ? WHERE id = ?",
                (line_cnt, rank_val, p["id"]),
            )

        # 우승자 발생 또는 모든 숫자(25 또는 49) 선택 완료 시 게임 종료
        if new_winners or len(drawn_nums) >= max_num:
            finished_now = True
            updated_parts = conn.execute(
                "SELECT * FROM bingo_participants WHERE room_id = ?", (room["id"],)
            ).fetchall()

            def _sort_key(row):
                # 동시 빙고 완성 시 이번에 숫자를 선택한 플레이어 우선 또는 줄 수 많은 순
                fr = row["finish_rank"] if row["finish_rank"] is not None else 999
                caller_bonus = 0 if (row["user_id"] == user_id and fr == 1) else 1
                return (fr, -int(row["bingo_lines"]), caller_bonus)

            ranked = sorted(updated_parts, key=_sort_key)
            conn.execute("DELETE FROM bingo_results WHERE room_id = ? AND round_no = ?", (room["id"], round_no))
            for idx, rp in enumerate(ranked, start=1):
                won = idx == 1
                conn.execute("UPDATE bingo_participants SET finish_rank = ? WHERE id = ?", (idx, rp["id"]))
                conn.execute(
                    """
                    INSERT INTO bingo_results (id, room_id, round_no, user_id, nickname, rank_no, bingo_lines, total_draws, won, created_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (db.new_id("br"), room["id"], round_no, rp["user_id"], rp["nickname"], idx, int(rp["bingo_lines"]), len(drawn_nums), 1 if won else 0, db.now_iso()),
                )
                final_records.append(
                    {
                        "user_id": rp["user_id"],
                        "rank_no": idx,
                        "bingo_lines": int(rp["bingo_lines"]),
                        "won": won,
                        "total_draws": len(drawn_nums),
                    }
                )
            conn.execute(
                "UPDATE bingo_rooms SET status = 'finished', raw_seed_revealed = raw_seed, finished_at = ? WHERE id = ?",
                (db.now_iso(), room["id"]),
            )
        else:
            # 다음 참가자로 차례 자동 이동!
            next_turn_idx = (cur_idx + 1) % max(1, len(turn_order))
            conn.execute(
                "UPDATE bingo_rooms SET current_turn_idx = ? WHERE id = ?",
                (next_turn_idx, room["id"]),
            )

    if finished_now:
        for rec in final_records:
            db.record_game_history(
                user_id=rec["user_id"],
                game_category="bingo",
                sub_mode=f"{board_size}x{board_size}:{mode}",
                room_code=code,
                won=rec["won"],
                is_first_place=rec["rank_no"] == 1,
                completed=rec["bingo_lines"] > 0,
                score=max(20, 120 - (rec["rank_no"] - 1) * 20 + rec["bingo_lines"] * 10),
                activity_points=35 if rec["won"] else 15,
                meta={"board_size": board_size, "rank": rec["rank_no"], "bingo_lines": rec["bingo_lines"], "total_draws": rec["total_draws"]},
            )

    state = get_bingo_room_state(code, user_id)
    state["last_drawn_number"] = chosen_num
    return state


def restart_bingo_room(
    room_code: str,
    user_id: str,
    mode: Optional[str] = None,
    board_size: Optional[int] = None,
) -> Dict[str, Any]:
    """게임 재시작: 라운드 번호 증가 후 5×5 / 7×7 선택 반영해 새 빙고판·새 턴 순서로 시작."""
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        room = _get_room_row(conn, code)
        if room["host_id"] != user_id:
            raise PermissionError("방장만 게임을 재시작할 수 있습니다.")
        next_round = int(room["round_no"]) + 1
        next_mode = mode if (mode and mode in BINGO_MODES) else room["mode"]
        next_size = (7 if int(board_size) == 7 else 5) if board_size is not None else int(room["board_size"] or 5)
        conn.execute(
            "UPDATE bingo_rooms SET round_no = ?, mode = ?, board_size = ?, status = 'waiting' WHERE id = ?",
            (next_round, next_mode, next_size, room["id"]),
        )
    return start_bingo_game(code, user_id)


def get_bingo_room_state(room_code: str, viewer_user_id: Optional[str] = None) -> Dict[str, Any]:
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        room = _get_room_row(conn, code)
        round_no = int(room["round_no"])
        board_size = 7 if int(room["board_size"] or 5) == 7 else 5
        parts = conn.execute(
            "SELECT * FROM bingo_participants WHERE room_id = ? ORDER BY COALESCE(finish_rank, 999) ASC, bingo_lines DESC, joined_at ASC",
            (room["id"],),
        ).fetchall()
        draws = conn.execute(
            "SELECT draw_order, number, caller_id, caller_name, drawn_at FROM bingo_draws WHERE room_id = ? AND round_no = ? ORDER BY draw_order ASC",
            (room["id"], round_no),
        ).fetchall()
        results = conn.execute(
            "SELECT * FROM bingo_results WHERE room_id = ? AND round_no = ? ORDER BY rank_no ASC",
            (room["id"], round_no),
        ).fetchall()

        my_board = None
        my_marked: List[int] = []
        my_completed_lines: List[str] = []
        if viewer_user_id:
            b = conn.execute(
                "SELECT * FROM bingo_boards WHERE room_id = ? AND round_no = ? AND user_id = ?",
                (room["id"], round_no, viewer_user_id),
            ).fetchone()
            if b:
                my_board = db.loads(b["grid_json"], [])
                my_marked = db.loads(b["marked_json"], [])
                _, my_completed_lines = evaluate_bingo_lines(my_board, set(my_marked))

        all_boards_map: Dict[str, Any] = {}
        if room["status"] == "finished":
            for b in conn.execute(
                "SELECT user_id, grid_json, marked_json FROM bingo_boards WHERE room_id = ? AND round_no = ?",
                (room["id"], round_no),
            ).fetchall():
                all_boards_map[b["user_id"]] = {
                    "grid": db.loads(b["grid_json"], []),
                    "marked": db.loads(b["marked_json"], []),
                }

    drawn_numbers = [int(d["number"]) for d in draws]
    recent_calls = [
        {"number": int(d["number"]), "caller_name": d["caller_name"] or ""}
        for d in draws[-8:][::-1]
    ]
    turn_order: List[str] = db.loads(room["turn_order_json"], [])
    cur_idx = int(room["current_turn_idx"] or 0) % max(1, len(turn_order)) if turn_order else 0
    current_turn_uid = turn_order[cur_idx] if (room["status"] == "playing" and turn_order) else ""
    nick_by_uid = {p["user_id"]: p["nickname"] for p in parts}

    raw_revealed = room["raw_seed_revealed"] or ""
    mode_meta = BINGO_MODES.get(room["mode"], BINGO_MODES["3line"])
    t_lines = target_lines_for(room["mode"], board_size)

    return {
        "id": room["id"],
        "room_code": room["room_code"],
        "title": room["title"],
        "host_id": room["host_id"],
        "mode": room["mode"],
        "mode_label": f"{board_size}×{board_size} · {mode_meta['label']}",
        "board_size": board_size,
        "max_number": board_size * board_size,
        "target_lines": t_lines,
        "max_players": min(MAX_BINGO_PLAYERS, int(room["max_players"])),
        "status": room["status"],
        "round_no": round_no,
        "turn_order": turn_order,
        "current_turn_user_id": current_turn_uid,
        "current_turn_nickname": nick_by_uid.get(current_turn_uid, ""),
        "is_my_turn": bool(viewer_user_id and current_turn_uid == viewer_user_id),
        "seed_hash": room["seed_hash"],
        "raw_seed_revealed": raw_revealed,
        "seed_verified": verify_seed(raw_revealed, room["seed_hash"]) if raw_revealed else None,
        "drawn_numbers": drawn_numbers,
        "latest_number": drawn_numbers[-1] if drawn_numbers else None,
        "latest_caller": recent_calls[0]["caller_name"] if recent_calls else "",
        "recent_calls": recent_calls,
        "participants": [
            {
                "user_id": p["user_id"],
                "nickname": p["nickname"],
                "avatar_emoji": p["avatar_emoji"],
                "avatar_color": p["avatar_color"],
                "is_ready": bool(p["is_ready"]),
                "is_host": bool(p["is_host"]),
                "connected": bool(p["connected"]),
                "bingo_lines": int(p["bingo_lines"]),
                "finish_rank": p["finish_rank"],
                "is_turn": bool(room["status"] == "playing" and p["user_id"] == current_turn_uid),
            }
            for p in parts
        ],
        "my_board": my_board,
        "my_marked": my_marked,
        "my_completed_lines": my_completed_lines,
        "results": [dict(r) for r in results],
        "revealed_boards": all_boards_map,
    }


def leave_bingo_room(room_code: str, user_id: str) -> Dict[str, Any]:
    """방 나가기: 대기실/종료 방에서 방장이 나가거나 참가자가 0명이 되면 방을 즉시 닫아 유령 방을 방지한다."""
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        row = conn.execute("SELECT * FROM bingo_rooms WHERE room_code = ?", (code,)).fetchone()
        if not row:
            return {"closed": True, "room_code": code}
        is_host = row["host_id"] == user_id
        if row["status"] == "waiting":
            conn.execute(
                "DELETE FROM bingo_participants WHERE room_id = ? AND user_id = ?",
                (row["id"], user_id),
            )
            rem = conn.execute(
                "SELECT COUNT(*) AS c FROM bingo_participants WHERE room_id = ?",
                (row["id"],),
            ).fetchone()["c"]
            if is_host or rem == 0:
                conn.execute("UPDATE bingo_rooms SET status = 'closed' WHERE id = ?", (row["id"],))
                return {"closed": True, "room_code": code}
        else:
            conn.execute(
                "UPDATE bingo_participants SET connected = 0 WHERE room_id = ? AND user_id = ?",
                (row["id"], user_id),
            )
            conn_rem = conn.execute(
                "SELECT COUNT(*) AS c FROM bingo_participants WHERE room_id = ? AND connected = 1",
                (row["id"],),
            ).fetchone()["c"]
            if conn_rem == 0 or row["status"] == "finished":
                conn.execute("UPDATE bingo_rooms SET status = 'closed' WHERE id = ?", (row["id"],))
                return {"closed": True, "room_code": code}
    return {"closed": False, "room_code": code}


def list_open_bingo_rooms(limit: int = 20, active_codes: Optional[Set[str]] = None) -> List[Dict[str, Any]]:
    """실제 접속 중이거나 방금 생성된 열려 있는 빙고방만 표시(유령/방치 방 자동 제외)."""
    cutoff = (datetime.now(timezone.utc) - timedelta(minutes=2)).isoformat(timespec="seconds")
    with db.get_conn() as conn:
        rows = conn.execute(
            """
            SELECT r.id, r.room_code, r.title, r.mode, r.board_size, r.max_players, r.status, r.created_at,
                   p.nickname AS host_nickname, p.avatar_emoji AS host_emoji,
                   (SELECT COUNT(*) FROM bingo_participants bp WHERE bp.room_id = r.id) AS player_count
            FROM bingo_rooms r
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
        size = 7 if int(d.get("board_size") or 5) == 7 else 5
        d["board_size"] = size
        d["max_players"] = min(MAX_BINGO_PLAYERS, int(d.get("max_players") or 4))
        d["can_join"] = d["status"] == "waiting" and int(d["player_count"]) < d["max_players"]
        d["mode_label"] = f"{size}×{size} · {BINGO_MODES.get(d['mode'], BINGO_MODES['3line'])['label']}"
        result.append(d)
        if len(result) >= limit:
            break
    return result


def list_user_bingo_history(user_id: str, limit: int = 20) -> List[Dict[str, Any]]:
    with db.get_conn() as conn:
        rows = conn.execute(
            """
            SELECT r.*, rm.room_code, rm.title, rm.mode, rm.board_size
            FROM bingo_results r
            JOIN bingo_rooms rm ON rm.id = r.room_id
            WHERE r.user_id = ?
            ORDER BY r.created_at DESC
            LIMIT ?
            """,
            (user_id, limit),
        ).fetchall()
    return [dict(r) for r in rows]
