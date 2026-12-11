"""SUDOKU DAILY 핵심 엔진 (유일해 퍼즐 생성 · 20초 숫자 가림 페널티 · 최대 5인 실시간 대결)."""
from __future__ import annotations

import datetime
import json
import math
import random
import time
from typing import Any, Dict, List, Optional, Set, Tuple

from app import db
from app.fairness import seeded_rng

DIFFICULTY_BLANKS = {
    "easy": 32,
    "medium": 42,
    "hard": 48,
    "expert": 53,
}

DIFFICULTY_BASE_SCORE = {
    "easy": 100,
    "medium": 180,
    "hard": 280,
    "expert": 420,
}

MAX_SUDOKU_PLAYERS = 5
FREE_MISTAKES_BEFORE_PENALTY = 3
MAX_HINTS = 3
HIDE_PENALTY_SECONDS = 20
TIME_FREEZE_SECONDS = 15
QUEST_MAX_TRIES = 2

SUDOKU_ITEMS: Dict[str, Dict[str, str]] = {
    "reveal_hidden": {
        "name": "히든 해제",
        "ico": "👁️",
        "desc": "20초 가려진 숫자 즉시 복구(가려진 숫자가 없으면 빈칸 1개 투시)",
    },
    "auto_fill": {
        "name": "찬스 원샷",
        "ico": "⚡",
        "desc": "선택한 빈칸(또는 랜덤 빈칸) 정답 자동 채우기",
    },
    "shield": {
        "name": "실수 방어막",
        "ico": "🛡️",
        "desc": "다음 오답 1회와 20초 가림 페널티 완전 무효화",
    },
    "time_freeze": {
        "name": "시간 동결",
        "ico": "❄️",
        "desc": f"타이머 {TIME_FREEZE_SECONDS}초 정지 및 기록 {TIME_FREEZE_SECONDS}초 단축",
    },
}


def _has_rule_conflict(board: List[List[int]], row: int, col: int, value: int) -> bool:
    """같은 행, 같은 열, 같은 3×3 박스에 이미 동일한 숫자가 있는지 검사한다."""
    if value == 0:
        return False
    for c in range(9):
        if c != col and board[row][c] == value:
            return True
    for r in range(9):
        if r != row and board[r][col] == value:
            return True
    br, bc = (row // 3) * 3, (col // 3) * 3
    for r in range(br, br + 3):
        for c in range(bc, bc + 3):
            if (r != row or c != col) and board[r][c] == value:
                return True
    return False


def _is_valid_completed_sudoku(board: List[List[int]]) -> bool:
    """81칸 모두 1~9이며 모든 행·열·3×3 박스가 정확히 1~9로 완성되었는지 검증한다."""
    full = set(range(1, 10))
    for r in range(9):
        if set(board[r]) != full:
            return False
    for c in range(9):
        if {board[r][c] for r in range(9)} != full:
            return False
    for br in range(0, 9, 3):
        for bc in range(0, 9, 3):
            box = {board[r][c] for r in range(br, br + 3) for c in range(bc, bc + 3)}
            if box != full:
                return False
    return True


def _count_solutions(board: List[List[int]], limit: int = 2) -> int:
    """비트마스크 + MRV 휴리스틱으로 스도쿠 해의 개수를 최대 limit개까지 초고속 검증한다."""
    rows = [0] * 9
    cols = [0] * 9
    boxes = [0] * 9
    empties: List[Tuple[int, int]] = []

    for r in range(9):
        for c in range(9):
            v = board[r][c]
            if v == 0:
                empties.append((r, c))
            else:
                bit = 1 << v
                b = (r // 3) * 3 + (c // 3)
                if (rows[r] & bit) or (cols[c] & bit) or (boxes[b] & bit):
                    return 0
                rows[r] |= bit
                cols[c] |= bit
                boxes[b] |= bit

    full_mask = 0x3FE  # bits 1..9
    count = 0

    def dfs(rem: List[Tuple[int, int]]) -> None:
        nonlocal count
        if count >= limit:
            return
        if not rem:
            count += 1
            return

        best_idx = -1
        best_mask = 0
        best_cnt = 10
        for idx, (r, c) in enumerate(rem):
            b = (r // 3) * 3 + (c // 3)
            avail = full_mask & ~(rows[r] | cols[c] | boxes[b])
            if avail == 0:
                return
            c_bits = avail.bit_count()
            if c_bits < best_cnt:
                best_cnt = c_bits
                best_idx = idx
                best_mask = avail
                if best_cnt == 1:
                    break

        r, c = rem[best_idx]
        b = (r // 3) * 3 + (c // 3)
        next_rem = rem[:best_idx] + rem[best_idx + 1 :]
        mask = best_mask
        while mask and count < limit:
            bit = mask & -mask
            mask ^= bit
            rows[r] |= bit
            cols[c] |= bit
            boxes[b] |= bit
            dfs(next_rem)
            rows[r] ^= bit
            cols[c] ^= bit
            boxes[b] ^= bit

    dfs(empties)
    return count


def generate_sudoku(difficulty: str = "medium", seed_str: Optional[str] = None) -> Tuple[List[List[int]], List[List[int]]]:
    """유효한 9×9 해답과 '단 하나의 유일한 정답'을 보장하는 스도쿠 퍼즐을 생성한다."""
    rng = seeded_rng(seed_str, "sudoku") if seed_str else random.Random()

    base = 3
    side = base * base

    def pattern(r: int, c: int) -> int:
        return (base * (r % base) + r // base + c) % side

    def shuffle(seq: List[int]) -> List[int]:
        arr = list(seq)
        rng.shuffle(arr)
        return arr

    r_base = list(range(base))
    rows = [g * base + r for g in shuffle(r_base) for r in shuffle(r_base)]
    cols = [g * base + c for g in shuffle(r_base) for c in shuffle(r_base)]
    nums = shuffle(list(range(1, side + 1)))

    solution = [[nums[pattern(r, c)] for c in cols] for r in rows]
    puzzle = [row[:] for row in solution]

    target_blanks = DIFFICULTY_BLANKS.get(difficulty, 42)
    positions = [(r, c) for r in range(side) for c in range(side)]
    rng.shuffle(positions)

    removed = 0
    for r, c in positions:
        if removed >= target_blanks:
            break
        saved = puzzle[r][c]
        puzzle[r][c] = 0
        # 복수 해답(애매한 숫자)이 생기지 않도록 유일해(해=1개)일 때만 빈칸 확정!
        if _count_solutions(puzzle, limit=2) == 1:
            removed += 1
        else:
            puzzle[r][c] = saved

    return puzzle, solution


def calculate_sudoku_score(difficulty: str, elapsed_seconds: int, mistakes: int, hints_used: int) -> int:
    base = DIFFICULTY_BASE_SCORE.get(difficulty, 180)
    speed_bonus = max(0, 120 - int(elapsed_seconds // 5))
    penalty = mistakes * 15 + hints_used * 25
    return max(30, base + speed_bonus - penalty)


def _prune_hidden(hidden_cells: List[Dict[str, Any]], now_ts: float) -> List[Dict[str, Any]]:
    """만료된(20초가 지난) 숫자 가림 항목을 정리한다."""
    out: List[Dict[str, Any]] = []
    for h in hidden_cells or []:
        try:
            until = float(h.get("until", 0))
            if until > now_ts:
                out.append({"row": int(h["row"]), "col": int(h["col"]), "until": round(until, 2)})
        except Exception:
            continue
    return out


def _add_hidden_penalty(
    puzzle: List[List[int]],
    current: List[List[int]],
    hidden_cells: List[Dict[str, Any]],
    now_ts: float,
) -> Tuple[List[Dict[str, Any]], Optional[Dict[str, Any]]]:
    """
    오답 페널티: 실수 탈락 대신 보드에 이미 존재하는 숫자 중 하나를 20초간 안 보이게 가린다.
    - 우선 기존 초기 고정 숫자(puzzle[r][c] != 0) 중 아직 안 가려진 칸에서 선택
    - 모두 가려져 있으면 현재 보드에 입력된 다른 숫자 칸에서 선택
    """
    active = _prune_hidden(hidden_cells, now_ts)
    already = {(h["row"], h["col"]) for h in active}

    fixed_candidates = [
        (r, c) for r in range(9) for c in range(9) if puzzle[r][c] != 0 and (r, c) not in already
    ]
    candidates = fixed_candidates or [
        (r, c) for r in range(9) for c in range(9) if current[r][c] != 0 and (r, c) not in already
    ]

    new_until = round(now_ts + HIDE_PENALTY_SECONDS, 2)
    if candidates:
        hr, hc = random.choice(candidates)
        entry = {"row": hr, "col": hc, "until": new_until}
        active.append(entry)
        return active, entry

    if active:
        active[0]["until"] = new_until
        return active, active[0]
    return active, None


def _mask_board_for_client(
    puzzle: List[List[int]],
    board: List[List[int]],
    hidden_cells: List[Dict[str, Any]],
    now_ts: float,
) -> Tuple[List[List[int]], List[List[int]], List[Dict[str, Any]]]:
    """20초간 가려진 칸의 실제 숫자를 클라이언트 응답에서 -1로 마스킹해 보이지 않게 한다."""
    masked_puzzle = [row[:] for row in puzzle]
    masked_board = [row[:] for row in board]
    client_hidden: List[Dict[str, Any]] = []

    for h in _prune_hidden(hidden_cells, now_ts):
        r, c, until = h["row"], h["col"], float(h["until"])
        rem = min(HIDE_PENALTY_SECONDS, max(1, int(math.ceil(until - now_ts))))
        if 0 <= r < 9 and 0 <= c < 9:
            if masked_puzzle[r][c] != 0:
                masked_puzzle[r][c] = -1
            masked_board[r][c] = -1
            client_hidden.append({"row": r, "col": c, "until": until, "remaining_sec": rem})

    return masked_puzzle, masked_board, client_hidden


def _generate_special_cells(puzzle: List[List[int]], seed_str: Optional[str] = None) -> List[Dict[str, Any]]:
    """
    빈칸 중 일부에 특별 칸을 배치한다:
    - 🎯 미션 칸 (quest, 2칸): 2회 시도 안에 맞추면 '👁️ 히든 해제' 아이템 확정 지급!
    - 🎁 찬스 칸 (chance, 3칸): 정답 입력 시 랜덤 아이템 1개 즉시 지급!
    """
    empties = [(r, c) for r in range(9) for c in range(9) if puzzle[r][c] == 0]
    rng = seeded_rng(seed_str, "sudoku_special") if seed_str else random.Random()
    rng.shuffle(empties)

    specials: List[Dict[str, Any]] = []
    for r, c in empties[:2]:
        specials.append({"row": r, "col": c, "kind": "quest", "max_tries": QUEST_MAX_TRIES, "reward": "reveal_hidden"})
    for r, c in empties[2:5]:
        specials.append({"row": r, "col": c, "kind": "chance", "max_tries": 1, "reward": "random"})
    return specials


def _normalize_item_state(raw: Optional[Dict[str, Any]]) -> Dict[str, Any]:
    src = raw if isinstance(raw, dict) else {}
    raw_items = src.get("items") if isinstance(src.get("items"), dict) else {}
    return {
        "items": {k: max(0, int(raw_items.get(k, 0))) for k in SUDOKU_ITEMS},
        "shield_active": bool(src.get("shield_active", False)),
        "streak": max(0, int(src.get("streak", 0))),
        "freeze_until": float(src.get("freeze_until", 0.0)),
        "frozen_bonus_sec": max(0, int(src.get("frozen_bonus_sec", 0))),
        "claimed": list(src.get("claimed") or []),
        "quest_fails": dict(src.get("quest_fails") or {}),
    }


def _format_client_special_cells(
    special_cells: List[Dict[str, Any]],
    item_state: Dict[str, Any],
    current: List[List[int]],
) -> List[Dict[str, Any]]:
    claimed = set(item_state.get("claimed") or [])
    q_fails = item_state.get("quest_fails") or {}
    out: List[Dict[str, Any]] = []
    for sc in special_cells or []:
        r, c = int(sc["row"]), int(sc["col"])
        key = f"{r}-{c}"
        if key in claimed or current[r][c] > 0:
            continue
        kind = sc.get("kind", "chance")
        max_tries = int(sc.get("max_tries", QUEST_MAX_TRIES if kind == "quest" else 1))
        fails = int(q_fails.get(key, 0))
        if kind == "quest" and fails >= max_tries:
            continue
        out.append(
            {
                "row": r,
                "col": c,
                "kind": kind,
                "tries_left": max(1, max_tries - fails),
                "max_tries": max_tries,
            }
        )
    return out


def _client_item_summary(item_state: Dict[str, Any], now_ts: float) -> Dict[str, Any]:
    freeze_until = float(item_state.get("freeze_until", 0.0))
    freeze_rem = max(0, int(math.ceil(freeze_until - now_ts))) if freeze_until > now_ts else 0
    return {
        "items": dict(item_state["items"]),
        "shield_active": bool(item_state["shield_active"]),
        "streak": int(item_state["streak"]),
        "freeze_until": freeze_until if freeze_rem > 0 else 0.0,
        "freeze_remaining_sec": freeze_rem,
        "frozen_bonus_sec": int(item_state["frozen_bonus_sec"]),
        "item_catalog": SUDOKU_ITEMS,
    }


def _handle_correct_rewards(
    row: int,
    col: int,
    special_cells: List[Dict[str, Any]],
    item_state: Dict[str, Any],
) -> List[Dict[str, Any]]:
    """정답 입력 시 미션 칸(🎯)·찬스 칸(🎁)·5연속 정답 콤보 보상을 판정하고 아이템을 지급한다."""
    rewards: List[Dict[str, Any]] = []
    item_state["streak"] = int(item_state.get("streak", 0)) + 1

    key = f"{row}-{col}"
    claimed = set(item_state.get("claimed") or [])
    q_fails = item_state.get("quest_fails") or {}

    if key not in claimed:
        sc = next((s for s in (special_cells or []) if int(s["row"]) == row and int(s["col"]) == col), None)
        if sc:
            kind = sc.get("kind")
            if kind == "quest":
                fails = int(q_fails.get(key, 0))
                max_tries = int(sc.get("max_tries", QUEST_MAX_TRIES))
                if fails < max_tries:
                    item_state["claimed"].append(key)
                    item_state["items"]["reveal_hidden"] += 1
                    meta = SUDOKU_ITEMS["reveal_hidden"]
                    rewards.append(
                        {
                            "item": "reveal_hidden",
                            "label": f"{meta['ico']} {meta['name']}",
                            "source": f"🎯 미션 칸 클리어 ({fails + 1}/{max_tries}회 만에 정답!)",
                        }
                    )
            elif kind == "chance":
                item_state["claimed"].append(key)
                picked = random.choice(list(SUDOKU_ITEMS.keys()))
                item_state["items"][picked] += 1
                meta = SUDOKU_ITEMS[picked]
                rewards.append(
                    {
                        "item": picked,
                        "label": f"{meta['ico']} {meta['name']}",
                        "source": "🎁 찬스 칸 대성공!",
                    }
                )

    if item_state["streak"] > 0 and item_state["streak"] % 5 == 0:
        picked = random.choice(list(SUDOKU_ITEMS.keys()))
        item_state["items"][picked] += 1
        meta = SUDOKU_ITEMS[picked]
        rewards.append(
            {
                "item": picked,
                "label": f"{meta['ico']} {meta['name']}",
                "source": f"🔥 {item_state['streak']}연속 정답 콤보 보너스!",
            }
        )

    return rewards


def _handle_wrong_quest_tracking(
    row: int,
    col: int,
    special_cells: List[Dict[str, Any]],
    item_state: Dict[str, Any],
) -> str:
    """미션 칸에서 오답을 냈을 때 남은 시도 횟수를 차감하고 안내 문구를 반환한다."""
    key = f"{row}-{col}"
    if key in set(item_state.get("claimed") or []):
        return ""
    sc = next((s for s in (special_cells or []) if int(s["row"]) == row and int(s["col"]) == col), None)
    if not sc or sc.get("kind") != "quest":
        return ""
    max_tries = int(sc.get("max_tries", QUEST_MAX_TRIES))
    fails = int(item_state["quest_fails"].get(key, 0)) + 1
    item_state["quest_fails"][key] = fails
    rem = max_tries - fails
    if rem <= 0:
        return " (🎯 미션 칸 시도 횟수 초과로 미션 종료)"
    return f" (🎯 미션 남은 기회 {rem}회)"


def _apply_item_effect(
    item_type: str,
    puzzle: List[List[int]],
    solution: List[List[int]],
    current: List[List[int]],
    hidden_cells: List[Dict[str, Any]],
    item_state: Dict[str, Any],
    now_ts: float,
    row: Optional[int] = None,
    col: Optional[int] = None,
) -> Tuple[List[Dict[str, Any]], str, Optional[Dict[str, Any]]]:
    """아이템 4종 효과를 서버에서 검증·적용하고 (갱신된 hidden_cells, 결과 메시지, 채워진 칸)을 반환한다."""
    if item_type not in SUDOKU_ITEMS:
        raise ValueError("알 수 없는 아이템입니다.")
    if int(item_state["items"].get(item_type, 0)) < 1:
        raise ValueError(f"보유 중인 '{SUDOKU_ITEMS[item_type]['name']}' 아이템이 없습니다.")

    active_hidden = _prune_hidden(hidden_cells, now_ts)
    filled_cell: Optional[Dict[str, Any]] = None

    if item_type == "reveal_hidden":
        if active_hidden:
            item_state["items"][item_type] -= 1
            return [], "👁️ 히든 해제 발동! 20초 가려졌던 숫자가 모두 즉시 복구되었습니다!", None
        raise ValueError("현재 20초 가려진 숫자 칸이 없습니다. 4회 이상 실수로 숫자가 가려졌을 때 사용해 주세요.")

    if item_type == "auto_fill":
        empties = [(r, c) for r in range(9) for c in range(9) if puzzle[r][c] == 0 and current[r][c] != solution[r][c]]
        if not empties:
            raise ValueError("자동으로 채울 빈칸이 남아 있지 않습니다.")
        if row is not None and col is not None and (row, col) in empties:
            tr, tc = int(row), int(col)
        else:
            tr, tc = random.choice(empties)
        current[tr][tc] = solution[tr][tc]
        item_state["items"][item_type] -= 1
        filled_cell = {"row": tr, "col": tc, "value": solution[tr][tc]}
        return active_hidden, "⚡ 찬스 원샷 발동! 정답 숫자 1칸이 자동으로 채워졌습니다!", filled_cell

    if item_type == "shield":
        if item_state["shield_active"]:
            raise ValueError("이미 실수 방어막이 활성화되어 있습니다.")
        item_state["shield_active"] = True
        item_state["items"][item_type] -= 1
        return active_hidden, "🛡️ 실수 방어막 활성화! 다음 오답 1회와 20초 가림 페널티를 막아줍니다!", None

    if item_type == "time_freeze":
        base = max(now_ts, float(item_state.get("freeze_until", 0.0)))
        item_state["freeze_until"] = round(base + TIME_FREEZE_SECONDS, 2)
        item_state["frozen_bonus_sec"] = int(item_state.get("frozen_bonus_sec", 0)) + TIME_FREEZE_SECONDS
        item_state["items"][item_type] -= 1
        return active_hidden, f"❄️ 시간 동결 발동! {TIME_FREEZE_SECONDS}초간 타이머가 정지되고 기록이 {TIME_FREEZE_SECONDS}초 단축됩니다!", None

    return active_hidden, "", None


def start_solo_or_daily(user_id: str, mode: str = "solo", difficulty: str = "medium") -> Dict[str, Any]:
    diff = difficulty if difficulty in DIFFICULTY_BLANKS else "medium"
    today = datetime.date.today().isoformat()
    daily_date = today if mode == "daily" else ""
    seed_str = f"SUDOKU_DAILY_{today}" if mode == "daily" else None
    if mode == "daily":
        diff = "medium"

    puzzle, solution = generate_sudoku(diff, seed_str=seed_str)
    special_cells = _generate_special_cells(puzzle, seed_str=seed_str)
    item_state = _normalize_item_state(None)
    sid = db.new_id("sdk")
    with db.get_conn() as conn:
        conn.execute(
            """
            INSERT INTO sudoku_sessions (
                id, user_id, mode, difficulty, daily_date, puzzle_json, solution_json,
                current_json, mistakes, hints_used, completed, failed, hidden_cells_json,
                special_cells_json, item_state_json, elapsed_seconds, score, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, '[]', ?, ?, 0, 0, ?)
            """,
            (
                sid,
                user_id,
                mode,
                diff,
                daily_date,
                json.dumps(puzzle),
                json.dumps(solution),
                json.dumps(puzzle),
                json.dumps(special_cells),
                json.dumps(item_state),
                db.now_iso(),
            ),
        )
    return get_sudoku_session(sid, user_id)


def get_sudoku_session(session_id: str, user_id: str) -> Dict[str, Any]:
    now_ts = time.time()
    with db.get_conn() as conn:
        row = conn.execute(
            "SELECT * FROM sudoku_sessions WHERE id = ? AND user_id = ?",
            (session_id, user_id),
        ).fetchone()
    if not row:
        raise ValueError("스도쿠 세션을 찾을 수 없습니다.")
    d = dict(row)
    puzzle = db.loads(d["puzzle_json"], [])
    current = db.loads(d["current_json"], [])
    hidden_raw = db.loads(d.get("hidden_cells_json"), [])
    special_raw = db.loads(d.get("special_cells_json"), [])
    item_state = _normalize_item_state(db.loads(d.get("item_state_json"), {}))
    masked_puzzle, masked_current, client_hidden = _mask_board_for_client(puzzle, current, hidden_raw, now_ts)
    return {
        "id": d["id"],
        "mode": d["mode"],
        "difficulty": d["difficulty"],
        "daily_date": d["daily_date"],
        "puzzle": masked_puzzle,
        "current": masked_current,
        "hidden_cells": client_hidden,
        "special_cells": _format_client_special_cells(special_raw, item_state, current),
        **_client_item_summary(item_state, now_ts),
        "free_mistakes_limit": FREE_MISTAKES_BEFORE_PENALTY,
        "hide_penalty_seconds": HIDE_PENALTY_SECONDS,
        "server_time": round(now_ts, 2),
        "mistakes": d["mistakes"],
        "hints_used": d["hints_used"],
        "max_hints": MAX_HINTS,
        "hints_remaining": max(0, MAX_HINTS - int(d["hints_used"])),
        "completed": bool(d["completed"]),
        "failed": False,
        "elapsed_seconds": d["elapsed_seconds"],
        "score": d["score"],
    }


def make_sudoku_move(session_id: str, user_id: str, row: int, col: int, value: int, elapsed_seconds: int = 0) -> Dict[str, Any]:
    if not (0 <= row < 9 and 0 <= col < 9 and 0 <= value <= 9):
        raise ValueError("유효하지 않은 스도쿠 좌표 또는 숫자입니다.")
    now_ts = time.time()
    newly_hidden: Optional[Dict[str, Any]] = None
    reward_events: List[Dict[str, Any]] = []
    shield_blocked = False
    with db.get_conn() as conn:
        rec = conn.execute(
            "SELECT * FROM sudoku_sessions WHERE id = ? AND user_id = ?", (session_id, user_id)
        ).fetchone()
        if not rec:
            raise ValueError("스도쿠 세션을 찾을 수 없습니다.")
        if rec["completed"]:
            return get_sudoku_session(session_id, user_id)

        puzzle = db.loads(rec["puzzle_json"], [])
        solution = db.loads(rec["solution_json"], [])
        current = db.loads(rec["current_json"], [])
        hidden_cells = _prune_hidden(db.loads(rec["hidden_cells_json"], []), now_ts)
        special_cells = db.loads(rec["special_cells_json"], [])
        item_state = _normalize_item_state(db.loads(rec["item_state_json"], {}))

        if puzzle[row][col] != 0:
            raise ValueError("초기 고정 칸은 변경할 수 없습니다.")
        if any(h["row"] == row and h["col"] == col for h in hidden_cells):
            raise ValueError("20초간 가려진 숫자 칸은 잠시 후 다시 나타납니다.")

        mistakes = int(rec["mistakes"])
        is_correct = True
        reject_reason = ""

        if value == 0:
            current[row][col] = 0
        else:
            conflict = _has_rule_conflict(current, row, col, value)
            wrong_answer = solution[row][col] != value
            if conflict or wrong_answer:
                is_correct = False
                if item_state["shield_active"]:
                    # 실수 방어막 발동 → 실수·20초 가림·콤보 초기화 전부 무효화!
                    item_state["shield_active"] = False
                    shield_blocked = True
                    reject_reason = "🛡️ 실수 방어막 발동! 이번 오답과 페널티가 완전히 무효화되었습니다!"
                else:
                    item_state["streak"] = 0
                    quest_note = _handle_wrong_quest_tracking(row, col, special_cells, item_state)
                    mistakes += 1
                    if mistakes > FREE_MISTAKES_BEFORE_PENALTY:
                        hidden_cells, newly_hidden = _add_hidden_penalty(puzzle, current, hidden_cells, now_ts)
                        reject_reason = (
                            f"규칙 위반(실수 {mistakes}회)! 기존 숫자 1개가 {HIDE_PENALTY_SECONDS}초간 가려집니다.{quest_note}"
                            if conflict
                            else f"오답입니다(실수 {mistakes}회)! 기존 숫자 1개가 {HIDE_PENALTY_SECONDS}초간 가려집니다.{quest_note}"
                        )
                    else:
                        remain_free = FREE_MISTAKES_BEFORE_PENALTY - mistakes
                        tail = (
                            f"다음 실수(4회)부터 숫자 {HIDE_PENALTY_SECONDS}초 가림 페널티가 적용됩니다!"
                            if remain_free == 0
                            else f"4회 실수부터 {HIDE_PENALTY_SECONDS}초 가림 페널티 적용"
                        )
                        reject_reason = (
                            f"규칙 위반! (실수 {mistakes}/{FREE_MISTAKES_BEFORE_PENALTY} · {tail}){quest_note}"
                            if conflict
                            else f"오답입니다! (실수 {mistakes}/{FREE_MISTAKES_BEFORE_PENALTY} · {tail}){quest_note}"
                        )
            else:
                was_empty = current[row][col] != value
                current[row][col] = value
                if was_empty:
                    reward_events = _handle_correct_rewards(row, col, special_cells, item_state)

        completed = _is_valid_completed_sudoku(current)
        score = int(rec["score"])
        completed_at = rec["completed_at"]
        effective_elapsed = max(1, int(elapsed_seconds) - int(item_state["frozen_bonus_sec"])) if int(elapsed_seconds) > 0 else 0
        if completed:
            hidden_cells = []
            final_elapsed = max(1, effective_elapsed or int(elapsed_seconds) or 1)
            score = calculate_sudoku_score(rec["difficulty"], final_elapsed, mistakes, int(rec["hints_used"]))
            completed_at = db.now_iso()
        else:
            final_elapsed = max(0, int(elapsed_seconds))

        conn.execute(
            """
            UPDATE sudoku_sessions
            SET current_json = ?, mistakes = ?, completed = ?, failed = 0, hidden_cells_json = ?,
                item_state_json = ?, elapsed_seconds = ?, score = ?, completed_at = ?
            WHERE id = ?
            """,
            (
                json.dumps(current),
                mistakes,
                1 if completed else 0,
                json.dumps(hidden_cells),
                json.dumps(item_state),
                final_elapsed,
                score,
                completed_at,
                session_id,
            ),
        )

    if completed:
        db.record_game_history(
            user_id=user_id,
            game_category="sudoku",
            sub_mode=f"{rec['mode']}:{rec['difficulty']}",
            won=True,
            is_first_place=True,
            completed=True,
            score=score,
            elapsed_seconds=final_elapsed,
            activity_points=30,
            meta={"difficulty": rec["difficulty"], "mistakes": mistakes, "daily_date": rec["daily_date"]},
        )

    res = get_sudoku_session(session_id, user_id)
    res["last_move_correct"] = is_correct
    res["reject_reason"] = reject_reason
    res["rejected_cell"] = {"row": row, "col": col, "value": value} if not is_correct else None
    res["newly_hidden_cell"] = newly_hidden
    res["reward_events"] = reward_events
    res["shield_blocked"] = shield_blocked
    return res


def use_sudoku_item(
    session_id: str,
    user_id: str,
    item_type: str,
    *,
    row: Optional[int] = None,
    col: Optional[int] = None,
    elapsed_seconds: int = 0,
) -> Dict[str, Any]:
    """혼자 하기 / 데일리 챌린지에서 보유 중인 스도쿠 아이템을 사용한다."""
    now_ts = time.time()
    completed_now = False
    score = 0
    final_elapsed = 0
    with db.get_conn() as conn:
        rec = conn.execute(
            "SELECT * FROM sudoku_sessions WHERE id = ? AND user_id = ?", (session_id, user_id)
        ).fetchone()
        if not rec:
            raise ValueError("스도쿠 세션을 찾을 수 없습니다.")
        if rec["completed"]:
            raise ValueError("이미 완료된 게임입니다.")

        puzzle = db.loads(rec["puzzle_json"], [])
        solution = db.loads(rec["solution_json"], [])
        current = db.loads(rec["current_json"], [])
        hidden_cells = db.loads(rec["hidden_cells_json"], [])
        item_state = _normalize_item_state(db.loads(rec["item_state_json"], {}))

        hidden_cells, msg, filled_cell = _apply_item_effect(
            item_type, puzzle, solution, current, hidden_cells, item_state, now_ts, row=row, col=col
        )

        completed_now = _is_valid_completed_sudoku(current)
        completed_at = rec["completed_at"]
        raw_el = max(int(elapsed_seconds), int(rec["elapsed_seconds"] or 0))
        if completed_now:
            hidden_cells = []
            final_elapsed = max(1, raw_el - int(item_state["frozen_bonus_sec"]))
            score = calculate_sudoku_score(rec["difficulty"], final_elapsed, int(rec["mistakes"]), int(rec["hints_used"]))
            completed_at = db.now_iso()
        else:
            final_elapsed = raw_el

        conn.execute(
            """
            UPDATE sudoku_sessions
            SET current_json = ?, hidden_cells_json = ?, item_state_json = ?, completed = ?,
                elapsed_seconds = ?, score = ?, completed_at = ?
            WHERE id = ?
            """,
            (
                json.dumps(current),
                json.dumps(hidden_cells),
                json.dumps(item_state),
                1 if completed_now else 0,
                final_elapsed,
                score if completed_now else int(rec["score"]),
                completed_at,
                session_id,
            ),
        )

    if completed_now:
        db.record_game_history(
            user_id=user_id,
            game_category="sudoku",
            sub_mode=f"{rec['mode']}:{rec['difficulty']}",
            won=True,
            is_first_place=True,
            completed=True,
            score=score,
            elapsed_seconds=final_elapsed,
            activity_points=30,
            meta={"difficulty": rec["difficulty"], "mistakes": int(rec["mistakes"]), "daily_date": rec["daily_date"]},
        )

    res = get_sudoku_session(session_id, user_id)
    res["item_used_message"] = msg
    res["filled_cell"] = filled_cell
    return res


def request_sudoku_hint(
    session_id: str,
    user_id: str,
    row: Optional[int] = None,
    col: Optional[int] = None,
) -> Dict[str, Any]:
    completed_now = False
    score = 0
    with db.get_conn() as conn:
        rec = conn.execute(
            "SELECT * FROM sudoku_sessions WHERE id = ? AND user_id = ?", (session_id, user_id)
        ).fetchone()
        if not rec:
            raise ValueError("스도쿠 세션을 찾을 수 없습니다.")
        if rec["completed"]:
            return get_sudoku_session(session_id, user_id)
        if int(rec["hints_used"]) >= MAX_HINTS:
            raise ValueError(f"힌트는 한 판에 최대 {MAX_HINTS}회까지만 사용할 수 있습니다.")
        solution = db.loads(rec["solution_json"], [])
        current = db.loads(rec["current_json"], [])
        empties = [(r, c) for r in range(9) for c in range(9) if current[r][c] != solution[r][c]]
        if not empties:
            return get_sudoku_session(session_id, user_id)
        if row is not None and col is not None and (int(row), int(col)) in empties:
            r, c = int(row), int(col)
        else:
            r, c = empties[0]
        current[r][c] = solution[r][c]
        hints = int(rec["hints_used"]) + 1
        completed_now = _is_valid_completed_sudoku(current)
        completed_at = rec["completed_at"]
        if completed_now:
            score = calculate_sudoku_score(rec["difficulty"], max(1, int(rec["elapsed_seconds"])), int(rec["mistakes"]), hints)
            completed_at = db.now_iso()
        conn.execute(
            """
            UPDATE sudoku_sessions
            SET current_json = ?, hints_used = ?, completed = ?, score = ?, completed_at = ?
            WHERE id = ?
            """,
            (json.dumps(current), hints, 1 if completed_now else 0, score if completed_now else int(rec["score"]), completed_at, session_id),
        )
    if completed_now:
        db.record_game_history(
            user_id=user_id,
            game_category="sudoku",
            sub_mode=f"{rec['mode']}:{rec['difficulty']}",
            won=True,
            is_first_place=True,
            completed=True,
            score=score,
            elapsed_seconds=max(1, int(rec["elapsed_seconds"])),
            activity_points=30,
            meta={"difficulty": rec["difficulty"], "mistakes": int(rec["mistakes"]), "hints_used": hints},
        )
    res = get_sudoku_session(session_id, user_id)
    res["hint_cell"] = {"row": r, "col": c, "value": solution[r][c]}
    return res


# --- 친구와 스도쿠 실시간 대결방 (최대 5명) ---

def create_sudoku_room(host: Dict[str, Any], difficulty: str = "medium") -> Dict[str, Any]:
    diff = difficulty if difficulty in DIFFICULTY_BLANKS else "medium"
    puzzle, solution = generate_sudoku(diff)
    special_cells = _generate_special_cells(puzzle)
    rid = db.new_id("sdr")
    participants = [
        {
            "user_id": host["id"],
            "nickname": host["nickname"],
            "avatar_emoji": host["avatar_emoji"],
            "is_host": True,
            "is_ready": True,
            "progress": 0,
            "mistakes": 0,
            "finished": False,
            "elapsed_seconds": 0,
            "current": puzzle,
            "hidden_cells": [],
            "item_state": _normalize_item_state(None),
        }
    ]
    with db.get_conn() as conn:
        code = db.gen_room_code(4)
        for _ in range(30):
            if not conn.execute("SELECT 1 FROM sudoku_rooms WHERE room_code = ?", (code,)).fetchone():
                break
            code = db.gen_room_code(4)
        conn.execute(
            """
            INSERT INTO sudoku_rooms (id, room_code, host_id, difficulty, puzzle_json, solution_json, special_cells_json, status, participants_json, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'waiting', ?, ?)
            """,
            (rid, code, host["id"], diff, json.dumps(puzzle), json.dumps(solution), json.dumps(special_cells), json.dumps(participants), db.now_iso()),
        )
    return get_sudoku_room_state(code, host["id"])


def join_sudoku_room(room_code: str, user: Dict[str, Any]) -> Dict[str, Any]:
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        row = conn.execute("SELECT * FROM sudoku_rooms WHERE room_code = ?", (code,)).fetchone()
        if not row:
            raise ValueError("스도쿠 대결방을 찾을 수 없습니다.")
        parts = db.loads(row["participants_json"], [])
        if not any(p["user_id"] == user["id"] for p in parts):
            if row["status"] != "waiting":
                raise ValueError("이미 진행 중이거나 종료된 대결방입니다.")
            if len(parts) >= MAX_SUDOKU_PLAYERS:
                raise ValueError(f"스도쿠 대결방 정원(최대 {MAX_SUDOKU_PLAYERS}명)이 가득 찼습니다.")
            puzzle = db.loads(row["puzzle_json"], [])
            parts.append(
                {
                    "user_id": user["id"],
                    "nickname": user["nickname"],
                    "avatar_emoji": user["avatar_emoji"],
                    "is_host": False,
                    "is_ready": False,
                    "progress": 0,
                    "mistakes": 0,
                    "finished": False,
                    "elapsed_seconds": 0,
                    "current": puzzle,
                    "hidden_cells": [],
                    "item_state": _normalize_item_state(None),
                }
            )
            conn.execute("UPDATE sudoku_rooms SET participants_json = ? WHERE id = ?", (json.dumps(parts), row["id"]))
    return get_sudoku_room_state(code, user["id"])


def start_sudoku_room(room_code: str, user_id: str) -> Dict[str, Any]:
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        row = conn.execute("SELECT * FROM sudoku_rooms WHERE room_code = ?", (code,)).fetchone()
        if not row:
            raise ValueError("스도쿠 대결방을 찾을 수 없습니다.")
        if row["host_id"] != user_id:
            raise ValueError("방장만 대결을 시작할 수 있습니다.")
        parts = db.loads(row["participants_json"], [])
        for p in parts:
            p["is_ready"] = True
        conn.execute(
            "UPDATE sudoku_rooms SET status = 'playing', participants_json = ?, started_at_ts = ? WHERE id = ?",
            (json.dumps(parts), round(time.time(), 2), row["id"]),
        )
    return get_sudoku_room_state(code, user_id)


def update_sudoku_room_difficulty(room_code: str, user_id: str, difficulty: str) -> Dict[str, Any]:
    """대기 중인 스도쿠 대결방에서 방장이 난이도(쉬움/보통/어려움/전문가)를 변경한다."""
    code = room_code.strip().upper()
    diff = difficulty if difficulty in DIFFICULTY_BLANKS else "medium"
    with db.get_conn() as conn:
        row = conn.execute("SELECT * FROM sudoku_rooms WHERE room_code = ?", (code,)).fetchone()
        if not row:
            raise ValueError("스도쿠 대결방을 찾을 수 없습니다.")
        if row["host_id"] != user_id:
            raise ValueError("방장만 난이도를 변경할 수 있습니다.")
        if row["status"] != "waiting":
            raise ValueError("게임 시작 전에만 난이도를 변경할 수 있습니다.")
        puzzle, solution = generate_sudoku(diff)
        special_cells = _generate_special_cells(puzzle)
        parts = db.loads(row["participants_json"], [])
        for p in parts:
            p["current"] = [r[:] for r in puzzle]
            p["progress"] = 0
            p["mistakes"] = 0
            p["hidden_cells"] = []
            p["item_state"] = _normalize_item_state(None)
        conn.execute(
            """
            UPDATE sudoku_rooms
            SET difficulty = ?, puzzle_json = ?, solution_json = ?, special_cells_json = ?, participants_json = ?
            WHERE id = ?
            """,
            (diff, json.dumps(puzzle), json.dumps(solution), json.dumps(special_cells), json.dumps(parts), row["id"]),
        )
    return get_sudoku_room_state(code, user_id)


def leave_sudoku_room(room_code: str, user_id: str) -> Dict[str, Any]:
    """스도쿠 대결방 나가기: 대기실 방장 퇴장 또는 인원 0명 시 방을 즉시 닫는다."""
    code = room_code.strip().upper()
    with db.get_conn() as conn:
        row = conn.execute("SELECT * FROM sudoku_rooms WHERE room_code = ?", (code,)).fetchone()
        if not row:
            return {"closed": True, "room_code": code}
        parts = db.loads(row["participants_json"], [])
        is_host = row["host_id"] == user_id
        if row["status"] == "waiting":
            parts = [p for p in parts if p.get("user_id") != user_id]
            if is_host or not parts:
                conn.execute(
                    "UPDATE sudoku_rooms SET status = 'closed', participants_json = ? WHERE id = ?",
                    (json.dumps(parts), row["id"]),
                )
                return {"closed": True, "room_code": code}
            conn.execute("UPDATE sudoku_rooms SET participants_json = ? WHERE id = ?", (json.dumps(parts), row["id"]))
        elif row["status"] == "finished":
            conn.execute("UPDATE sudoku_rooms SET status = 'closed' WHERE id = ?", (row["id"],))
            return {"closed": True, "room_code": code}
        else:
            parts = [p for p in parts if p.get("user_id") != user_id]
            if not parts:
                conn.execute(
                    "UPDATE sudoku_rooms SET status = 'closed', participants_json = ? WHERE id = ?",
                    (json.dumps(parts), row["id"]),
                )
                return {"closed": True, "room_code": code}
            conn.execute("UPDATE sudoku_rooms SET participants_json = ? WHERE id = ?", (json.dumps(parts), row["id"]))
    return {"closed": False, "room_code": code}


def move_sudoku_room(room_code: str, user_id: str, row_idx: int, col_idx: int, value: int, elapsed_seconds: int = 0) -> Dict[str, Any]:
    if not (0 <= row_idx < 9 and 0 <= col_idx < 9 and 0 <= value <= 9):
        raise ValueError("유효하지 않은 스도쿠 좌표 또는 숫자입니다.")
    code = room_code.strip().upper()
    now_ts = time.time()
    won_now = False
    winner_uid = ""
    diff = "medium"
    score = 0
    is_correct = True
    reject_reason = ""
    newly_hidden: Optional[Dict[str, Any]] = None
    reward_events: List[Dict[str, Any]] = []
    shield_blocked = False

    with db.get_conn() as conn:
        rec = conn.execute("SELECT * FROM sudoku_rooms WHERE room_code = ?", (code,)).fetchone()
        if not rec:
            raise ValueError("스도쿠 대결방을 찾을 수 없습니다.")
        if rec["status"] != "playing":
            raise ValueError("게임이 진행 중이 아닙니다.")
        diff = rec["difficulty"]
        puzzle = db.loads(rec["puzzle_json"], [])
        solution = db.loads(rec["solution_json"], [])
        special_cells = db.loads(rec["special_cells_json"], [])
        parts = db.loads(rec["participants_json"], [])
        me = next((p for p in parts if p["user_id"] == user_id), None)
        if not me:
            raise ValueError("방 참가자가 아닙니다.")
        if puzzle[row_idx][col_idx] != 0:
            raise ValueError("고정 칸은 수정할 수 없습니다.")

        hidden = _prune_hidden(me.get("hidden_cells") or [], now_ts)
        if any(h["row"] == row_idx and h["col"] == col_idx for h in hidden):
            raise ValueError("20초간 가려진 숫자 칸은 잠시 후 다시 나타납니다.")

        item_state = _normalize_item_state(me.get("item_state"))
        cur_board = me["current"]
        if value == 0:
            cur_board[row_idx][col_idx] = 0
        else:
            conflict = _has_rule_conflict(cur_board, row_idx, col_idx, value)
            wrong_ans = solution[row_idx][col_idx] != value
            if conflict or wrong_ans:
                is_correct = False
                if item_state["shield_active"]:
                    item_state["shield_active"] = False
                    shield_blocked = True
                    reject_reason = "🛡️ 실수 방어막 발동! 이번 오답과 페널티가 무효화되었습니다!"
                else:
                    item_state["streak"] = 0
                    quest_note = _handle_wrong_quest_tracking(row_idx, col_idx, special_cells, item_state)
                    me["mistakes"] = int(me.get("mistakes", 0)) + 1
                    if me["mistakes"] > FREE_MISTAKES_BEFORE_PENALTY:
                        hidden, newly_hidden = _add_hidden_penalty(puzzle, cur_board, hidden, now_ts)
                        reject_reason = (
                            f"규칙 위반(실수 {me['mistakes']}회)! 기존 숫자 1개가 {HIDE_PENALTY_SECONDS}초간 가려집니다.{quest_note}"
                            if conflict
                            else f"오답입니다(실수 {me['mistakes']}회)! 기존 숫자 1개가 {HIDE_PENALTY_SECONDS}초간 가려집니다.{quest_note}"
                        )
                    else:
                        remain_free = FREE_MISTAKES_BEFORE_PENALTY - me["mistakes"]
                        tail = (
                            f"다음 실수(4회)부터 {HIDE_PENALTY_SECONDS}초 가림 적용!"
                            if remain_free == 0
                            else f"4회부터 {HIDE_PENALTY_SECONDS}초 가림"
                        )
                        reject_reason = (
                            f"규칙 위반! (실수 {me['mistakes']}/{FREE_MISTAKES_BEFORE_PENALTY} · {tail}){quest_note}"
                            if conflict
                            else f"오답입니다! (실수 {me['mistakes']}/{FREE_MISTAKES_BEFORE_PENALTY} · {tail}){quest_note}"
                        )
            else:
                was_empty = cur_board[row_idx][col_idx] != value
                cur_board[row_idx][col_idx] = value
                if was_empty:
                    reward_events = _handle_correct_rewards(row_idx, col_idx, special_cells, item_state)

        me["hidden_cells"] = hidden
        me["item_state"] = item_state
        total_blanks = sum(1 for r in range(9) for c in range(9) if puzzle[r][c] == 0)
        solved_blanks = sum(1 for r in range(9) for c in range(9) if puzzle[r][c] == 0 and cur_board[r][c] == solution[r][c])
        me["progress"] = int(round((solved_blanks / max(1, total_blanks)) * 100))
        started_ts = float(rec["started_at_ts"] or 0)
        computed_elapsed = int(round(now_ts - started_ts)) if started_ts > 0 else int(elapsed_seconds)
        raw_elapsed = max(1, int(elapsed_seconds) if int(elapsed_seconds) > 0 else computed_elapsed)
        actual_elapsed = max(1, raw_elapsed - int(item_state["frozen_bonus_sec"]))
        me["elapsed_seconds"] = actual_elapsed

        winner_id = rec["winner_id"]
        status = rec["status"]
        if _is_valid_completed_sudoku(cur_board):
            me["finished"] = True
            me["hidden_cells"] = []
            if not winner_id:
                winner_id = user_id
                winner_uid = user_id
                status = "finished"
                won_now = True
                score = calculate_sudoku_score(diff, actual_elapsed, me["mistakes"], 0) + 80

        conn.execute(
            "UPDATE sudoku_rooms SET participants_json = ?, winner_id = ?, status = ? WHERE id = ?",
            (json.dumps(parts), winner_id, status, rec["id"]),
        )

    if won_now:
        for p in parts:
            is_win = p["user_id"] == winner_uid
            db.record_game_history(
                user_id=p["user_id"],
                game_category="sudoku",
                sub_mode=f"duel:{diff}",
                room_code=code,
                won=is_win,
                is_first_place=is_win,
                completed=bool(p.get("finished", False)),
                score=score if is_win else max(10, int(p.get("progress", 0))),
                elapsed_seconds=int(p.get("elapsed_seconds", 0)),
                activity_points=40 if is_win else 15,
                meta={"difficulty": diff, "mistakes": int(p.get("mistakes", 0)), "progress": int(p.get("progress", 0))},
            )

    res = get_sudoku_room_state(code, user_id)
    res["last_move_correct"] = is_correct
    res["reject_reason"] = reject_reason
    res["rejected_cell"] = {"row": row_idx, "col": col_idx, "value": value} if not is_correct else None
    res["newly_hidden_cell"] = newly_hidden
    res["reward_events"] = reward_events
    res["shield_blocked"] = shield_blocked
    return res


def use_sudoku_room_item(
    room_code: str,
    user_id: str,
    item_type: str,
    *,
    row: Optional[int] = None,
    col: Optional[int] = None,
    elapsed_seconds: int = 0,
) -> Dict[str, Any]:
    """친구와 스도쿠 대결방에서 보유 중인 아이템을 사용한다."""
    code = room_code.strip().upper()
    now_ts = time.time()
    won_now = False
    winner_uid = ""
    diff = "medium"
    score = 0

    with db.get_conn() as conn:
        rec = conn.execute("SELECT * FROM sudoku_rooms WHERE room_code = ?", (code,)).fetchone()
        if not rec:
            raise ValueError("스도쿠 대결방을 찾을 수 없습니다.")
        if rec["status"] != "playing":
            raise ValueError("게임이 진행 중일 때만 아이템을 사용할 수 있습니다.")
        diff = rec["difficulty"]
        puzzle = db.loads(rec["puzzle_json"], [])
        solution = db.loads(rec["solution_json"], [])
        parts = db.loads(rec["participants_json"], [])
        me = next((p for p in parts if p["user_id"] == user_id), None)
        if not me:
            raise ValueError("방 참가자가 아닙니다.")

        item_state = _normalize_item_state(me.get("item_state"))
        hidden = me.get("hidden_cells") or []
        cur_board = me["current"]

        hidden, msg, filled_cell = _apply_item_effect(
            item_type, puzzle, solution, cur_board, hidden, item_state, now_ts, row=row, col=col
        )
        me["hidden_cells"] = hidden
        me["item_state"] = item_state

        total_blanks = sum(1 for r in range(9) for c in range(9) if puzzle[r][c] == 0)
        solved_blanks = sum(1 for r in range(9) for c in range(9) if puzzle[r][c] == 0 and cur_board[r][c] == solution[r][c])
        me["progress"] = int(round((solved_blanks / max(1, total_blanks)) * 100))

        started_ts = float(rec["started_at_ts"] or 0)
        computed_elapsed = int(round(now_ts - started_ts)) if started_ts > 0 else int(elapsed_seconds)
        raw_elapsed = max(1, int(elapsed_seconds) if int(elapsed_seconds) > 0 else computed_elapsed)
        actual_elapsed = max(1, raw_elapsed - int(item_state["frozen_bonus_sec"]))
        me["elapsed_seconds"] = actual_elapsed

        winner_id = rec["winner_id"]
        status = rec["status"]
        if _is_valid_completed_sudoku(cur_board):
            me["finished"] = True
            me["hidden_cells"] = []
            if not winner_id:
                winner_id = user_id
                winner_uid = user_id
                status = "finished"
                won_now = True
                score = calculate_sudoku_score(diff, actual_elapsed, int(me.get("mistakes", 0)), 0) + 80

        conn.execute(
            "UPDATE sudoku_rooms SET participants_json = ?, winner_id = ?, status = ? WHERE id = ?",
            (json.dumps(parts), winner_id, status, rec["id"]),
        )

    if won_now:
        for p in parts:
            is_win = p["user_id"] == winner_uid
            db.record_game_history(
                user_id=p["user_id"],
                game_category="sudoku",
                sub_mode=f"duel:{diff}",
                room_code=code,
                won=is_win,
                is_first_place=is_win,
                completed=bool(p.get("finished", False)),
                score=score if is_win else max(10, int(p.get("progress", 0))),
                elapsed_seconds=int(p.get("elapsed_seconds", 0)),
                activity_points=40 if is_win else 15,
                meta={"difficulty": diff, "mistakes": int(p.get("mistakes", 0)), "progress": int(p.get("progress", 0))},
            )

    res = get_sudoku_room_state(code, user_id)
    res["item_used_message"] = msg
    res["filled_cell"] = filled_cell
    return res


def list_open_sudoku_rooms(limit: int = 20, active_codes: Optional[Set[str]] = None) -> List[Dict[str, Any]]:
    """실제 접속 중이거나 방금 생성된 스도쿠 대결방 목록(유령 방 자동 제외, 최대 5명)."""
    cutoff = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(minutes=2)).isoformat(timespec="seconds")
    with db.get_conn() as conn:
        rows = conn.execute(
            """
            SELECT r.id, r.room_code, r.difficulty, r.status, r.participants_json, r.created_at,
                   p.nickname AS host_nickname, p.avatar_emoji AS host_emoji
            FROM sudoku_rooms r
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
        parts = db.loads(d.pop("participants_json", "[]"), [])
        if not parts:
            continue
        is_recent = str(d.get("created_at") or "") >= cutoff
        is_live = active_codes is not None and d["room_code"] in active_codes
        if not (is_live or is_recent):
            continue
        d["player_count"] = len(parts)
        d["max_players"] = MAX_SUDOKU_PLAYERS
        d["can_join"] = d["status"] == "waiting" and len(parts) < MAX_SUDOKU_PLAYERS
        result.append(d)
        if len(result) >= limit:
            break
    return result


def get_sudoku_room_state(room_code: str, viewer_user_id: Optional[str] = None) -> Dict[str, Any]:
    code = room_code.strip().upper()
    now_ts = time.time()
    with db.get_conn() as conn:
        rec = conn.execute("SELECT * FROM sudoku_rooms WHERE room_code = ?", (code,)).fetchone()
    if not rec:
        raise ValueError("스도쿠 대결방을 찾을 수 없습니다.")
    puzzle = db.loads(rec["puzzle_json"], [])
    special_cells = db.loads(rec["special_cells_json"], [])
    parts = db.loads(rec["participants_json"], [])
    my_board = puzzle
    my_hidden_raw: List[Dict[str, Any]] = []
    my_item_state = _normalize_item_state(None)
    safe_parts = []
    for p in parts:
        p_hidden = _prune_hidden(p.get("hidden_cells") or [], now_ts)
        p_item = _normalize_item_state(p.get("item_state"))
        if viewer_user_id and p["user_id"] == viewer_user_id:
            my_board = p.get("current", puzzle)
            my_hidden_raw = p_hidden
            my_item_state = p_item
        sp = {k: v for k, v in p.items() if k not in ("current", "hidden_cells", "item_state")}
        sp["hidden_count"] = len(p_hidden)
        sp["streak"] = p_item["streak"]
        sp["shield_active"] = p_item["shield_active"]
        safe_parts.append(sp)

    masked_puzzle, masked_board, client_hidden = _mask_board_for_client(puzzle, my_board, my_hidden_raw, now_ts)
    started_ts = float(rec["started_at_ts"] or 0)
    elapsed_now = max(0, int(round(now_ts - started_ts))) if (rec["status"] == "playing" and started_ts > 0) else 0
    return {
        "id": rec["id"],
        "room_code": rec["room_code"],
        "host_id": rec["host_id"],
        "difficulty": rec["difficulty"],
        "max_players": MAX_SUDOKU_PLAYERS,
        "status": rec["status"],
        "winner_id": rec["winner_id"],
        "started_at_ts": started_ts,
        "elapsed_seconds": elapsed_now,
        "puzzle": masked_puzzle,
        "my_board": masked_board,
        "hidden_cells": client_hidden,
        "special_cells": _format_client_special_cells(special_cells, my_item_state, my_board),
        **_client_item_summary(my_item_state, now_ts),
        "free_mistakes_limit": FREE_MISTAKES_BEFORE_PENALTY,
        "hide_penalty_seconds": HIDE_PENALTY_SECONDS,
        "server_time": round(now_ts, 2),
        "participants": safe_parts,
    }


def list_user_sudoku_history(user_id: str, limit: int = 30) -> Dict[str, Any]:
    """사용자의 스도쿠 게임 시간 기록과 난이도별 최단 클리어 기록·평균 시간을 반환한다."""
    with db.get_conn() as conn:
        rows = conn.execute(
            """
            SELECT id, sub_mode, room_code, won, completed, score, elapsed_seconds, meta_json, played_at
            FROM game_history
            WHERE user_id = ? AND game_category = 'sudoku'
            ORDER BY played_at DESC
            LIMIT ?
            """,
            (user_id, max(limit, 50)),
        ).fetchall()

    records: List[Dict[str, Any]] = []
    best_by_diff: Dict[str, int] = {}
    completed_times: List[int] = []

    for r in rows:
        meta = db.loads(r["meta_json"], {})
        sub = str(r["sub_mode"] or "solo:medium")
        parts = sub.split(":", 1)
        mode = parts[0] if parts else "solo"
        diff = meta.get("difficulty") or (parts[1] if len(parts) > 1 else "medium")
        elapsed = int(r["elapsed_seconds"] or 0)
        is_comp = bool(r["completed"])

        if is_comp and elapsed > 0:
            completed_times.append(elapsed)
            if diff not in best_by_diff or elapsed < best_by_diff[diff]:
                best_by_diff[diff] = elapsed

        if len(records) < limit:
            records.append(
                {
                    "id": r["id"],
                    "mode": mode,
                    "difficulty": diff,
                    "room_code": r["room_code"] or "",
                    "won": bool(r["won"]),
                    "completed": is_comp,
                    "score": int(r["score"] or 0),
                    "elapsed_seconds": elapsed,
                    "mistakes": int(meta.get("mistakes", 0)),
                    "hints_used": int(meta.get("hints_used", 0)),
                    "played_at": r["played_at"],
                }
            )

    return {
        "total_completed": len(completed_times),
        "best_overall_seconds": min(completed_times) if completed_times else None,
        "avg_seconds": int(round(sum(completed_times) / len(completed_times))) if completed_times else None,
        "best_by_difficulty": best_by_diff,
        "records": records,
    }


def get_sudoku_time_leaderboard(difficulty: str = "all", limit: int = 50) -> Dict[str, Any]:
    """아이디별 스도쿠 최단 클리어 시간 순위표(전체 또는 난이도별)를 반환한다."""
    diff_filter = difficulty if difficulty in DIFFICULTY_BLANKS else "all"
    with db.get_conn() as conn:
        rows = conn.execute(
            """
            SELECT gh.user_id, gh.sub_mode, gh.elapsed_seconds, gh.score, gh.meta_json, gh.played_at,
                   p.username, p.nickname, p.avatar_emoji, p.is_guest
            FROM game_history gh
            JOIN profiles p ON p.id = gh.user_id
            WHERE gh.game_category = 'sudoku' AND gh.completed = 1 AND gh.elapsed_seconds > 0
            ORDER BY gh.elapsed_seconds ASC, gh.played_at ASC
            """
        ).fetchall()

    by_user: Dict[str, Dict[str, Any]] = {}
    for r in rows:
        meta = db.loads(r["meta_json"], {})
        sub = str(r["sub_mode"] or "solo:medium")
        parts = sub.split(":", 1)
        mode = parts[0] if parts else "solo"
        rec_diff = meta.get("difficulty") or (parts[1] if len(parts) > 1 else "medium")
        if diff_filter != "all" and rec_diff != diff_filter:
            continue

        uid = r["user_id"]
        elapsed = int(r["elapsed_seconds"] or 0)
        mistakes = int(meta.get("mistakes", 0))
        score = int(r["score"] or 0)

        if uid not in by_user:
            by_user[uid] = {
                "user_id": uid,
                "username": r["username"],
                "nickname": r["nickname"],
                "avatar_emoji": r["avatar_emoji"],
                "is_guest": bool(r["is_guest"]),
                "best_seconds": elapsed,
                "best_difficulty": rec_diff,
                "best_mode": mode,
                "best_mistakes": mistakes,
                "best_score": score,
                "best_played_at": r["played_at"],
                "completed_count": 1,
                "time_sum": elapsed,
            }
        else:
            cur = by_user[uid]
            cur["completed_count"] += 1
            cur["time_sum"] += elapsed
            if (elapsed, mistakes, -score) < (cur["best_seconds"], cur["best_mistakes"], -cur["best_score"]):
                cur["best_seconds"] = elapsed
                cur["best_difficulty"] = rec_diff
                cur["best_mode"] = mode
                cur["best_mistakes"] = mistakes
                cur["best_score"] = score
                cur["best_played_at"] = r["played_at"]

    ranked = list(by_user.values())
    ranked.sort(key=lambda x: (x["best_seconds"], x["best_mistakes"], -x["best_score"], x["best_played_at"]))

    out = []
    for idx, item in enumerate(ranked[:limit], start=1):
        item["rank"] = idx
        item["avg_seconds"] = int(round(item["time_sum"] / max(1, item["completed_count"])))
        item.pop("time_sum", None)
        out.append(item)

    return {
        "difficulty": diff_filter,
        "rankings": out,
    }
