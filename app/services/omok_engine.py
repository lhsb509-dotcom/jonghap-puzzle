"""15×15 표준 오목(OMOK) 엔진 — AI 대전(3단계) + 친구 실시간 1:1 대결 + 자유룰/렌주룰 금수 판정."""
from __future__ import annotations

import json
import random
from typing import Any, Dict, List, Optional, Set, Tuple

from app import db

BOARD_SIZE = 15
EMPTY = 0
BLACK = 1
WHITE = 2
AI_USER_ID = "__OMOK_AI__"

AI_LABELS = {
    "easy": "쉬움 AI",
    "medium": "보통 AI",
    "hard": "고수 AI",
}

RULE_LABELS = {
    "renju": "렌주룰 (흑 3·3/4·4/장목 금수)",
    "free": "자유룰 (금수 없음)",
}

DIRECTIONS = ((0, 1), (1, 0), (1, 1), (1, -1))


def _empty_board() -> List[List[int]]:
    return [[EMPTY] * BOARD_SIZE for _ in range(BOARD_SIZE)]


def _in_bounds(r: int, c: int) -> bool:
    return 0 <= r < BOARD_SIZE and 0 <= c < BOARD_SIZE


def _line_stones(board: List[List[int]], r: int, c: int, dr: int, dc: int, stone: int) -> List[Tuple[int, int]]:
    """(r, c)를 포함해 (dr, dc) 방향으로 연속된 같은 돌 좌표를 정렬해 반환한다."""
    pts: List[Tuple[int, int]] = [(r, c)]
    nr, nc = r + dr, c + dc
    while _in_bounds(nr, nc) and board[nr][nc] == stone:
        pts.append((nr, nc))
        nr += dr
        nc += dc
    nr, nc = r - dr, c - dc
    while _in_bounds(nr, nc) and board[nr][nc] == stone:
        pts.insert(0, (nr, nc))
        nr -= dr
        nc -= dc
    return pts


def find_win_line(board: List[List[int]], r: int, c: int, stone: int, rule: str = "renju") -> List[List[int]]:
    """(r, c)에 stone이 놓여 있을 때 승리 5목 좌표를 반환한다. 승리 아니면 빈 리스트."""
    for dr, dc in DIRECTIONS:
        pts = _line_stones(board, r, c, dr, dc, stone)
        if rule == "renju" and stone == BLACK:
            if len(pts) == 5:
                return [[pr, pc] for pr, pc in pts]
        else:
            if len(pts) >= 5:
                return [[pr, pc] for pr, pc in pts[:5]]
    return []


def _is_exact_five(board: List[List[int]], r: int, c: int, stone: int) -> bool:
    for dr, dc in DIRECTIONS:
        if len(_line_stones(board, r, c, dr, dc, stone)) == 5:
            return True
    return False


def _is_overline(board: List[List[int]], r: int, c: int, stone: int) -> bool:
    for dr, dc in DIRECTIONS:
        if len(_line_stones(board, r, c, dr, dc, stone)) >= 6:
            return True
    return False


def _line_string(board: List[List[int]], r: int, c: int, dr: int, dc: int, stone: int, span: int = 5) -> str:
    """(r, c)를 중심으로 -span..+span 구간의 문자열('1'=내돌, '0'=빈칸, '2'=상대/벽)을 만든다."""
    out: List[str] = []
    for k in range(-span, span + 1):
        nr, nc = r + dr * k, c + dc * k
        if not _in_bounds(nr, nc):
            out.append("2")
        else:
            v = board[nr][nc]
            out.append("1" if v == stone else ("0" if v == EMPTY else "2"))
    return "".join(out)


def _direction_makes_four(board: List[List[int]], r: int, c: int, dr: int, dc: int) -> int:
    """
    흑돌이 (r, c)에 놓여 있다고 가정할 때, (dr, dc) 방향에서 한 수 더 두어 정확히 5목이 되는
    유효 4의 개수를 반환한다(보통 0 또는 1, 한 줄 양쪽 분리 4·4인 경우 2).
    """
    win_spots: List[Tuple[int, int]] = []
    for k in range(-4, 5):
        if k == 0:
            continue
        nr, nc = r + dr * k, c + dc * k
        if not _in_bounds(nr, nc) or board[nr][nc] != EMPTY:
            continue
        board[nr][nc] = BLACK
        if len(_line_stones(board, nr, nc, dr, dc, BLACK)) == 5:
            win_spots.append((nr, nc))
        board[nr][nc] = EMPTY

    if not win_spots:
        return 0
    # _1111_ 형태는 열린 4(1개의 4), 1011101처럼 양쪽으로 떨어져 두 개의 4가 되는 특수 패턴은 2개
    if len(win_spots) >= 2:
        # 두 빈칸이 연속된 4개의 돌 바로 양끝에 붙어 있으면 단일 열린 4
        pts = _line_stones(board, r, c, dr, dc, BLACK)
        if len(pts) == 4:
            return 1
        # 거리가 6 이상 떨어진 분리형 4·4(예: 1011101)
        d = max(abs(win_spots[0][0] - win_spots[-1][0]), abs(win_spots[0][1] - win_spots[-1][1]))
        if d >= 5:
            return 2
        return 1
    return 1


def _direction_makes_open_three(board: List[List[int]], r: int, c: int, dr: int, dc: int) -> bool:
    """
    흑돌이 (r, c)에 놓여 있을 때, (dr, dc) 방향에 한 수 더 두면 '양쪽이 열린 4(활사)'가
    만들어지는지(3·3 판정용 열린 3) 검사한다.
    """
    if _direction_makes_four(board, r, c, dr, dc) > 0:
        return False
    for k in range(-4, 5):
        if k == 0:
            continue
        nr, nc = r + dr * k, c + dc * k
        if not _in_bounds(nr, nc) or board[nr][nc] != EMPTY:
            continue
        board[nr][nc] = BLACK
        # (nr, nc)를 놓아 장목이 되지 않으면서 양쪽 끝이 모두 정확히 5목 승리점이 되면 활사!
        pts = _line_stones(board, nr, nc, dr, dc, BLACK)
        if len(pts) == 4:
            # 양끝 칸 확인
            r1, c1 = pts[0][0] - dr, pts[0][1] - dc
            r2, c2 = pts[-1][0] + dr, pts[-1][1] + dc
            if _in_bounds(r1, c1) and _in_bounds(r2, c2) and board[r1][c1] == EMPTY and board[r2][c2] == EMPTY:
                # 양끝에 두었을 때 6목(장목)이 안 되는지 체크
                r1b, c1b = r1 - dr, c1 - dc
                r2b, c2b = r2 + dr, c2 + dc
                over1 = _in_bounds(r1b, c1b) and board[r1b][c1b] == BLACK
                over2 = _in_bounds(r2b, c2b) and board[r2b][c2b] == BLACK
                if not over1 and not over2:
                    board[nr][nc] = EMPTY
                    return True
        board[nr][nc] = EMPTY
    return False


def check_black_forbidden(board: List[List[int]], r: int, c: int) -> Optional[Tuple[str, str]]:
    """
    렌주룰에서 흑돌을 빈칸 (r, c)에 둘 때 금수 여부를 반환한다.
    - 금수이면 (코드, 한글 사유), 합법 수이면 None 반환.
    - 정확히 5목 완성 시 승리이므로 금수 아님!
    """
    if not _in_bounds(r, c) or board[r][c] != EMPTY:
        return None
    board[r][c] = BLACK
    try:
        if _is_exact_five(board, r, c, BLACK):
            return None
        if _is_overline(board, r, c, BLACK):
            return ("overline", "장목(6목 이상)은 흑돌 금수입니다.")
        four_cnt = 0
        three_cnt = 0
        for dr, dc in DIRECTIONS:
            f = _direction_makes_four(board, r, c, dr, dc)
            four_cnt += f
            if f == 0 and _direction_makes_open_three(board, r, c, dr, dc):
                three_cnt += 1
        if four_cnt >= 2:
            return ("double_four", "4·4(쌍사)는 흑돌 금수입니다.")
        if three_cnt >= 2:
            return ("double_three", "3·3(쌍삼)은 흑돌 금수입니다.")
        return None
    finally:
        board[r][c] = EMPTY


def list_forbidden_cells(board: List[List[int]], rule: str, turn_stone: int) -> List[List[int]]:
    """현재 흑 차례 & 렌주룰일 때 보드 위 금수 좌표 리스트를 빠르게 계산해 반환한다."""
    if rule != "renju" or turn_stone != BLACK:
        return []
    black_cnt = sum(1 for r in range(BOARD_SIZE) for c in range(BOARD_SIZE) if board[r][c] == BLACK)
    if black_cnt < 4:
        return []
    candidates: Set[Tuple[int, int]] = set()
    for r in range(BOARD_SIZE):
        for c in range(BOARD_SIZE):
            if board[r][c] == BLACK:
                for dr in range(-2, 3):
                    for dc in range(-2, 3):
                        nr, nc = r + dr, c + dc
                        if _in_bounds(nr, nc) and board[nr][nc] == EMPTY:
                            candidates.add((nr, nc))
    out: List[List[int]] = []
    for r, c in sorted(candidates):
        if check_black_forbidden(board, r, c) is not None:
            out.append([r, c])
    return out


# --- 오목 AI 엔진 (빠르고 똑똑한 패턴 평가 + 2수 위협 탐색) ---

def _candidate_moves(board: List[List[int]], radius: int = 2) -> List[Tuple[int, int]]:
    has_any = False
    cands: Set[Tuple[int, int]] = set()
    for r in range(BOARD_SIZE):
        for c in range(BOARD_SIZE):
            if board[r][c] != EMPTY:
                has_any = True
                for dr in range(-radius, radius + 1):
                    for dc in range(-radius, radius + 1):
                        nr, nc = r + dr, c + dc
                        if _in_bounds(nr, nc) and board[nr][nc] == EMPTY:
                            cands.add((nr, nc))
    if not has_any:
        return [(BOARD_SIZE // 2, BOARD_SIZE // 2)]
    return list(cands)


def _score_point_for_stone(board: List[List[int]], r: int, c: int, stone: int, rule: str) -> int:
    """(r, c)에 stone을 놓았을 때 4방향의 공격 패턴 점수를 계산한다."""
    board[r][c] = stone
    try:
        total = 0
        open_threes = 0
        fours = 0
        for dr, dc in DIRECTIONS:
            pts = _line_stones(board, r, c, dr, dc, stone)
            cnt = len(pts)
            if rule == "renju" and stone == BLACK:
                if cnt == 5:
                    return 1_000_000
                if cnt >= 6:
                    return -1_000_000
            else:
                if cnt >= 5:
                    return 1_000_000

            # 양끝 열림 상태 및 한 칸 띈 연결(띄어 3/4) 패턴 평가
            s = _line_string(board, r, c, dr, dc, stone, span=4)
            if "011110" in s:
                total += 120_000
                fours += 1
            elif "01111" in s or "11110" in s or "10111" in s or "11011" in s or "11101" in s:
                total += 18_000
                fours += 1
            elif "01110" in s:
                # 양쪽 끝 너머 한 칸 더 확인해 진짜 활삼인지 가중치
                if "001110" in s or "011100" in s:
                    total += 14_000
                    open_threes += 1
                else:
                    total += 3_000
            elif "010110" in s or "011010" in s:
                total += 11_000
                open_threes += 1
            elif "01112" in s or "21110" in s or "010112" in s or "211010" in s:
                total += 1_500
            elif "001100" in s or "01100" in s or "00110" in s:
                total += 800
            elif "01010" in s:
                total += 550
            elif cnt == 2:
                total += 180
            else:
                total += 25

        # 복합 위협 보너스 (4-3, 4-4, 3-3)
        if fours >= 2:
            total += 90_000
        elif fours >= 1 and open_threes >= 1:
            total += 85_000
        elif open_threes >= 2:
            total += 45_000

        # 중앙(천원)에 가까울수록 소폭 가산점
        center = BOARD_SIZE // 2
        total += max(0, 14 - (abs(r - center) + abs(c - center))) * 6
        return total
    finally:
        board[r][c] = EMPTY


def choose_ai_move(board: List[List[int]], ai_stone: int, level: str = "medium", rule: str = "renju") -> Tuple[int, int]:
    """난이도(easy/medium/hard)에 맞춰 오목 AI의 다음 착수 좌표를 선택한다."""
    opp_stone = WHITE if ai_stone == BLACK else BLACK
    cands = _candidate_moves(board, radius=2)
    legal: List[Tuple[int, int]] = []
    for r, c in cands:
        if rule == "renju" and ai_stone == BLACK and check_black_forbidden(board, r, c) is not None:
            continue
        legal.append((r, c))
    if not legal:
        # 후보에 합법수가 없으면 전체 빈칸 탐색
        for r in range(BOARD_SIZE):
            for c in range(BOARD_SIZE):
                if board[r][c] == EMPTY:
                    if rule == "renju" and ai_stone == BLACK and check_black_forbidden(board, r, c) is not None:
                        continue
                    legal.append((r, c))
    if not legal:
        return (BOARD_SIZE // 2, BOARD_SIZE // 2)
    if len(legal) == 1:
        return legal[0]

    # 1) 즉시 승리 수 최우선
    for r, c in legal:
        board[r][c] = ai_stone
        win = bool(find_win_line(board, r, c, ai_stone, rule))
        board[r][c] = EMPTY
        if win:
            return (r, c)

    # 2) 상대 즉시 승리 차단 (쉬움 AI도 85% 확률로 방어, 보통/고수는 100%)
    block_moves: List[Tuple[int, int]] = []
    for r, c in legal:
        if rule == "renju" and opp_stone == BLACK and check_black_forbidden(board, r, c) is not None:
            continue
        board[r][c] = opp_stone
        opp_win = bool(find_win_line(board, r, c, opp_stone, rule))
        board[r][c] = EMPTY
        if opp_win:
            block_moves.append((r, c))
    if block_moves and (level != "easy" or random.random() < 0.85):
        return block_moves[0]

    # 3) 공격 + 방어 종합 평가
    def_weight = 0.88 if level == "easy" else (1.02 if level == "medium" else 1.12)
    scored: List[Tuple[float, int, int]] = []
    for r, c in legal:
        atk = _score_point_for_stone(board, r, c, ai_stone, rule)
        if rule == "renju" and opp_stone == BLACK and check_black_forbidden(board, r, c) is not None:
            dfn = 0
        else:
            dfn = _score_point_for_stone(board, r, c, opp_stone, rule)
        score = atk * 1.05 + dfn * def_weight + random.uniform(0, 12)
        scored.append((score, r, c))

    scored.sort(key=lambda x: x[0], reverse=True)

    # 고수 AI: 상위 8수 대상으로 1수 앞 상대 최강 반격까지 살펴 역전 방지
    if level == "hard" and len(scored) > 1 and scored[0][0] < 110_000:
        best_val = -1e18
        best_move = (scored[0][1], scored[0][2])
        top_n = scored[:8]
        for base_s, r, c in top_n:
            board[r][c] = ai_stone
            # 내 수 이후 상대가 만들 수 있는 최대 위협 점수 확인
            opp_cands = _candidate_moves(board, radius=1)[:14]
            worst_opp = 0
            for orow, ocol in opp_cands:
                if rule == "renju" and opp_stone == BLACK and check_black_forbidden(board, orow, ocol) is not None:
                    continue
                os = _score_point_for_stone(board, orow, ocol, opp_stone, rule)
                if os > worst_opp:
                    worst_opp = os
            board[r][c] = EMPTY
            val = base_s - worst_opp * 0.55
            if val > best_val:
                best_val = val
                best_move = (r, c)
        return best_move

    if level == "easy":
        pool = scored[: min(4, len(scored))]
        pick = random.choice(pool)
        return (pick[1], pick[2])
    if level == "medium" and len(scored) >= 2 and scored[0][0] - scored[1][0] < 350:
        pick = random.choice(scored[:2])
        return (pick[1], pick[2])
    return (scored[0][1], scored[0][2])


# --- DB 영속화 & 멀티플레이/AI 대국 서비스 ---

def _user_profile_map(conn, uids: List[str]) -> Dict[str, Dict[str, Any]]:
    real_ids = [u for u in set(uids) if u and u != AI_USER_ID]
    out: Dict[str, Dict[str, Any]] = {}
    if real_ids:
        placeholders = ",".join("?" for _ in real_ids)
        rows = conn.execute(
            f"SELECT id, username, nickname, avatar_emoji FROM profiles WHERE id IN ({placeholders})",
            real_ids,
        ).fetchall()
        for r in rows:
            out[r["id"]] = dict(r)
    return out


def _player_meta(uid: str, prof_map: Dict[str, Dict[str, Any]], ai_level: str) -> Optional[Dict[str, Any]]:
    if not uid:
        return None
    if uid == AI_USER_ID:
        return {
            "user_id": AI_USER_ID,
            "nickname": AI_LABELS.get(ai_level, "보통 AI"),
            "avatar_emoji": "🤖",
            "is_ai": True,
        }
    p = prof_map.get(uid)
    if not p:
        return {"user_id": uid, "nickname": "플레이어", "avatar_emoji": "⚫", "is_ai": False}
    return {
        "user_id": uid,
        "nickname": p["nickname"],
        "avatar_emoji": p["avatar_emoji"] or "🎯",
        "is_ai": False,
    }


def _serialize_room(conn, rec: Any, viewer_user_id: Optional[str] = None) -> Dict[str, Any]:
    d = dict(rec)
    board = db.loads(d["board_json"], _empty_board())
    moves = db.loads(d["moves_json"], [])
    win_line = db.loads(d["win_line_json"], [])
    prof_map = _user_profile_map(conn, [d["host_id"], d["black_user_id"], d["white_user_id"]])
    black_p = _player_meta(d["black_user_id"], prof_map, d["ai_level"])
    white_p = _player_meta(d["white_user_id"], prof_map, d["ai_level"])

    my_stone = 0
    if viewer_user_id:
        if viewer_user_id == d["black_user_id"]:
            my_stone = BLACK
        elif viewer_user_id == d["white_user_id"]:
            my_stone = WHITE

    is_my_turn = bool(d["status"] == "playing" and my_stone != 0 and my_stone == int(d["turn_stone"]))
    forbidden = list_forbidden_cells(board, d["rule"], int(d["turn_stone"])) if d["status"] == "playing" else []
    last_move = moves[-1] if moves else None

    return {
        "id": d["id"],
        "room_code": d["room_code"],
        "host_id": d["host_id"],
        "mode": d["mode"],
        "ai_level": d["ai_level"],
        "ai_label": AI_LABELS.get(d["ai_level"], d["ai_level"]),
        "rule": d["rule"],
        "rule_label": RULE_LABELS.get(d["rule"], d["rule"]),
        "status": d["status"],
        "board_size": BOARD_SIZE,
        "board": board,
        "moves": moves,
        "move_count": len(moves),
        "last_move": last_move,
        "turn_stone": int(d["turn_stone"]),
        "winner_stone": int(d["winner_stone"]),
        "winner_user_id": d["winner_user_id"],
        "win_line": win_line,
        "round_no": int(d["round_no"]),
        "black_player": black_p,
        "white_player": white_p,
        "my_stone": my_stone,
        "is_my_turn": is_my_turn,
        "can_undo": bool(d["mode"] == "ai" and d["status"] == "playing" and len(moves) >= 2 and is_my_turn),
        "forbidden_cells": forbidden,
        "player_count": (1 if d["black_user_id"] else 0) + (1 if d["white_user_id"] else 0),
    }


def _gen_unique_omok_code(conn) -> str:
    for _ in range(40):
        code = db.gen_room_code(4)
        exists = conn.execute("SELECT 1 FROM omok_rooms WHERE room_code = ?", (code,)).fetchone()
        if not exists:
            return code
    return db.gen_room_code(6)


def _record_omok_result(
    room_code: str,
    mode: str,
    ai_level: str,
    rule: str,
    black_uid: str,
    white_uid: str,
    winner_stone: int,
    move_count: int,
) -> None:
    """대국 종료 시 양측 실제 플레이어 전적을 통합 game_history('omok')에 기록한다."""
    sub_mode = f"{mode}:{ai_level if mode == 'ai' else rule}"
    for uid, st in ((black_uid, BLACK), (white_uid, WHITE)):
        if not uid or uid == AI_USER_ID:
            continue
        won = winner_stone == st
        draw = winner_stone == 3
        score = 50 if won else (20 if draw else 10)
        if mode == "ai" and won:
            score += {"easy": 10, "medium": 25, "hard": 50}.get(ai_level, 20)
        pts = 25 if won else (12 if draw else 8)
        db.record_game_history(
            user_id=uid,
            game_category="omok",
            sub_mode=sub_mode,
            room_code=room_code,
            won=won,
            is_first_place=won,
            completed=True,
            score=score,
            activity_points=pts,
            meta={"rule": rule, "mode": mode, "ai_level": ai_level, "stone": st, "moves": move_count, "draw": draw},
        )


def start_ai_omok(
    user: Dict[str, Any],
    ai_level: str = "medium",
    rule: str = "renju",
    player_stone: int = BLACK,
) -> Dict[str, Any]:
    lvl = ai_level if ai_level in AI_LABELS else "medium"
    rl = rule if rule in RULE_LABELS else "renju"
    p_stone = WHITE if int(player_stone) == WHITE else BLACK
    black_uid = user["id"] if p_stone == BLACK else AI_USER_ID
    white_uid = AI_USER_ID if p_stone == BLACK else user["id"]

    board = _empty_board()
    moves: List[Dict[str, Any]] = []
    turn_stone = BLACK

    # 플레이어가 백(후공)을 선택하면 AI가 먼저 천원(7, 7)에 착수!
    if p_stone == WHITE:
        ar, ac = BOARD_SIZE // 2, BOARD_SIZE // 2
        board[ar][ac] = BLACK
        moves.append({"r": ar, "c": ac, "stone": BLACK, "turn": 1})
        turn_stone = WHITE

    now = db.now_iso()
    with db.get_conn() as conn:
        code = _gen_unique_omok_code(conn)
        rid = db.new_id("omk")
        conn.execute(
            """
            INSERT INTO omok_rooms (
                id, room_code, host_id, black_user_id, white_user_id, mode, ai_level, rule,
                status, board_json, moves_json, turn_stone, winner_stone, winner_user_id,
                win_line_json, round_no, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, 'ai', ?, ?, 'playing', ?, ?, ?, 0, '', '[]', 1, ?, ?)
            """,
            (
                rid,
                code,
                user["id"],
                black_uid,
                white_uid,
                lvl,
                rl,
                json.dumps(board),
                json.dumps(moves),
                turn_stone,
                now,
                now,
            ),
        )
        rec = conn.execute("SELECT * FROM omok_rooms WHERE id = ?", (rid,)).fetchone()
        return _serialize_room(conn, rec, user["id"])


def create_omok_room(host: Dict[str, Any], rule: str = "renju") -> Dict[str, Any]:
    rl = rule if rule in RULE_LABELS else "renju"
    now = db.now_iso()
    with db.get_conn() as conn:
        code = _gen_unique_omok_code(conn)
        rid = db.new_id("omk")
        conn.execute(
            """
            INSERT INTO omok_rooms (
                id, room_code, host_id, black_user_id, white_user_id, mode, ai_level, rule,
                status, board_json, moves_json, turn_stone, winner_stone, winner_user_id,
                win_line_json, round_no, created_at, updated_at
            ) VALUES (?, ?, ?, ?, '', 'pvp', 'medium', ?, 'waiting', ?, '[]', 1, 0, '', '[]', 1, ?, ?)
            """,
            (rid, code, host["id"], host["id"], rl, json.dumps(_empty_board()), now, now),
        )
        rec = conn.execute("SELECT * FROM omok_rooms WHERE id = ?", (rid,)).fetchone()
        return _serialize_room(conn, rec, host["id"])


def list_open_omok_rooms(limit: int = 20, active_codes: Optional[Set[str]] = None) -> List[Dict[str, Any]]:
    with db.get_conn() as conn:
        rows = conn.execute(
            """
            SELECT * FROM omok_rooms
            WHERE mode = 'pvp' AND status IN ('waiting', 'playing')
            ORDER BY created_at DESC LIMIT ?
            """,
            (limit,),
        ).fetchall()
        prof_map = _user_profile_map(conn, [r["host_id"] for r in rows])
        out: List[Dict[str, Any]] = []
        for r in rows:
            code = r["room_code"]
            if active_codes is not None and code not in active_codes and r["status"] == "waiting":
                # 방금 만든 직후 아직 WS 연결 전일 수 있으므로 30초 내 방은 유지
                pass
            p_cnt = (1 if r["black_user_id"] else 0) + (1 if r["white_user_id"] else 0)
            host_p = prof_map.get(r["host_id"]) or {}
            out.append(
                {
                    "room_code": code,
                    "rule": r["rule"],
                    "rule_label": RULE_LABELS.get(r["rule"], r["rule"]),
                    "status": r["status"],
                    "host_nickname": host_p.get("nickname", "방장"),
                    "player_count": p_cnt,
                    "max_players": 2,
                    "can_join": r["status"] == "waiting" and p_cnt < 2,
                }
            )
        return out


def join_omok_room(room_code: str, user: Dict[str, Any]) -> Dict[str, Any]:
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        rec = conn.execute("SELECT * FROM omok_rooms WHERE room_code = ?", (code,)).fetchone()
        if not rec or rec["status"] == "closed":
            raise ValueError("존재하지 않거나 종료된 오목 방입니다.")
        if rec["mode"] != "pvp":
            raise ValueError("AI 개인 대국방에는 참가할 수 없습니다.")

        uid = user["id"]
        if uid in (rec["black_user_id"], rec["white_user_id"]):
            return _serialize_room(conn, rec, uid)
        if rec["white_user_id"]:
            raise ValueError("이미 2명이 모두 입장한 오목 방입니다.")

        conn.execute(
            "UPDATE omok_rooms SET white_user_id = ?, status = 'playing', updated_at = ? WHERE id = ?",
            (uid, db.now_iso(), rec["id"]),
        )
        fresh = conn.execute("SELECT * FROM omok_rooms WHERE id = ?", (rec["id"],)).fetchone()
        return _serialize_room(conn, fresh, uid)


def get_omok_room_state(room_code: str, viewer_user_id: Optional[str] = None) -> Dict[str, Any]:
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        rec = conn.execute("SELECT * FROM omok_rooms WHERE room_code = ?", (code,)).fetchone()
        if not rec:
            raise ValueError("오목 방을 찾을 수 없습니다.")
        return _serialize_room(conn, rec, viewer_user_id)


def place_omok_stone(room_code: str, user_id: str, row: int, col: int) -> Dict[str, Any]:
    code = room_code.strip().upper()
    if not _in_bounds(row, col):
        raise ValueError("유효하지 않은 오목판 좌표입니다.")

    finish_record = None
    with db.get_conn() as conn:
        rec = conn.execute("SELECT * FROM omok_rooms WHERE room_code = ?", (code,)).fetchone()
        if not rec:
            raise ValueError("오목 방을 찾을 수 없습니다.")
        if rec["status"] != "playing":
            raise ValueError("현재 대국이 진행 중이 아닙니다.")

        turn_stone = int(rec["turn_stone"])
        expected_uid = rec["black_user_id"] if turn_stone == BLACK else rec["white_user_id"]
        if expected_uid != user_id:
            raise ValueError("현재 내 차례가 아닙니다.")

        board = db.loads(rec["board_json"], _empty_board())
        moves = db.loads(rec["moves_json"], [])
        rule = rec["rule"]

        if board[row][col] != EMPTY:
            raise ValueError("이미 돌이 놓인 자리입니다.")

        if rule == "renju" and turn_stone == BLACK:
            forb = check_black_forbidden(board, row, col)
            if forb is not None:
                raise ValueError(forb[1])

        # 플레이어 착수
        board[row][col] = turn_stone
        moves.append({"r": row, "c": col, "stone": turn_stone, "turn": len(moves) + 1})

        win_line = find_win_line(board, row, col, turn_stone, rule)
        status = "playing"
        winner_stone = 0
        winner_uid = ""
        next_stone = WHITE if turn_stone == BLACK else BLACK

        if win_line:
            status = "finished"
            winner_stone = turn_stone
            winner_uid = user_id
        elif len(moves) >= BOARD_SIZE * BOARD_SIZE:
            status = "finished"
            winner_stone = 3
        elif rec["mode"] == "ai":
            # AI 즉시 응수
            ai_stone = next_stone
            ar, ac = choose_ai_move(board, ai_stone, level=rec["ai_level"], rule=rule)
            if _in_bounds(ar, ac) and board[ar][ac] == EMPTY:
                board[ar][ac] = ai_stone
                moves.append({"r": ar, "c": ac, "stone": ai_stone, "turn": len(moves) + 1})
                ai_win = find_win_line(board, ar, ac, ai_stone, rule)
                if ai_win:
                    status = "finished"
                    winner_stone = ai_stone
                    winner_uid = AI_USER_ID
                    win_line = ai_win
                elif len(moves) >= BOARD_SIZE * BOARD_SIZE:
                    status = "finished"
                    winner_stone = 3
                else:
                    next_stone = turn_stone

        conn.execute(
            """
            UPDATE omok_rooms
            SET board_json = ?, moves_json = ?, turn_stone = ?, status = ?,
                winner_stone = ?, winner_user_id = ?, win_line_json = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                json.dumps(board),
                json.dumps(moves),
                next_stone,
                status,
                winner_stone,
                winner_uid,
                json.dumps(win_line),
                db.now_iso(),
                rec["id"],
            ),
        )
        if status == "finished":
            finish_record = (
                code,
                rec["mode"],
                rec["ai_level"],
                rule,
                rec["black_user_id"],
                rec["white_user_id"],
                winner_stone,
                len(moves),
            )
        fresh = conn.execute("SELECT * FROM omok_rooms WHERE id = ?", (rec["id"],)).fetchone()
        state = _serialize_room(conn, fresh, user_id)

    if finish_record:
        _record_omok_result(*finish_record)
    return state


def undo_omok_move(room_code: str, user_id: str) -> Dict[str, Any]:
    """AI 대전에서 내 마지막 착수 + AI 응수 2수를 되돌린다."""
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        rec = conn.execute("SELECT * FROM omok_rooms WHERE room_code = ?", (code,)).fetchone()
        if not rec:
            raise ValueError("오목 방을 찾을 수 없습니다.")
        if rec["mode"] != "ai":
            raise ValueError("무르기는 AI 대전에서만 사용할 수 있습니다.")
        if rec["status"] != "playing":
            raise ValueError("진행 중인 대국에서만 무를 수 있습니다.")
        if user_id not in (rec["black_user_id"], rec["white_user_id"]):
            raise PermissionError("본인의 대국만 무를 수 있습니다.")

        board = db.loads(rec["board_json"], _empty_board())
        moves = db.loads(rec["moves_json"], [])
        if len(moves) < 2:
            raise ValueError("되돌릴 수가 없습니다.")

        for _ in range(2):
            m = moves.pop()
            board[int(m["r"])][int(m["c"])] = EMPTY

        conn.execute(
            "UPDATE omok_rooms SET board_json = ?, moves_json = ?, updated_at = ? WHERE id = ?",
            (json.dumps(board), json.dumps(moves), db.now_iso(), rec["id"]),
        )
        fresh = conn.execute("SELECT * FROM omok_rooms WHERE id = ?", (rec["id"],)).fetchone()
        return _serialize_room(conn, fresh, user_id)


def resign_omok(room_code: str, user_id: str) -> Dict[str, Any]:
    code = room_code.strip().upper()
    finish_record = None
    with db.get_conn() as conn:
        rec = conn.execute("SELECT * FROM omok_rooms WHERE room_code = ?", (code,)).fetchone()
        if not rec:
            raise ValueError("오목 방을 찾을 수 없습니다.")
        if rec["status"] != "playing":
            raise ValueError("진행 중인 대국이 아닙니다.")
        if user_id == rec["black_user_id"]:
            winner_stone = WHITE
            winner_uid = rec["white_user_id"]
        elif user_id == rec["white_user_id"]:
            winner_stone = BLACK
            winner_uid = rec["black_user_id"]
        else:
            raise PermissionError("대국 참가자만 기권할 수 있습니다.")

        moves = db.loads(rec["moves_json"], [])
        conn.execute(
            """
            UPDATE omok_rooms
            SET status = 'finished', winner_stone = ?, winner_user_id = ?, updated_at = ?
            WHERE id = ?
            """,
            (winner_stone, winner_uid, db.now_iso(), rec["id"]),
        )
        finish_record = (
            code,
            rec["mode"],
            rec["ai_level"],
            rec["rule"],
            rec["black_user_id"],
            rec["white_user_id"],
            winner_stone,
            len(moves),
        )
        fresh = conn.execute("SELECT * FROM omok_rooms WHERE id = ?", (rec["id"],)).fetchone()
        state = _serialize_room(conn, fresh, user_id)

    if finish_record:
        _record_omok_result(*finish_record)
    return state


def restart_omok(room_code: str, user_id: str, rule: Optional[str] = None) -> Dict[str, Any]:
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        rec = conn.execute("SELECT * FROM omok_rooms WHERE room_code = ?", (code,)).fetchone()
        if not rec:
            raise ValueError("오목 방을 찾을 수 없습니다.")
        if user_id not in (rec["black_user_id"], rec["white_user_id"]):
            raise PermissionError("대국 참가자만 재대국을 시작할 수 있습니다.")

        next_rule = rule if rule in RULE_LABELS else rec["rule"]
        board = _empty_board()
        moves: List[Dict[str, Any]] = []
        turn_stone = BLACK

        if rec["mode"] == "pvp":
            # 친구 대결 재대국: 흑/백 공평하게 교대!
            if not rec["white_user_id"]:
                raise ValueError("상대방이 입장해야 시작할 수 있습니다.")
            black_uid = rec["white_user_id"]
            white_uid = rec["black_user_id"]
        else:
            black_uid = rec["black_user_id"]
            white_uid = rec["white_user_id"]
            if black_uid == AI_USER_ID:
                ar, ac = BOARD_SIZE // 2, BOARD_SIZE // 2
                board[ar][ac] = BLACK
                moves.append({"r": ar, "c": ac, "stone": BLACK, "turn": 1})
                turn_stone = WHITE

        conn.execute(
            """
            UPDATE omok_rooms
            SET black_user_id = ?, white_user_id = ?, rule = ?, status = 'playing',
                board_json = ?, moves_json = ?, turn_stone = ?,
                winner_stone = 0, winner_user_id = '', win_line_json = '[]',
                round_no = round_no + 1, updated_at = ?
            WHERE id = ?
            """,
            (black_uid, white_uid, next_rule, json.dumps(board), json.dumps(moves), turn_stone, db.now_iso(), rec["id"]),
        )
        fresh = conn.execute("SELECT * FROM omok_rooms WHERE id = ?", (rec["id"],)).fetchone()
        return _serialize_room(conn, fresh, user_id)


def leave_omok_room(room_code: str, user_id: str) -> Dict[str, Any]:
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        rec = conn.execute("SELECT * FROM omok_rooms WHERE room_code = ?", (code,)).fetchone()
        if not rec:
            return {"closed": True, "room_code": code}
        if rec["mode"] == "ai" or rec["host_id"] == user_id or rec["status"] == "finished":
            conn.execute("UPDATE omok_rooms SET status = 'closed', updated_at = ? WHERE id = ?", (db.now_iso(), rec["id"]))
            return {"closed": True, "room_code": code}
        if rec["white_user_id"] == user_id:
            conn.execute(
                "UPDATE omok_rooms SET white_user_id = '', status = 'waiting', updated_at = ? WHERE id = ?",
                (db.now_iso(), rec["id"]),
            )
            fresh = conn.execute("SELECT * FROM omok_rooms WHERE id = ?", (rec["id"],)).fetchone()
            return _serialize_room(conn, fresh, rec["host_id"])
        return {"closed": True, "room_code": code}
