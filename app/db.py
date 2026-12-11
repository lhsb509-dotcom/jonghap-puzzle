"""SQLite 로컬 실시간 데이터베이스 (Supabase MODULE 7 스키마와 1:1 대응)."""
from __future__ import annotations

import json
import secrets
import sqlite3
import string
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, Iterator, List, Optional

from app.config import DB_PATH


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def new_id(prefix: str = "") -> str:
    raw = uuid.uuid4().hex[:12]
    return f"{prefix}_{raw}" if prefix else raw


def gen_room_code(length: int = 4) -> str:
    """모바일에서 보고 바로 입력하기 쉬운 숫자 방 번호(기본 4자리: 1000~9999)를 발급한다."""
    if length == 4:
        return str(secrets.randbelow(9000) + 1000)
    alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    return "".join(secrets.choice(alphabet) for _ in range(length))


@contextmanager
def get_conn(db_path: Path = DB_PATH) -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(str(db_path), timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(db_path: Path = DB_PATH) -> None:
    with get_conn(db_path) as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS profiles (
                id TEXT PRIMARY KEY,
                username TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                nickname TEXT NOT NULL,
                avatar_color TEXT NOT NULL DEFAULT '#38bdf8',
                avatar_emoji TEXT NOT NULL DEFAULT '🎯',
                invite_code TEXT UNIQUE NOT NULL,
                is_guest INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS friendships (
                id TEXT PRIMARY KEY,
                requester_id TEXT NOT NULL,
                addressee_id TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'pending',
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                UNIQUE(requester_id, addressee_id),
                FOREIGN KEY (requester_id) REFERENCES profiles(id) ON DELETE CASCADE,
                FOREIGN KEY (addressee_id) REFERENCES profiles(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS sudoku_sessions (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                mode TEXT NOT NULL DEFAULT 'solo',
                difficulty TEXT NOT NULL DEFAULT 'medium',
                daily_date TEXT DEFAULT '',
                puzzle_json TEXT NOT NULL,
                solution_json TEXT NOT NULL,
                current_json TEXT NOT NULL,
                mistakes INTEGER DEFAULT 0,
                hints_used INTEGER DEFAULT 0,
                completed INTEGER DEFAULT 0,
                elapsed_seconds INTEGER DEFAULT 0,
                score INTEGER DEFAULT 0,
                created_at TEXT NOT NULL,
                completed_at TEXT DEFAULT '',
                FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS sudoku_rooms (
                id TEXT PRIMARY KEY,
                room_code TEXT UNIQUE NOT NULL,
                host_id TEXT NOT NULL,
                difficulty TEXT NOT NULL DEFAULT 'medium',
                puzzle_json TEXT NOT NULL,
                solution_json TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'waiting',
                winner_id TEXT DEFAULT '',
                participants_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS bingo_rooms (
                id TEXT PRIMARY KEY,
                room_code TEXT UNIQUE NOT NULL,
                title TEXT NOT NULL DEFAULT 'FRIENDS BINGO',
                host_id TEXT NOT NULL,
                mode TEXT NOT NULL DEFAULT '3line',
                board_size INTEGER NOT NULL DEFAULT 5,
                max_players INTEGER NOT NULL DEFAULT 4,
                use_free_center INTEGER NOT NULL DEFAULT 0,
                draw_interval_sec INTEGER NOT NULL DEFAULT 4,
                status TEXT NOT NULL DEFAULT 'waiting',
                seed_hash TEXT NOT NULL DEFAULT '',
                raw_seed TEXT NOT NULL DEFAULT '',
                raw_seed_revealed TEXT NOT NULL DEFAULT '',
                draw_deck_json TEXT NOT NULL DEFAULT '[]',
                turn_order_json TEXT NOT NULL DEFAULT '[]',
                current_turn_idx INTEGER NOT NULL DEFAULT 0,
                round_no INTEGER NOT NULL DEFAULT 1,
                started_at TEXT DEFAULT '',
                finished_at TEXT DEFAULT '',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS bingo_participants (
                id TEXT PRIMARY KEY,
                room_id TEXT NOT NULL,
                user_id TEXT NOT NULL,
                nickname TEXT NOT NULL,
                avatar_emoji TEXT NOT NULL DEFAULT '🎯',
                avatar_color TEXT NOT NULL DEFAULT '#38bdf8',
                is_ready INTEGER NOT NULL DEFAULT 0,
                is_host INTEGER NOT NULL DEFAULT 0,
                connected INTEGER NOT NULL DEFAULT 1,
                bingo_lines INTEGER NOT NULL DEFAULT 0,
                finish_rank INTEGER,
                joined_at TEXT NOT NULL,
                UNIQUE(room_id, user_id),
                FOREIGN KEY (room_id) REFERENCES bingo_rooms(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS bingo_boards (
                id TEXT PRIMARY KEY,
                room_id TEXT NOT NULL,
                round_no INTEGER NOT NULL DEFAULT 1,
                user_id TEXT NOT NULL,
                grid_json TEXT NOT NULL,
                marked_json TEXT NOT NULL DEFAULT '[]',
                created_at TEXT NOT NULL,
                UNIQUE(room_id, round_no, user_id),
                FOREIGN KEY (room_id) REFERENCES bingo_rooms(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS bingo_draws (
                id TEXT PRIMARY KEY,
                room_id TEXT NOT NULL,
                round_no INTEGER NOT NULL DEFAULT 1,
                draw_order INTEGER NOT NULL,
                number INTEGER NOT NULL,
                caller_id TEXT NOT NULL DEFAULT '',
                caller_name TEXT NOT NULL DEFAULT '',
                drawn_at TEXT NOT NULL,
                UNIQUE(room_id, round_no, draw_order),
                UNIQUE(room_id, round_no, number),
                FOREIGN KEY (room_id) REFERENCES bingo_rooms(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS bingo_results (
                id TEXT PRIMARY KEY,
                room_id TEXT NOT NULL,
                round_no INTEGER NOT NULL DEFAULT 1,
                user_id TEXT NOT NULL,
                nickname TEXT NOT NULL DEFAULT '',
                rank_no INTEGER NOT NULL,
                bingo_lines INTEGER NOT NULL DEFAULT 0,
                total_draws INTEGER NOT NULL DEFAULT 0,
                won INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                FOREIGN KEY (room_id) REFERENCES bingo_rooms(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS lucky_rooms (
                id TEXT PRIMARY KEY,
                room_code TEXT UNIQUE NOT NULL,
                host_id TEXT NOT NULL,
                game_type TEXT NOT NULL,
                title TEXT NOT NULL DEFAULT 'FRIENDS LUCKY',
                max_players INTEGER NOT NULL DEFAULT 20,
                status TEXT NOT NULL DEFAULT 'waiting',
                seed_hash TEXT NOT NULL DEFAULT '',
                raw_seed TEXT NOT NULL DEFAULT '',
                raw_seed_revealed TEXT NOT NULL DEFAULT '',
                round_no INTEGER NOT NULL DEFAULT 1,
                state_json TEXT NOT NULL DEFAULT '{}',
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS lucky_participants (
                id TEXT PRIMARY KEY,
                room_id TEXT NOT NULL,
                user_id TEXT DEFAULT '',
                display_name TEXT NOT NULL,
                avatar_emoji TEXT NOT NULL DEFAULT '🎲',
                is_ready INTEGER NOT NULL DEFAULT 0,
                is_host INTEGER NOT NULL DEFAULT 0,
                joined_at TEXT NOT NULL,
                FOREIGN KEY (room_id) REFERENCES lucky_rooms(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS lucky_game_settings (
                room_id TEXT PRIMARY KEY,
                settings_json TEXT NOT NULL DEFAULT '{}',
                updated_at TEXT NOT NULL,
                FOREIGN KEY (room_id) REFERENCES lucky_rooms(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS lucky_results (
                id TEXT PRIMARY KEY,
                room_id TEXT NOT NULL,
                round_no INTEGER NOT NULL DEFAULT 1,
                game_type TEXT NOT NULL,
                result_json TEXT NOT NULL,
                seed_hash TEXT NOT NULL,
                raw_seed TEXT NOT NULL,
                created_at TEXT NOT NULL,
                FOREIGN KEY (room_id) REFERENCES lucky_rooms(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS custom_lucky_games (
                id TEXT PRIMARY KEY,
                owner_id TEXT NOT NULL,
                title TEXT NOT NULL,
                base_game_type TEXT NOT NULL DEFAULT 'custom',
                participants_json TEXT NOT NULL DEFAULT '[]',
                outcomes_json TEXT NOT NULL DEFAULT '[]',
                winner_count INTEGER NOT NULL DEFAULT 1,
                dud_count INTEGER NOT NULL DEFAULT 1,
                reveal_mode TEXT NOT NULL DEFAULT 'instant',
                duration_sec INTEGER NOT NULL DEFAULT 15,
                theme TEXT NOT NULL DEFAULT 'neon',
                sound_enabled INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                FOREIGN KEY (owner_id) REFERENCES profiles(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS omok_rooms (
                id TEXT PRIMARY KEY,
                room_code TEXT UNIQUE NOT NULL,
                host_id TEXT NOT NULL,
                black_user_id TEXT NOT NULL,
                white_user_id TEXT NOT NULL DEFAULT '',
                mode TEXT NOT NULL DEFAULT 'ai',
                ai_level TEXT NOT NULL DEFAULT 'medium',
                rule TEXT NOT NULL DEFAULT 'renju',
                status TEXT NOT NULL DEFAULT 'waiting',
                board_json TEXT NOT NULL,
                moves_json TEXT NOT NULL DEFAULT '[]',
                turn_stone INTEGER NOT NULL DEFAULT 1,
                winner_stone INTEGER NOT NULL DEFAULT 0,
                winner_user_id TEXT NOT NULL DEFAULT '',
                win_line_json TEXT NOT NULL DEFAULT '[]',
                round_no INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS game_history (
                id TEXT PRIMARY KEY,
                user_id TEXT NOT NULL,
                game_category TEXT NOT NULL,
                sub_mode TEXT NOT NULL DEFAULT '',
                room_code TEXT NOT NULL DEFAULT '',
                won INTEGER NOT NULL DEFAULT 0,
                is_first_place INTEGER NOT NULL DEFAULT 0,
                is_picked INTEGER NOT NULL DEFAULT 0,
                completed INTEGER NOT NULL DEFAULT 1,
                score INTEGER NOT NULL DEFAULT 0,
                elapsed_seconds INTEGER NOT NULL DEFAULT 0,
                activity_points INTEGER NOT NULL DEFAULT 10,
                meta_json TEXT NOT NULL DEFAULT '{}',
                played_at TEXT NOT NULL,
                FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_gh_user_cat ON game_history(user_id, game_category, played_at);
            """
        )
        # 기존 DB 파일 무중단 컬럼 마이그레이션 (5×5 / 7×7 & 턴제 빙고 지원)
        for stmt in (
            "ALTER TABLE bingo_rooms ADD COLUMN board_size INTEGER NOT NULL DEFAULT 5",
            "ALTER TABLE bingo_rooms ADD COLUMN turn_order_json TEXT NOT NULL DEFAULT '[]'",
            "ALTER TABLE bingo_rooms ADD COLUMN current_turn_idx INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE bingo_draws ADD COLUMN caller_id TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE bingo_draws ADD COLUMN caller_name TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE sudoku_sessions ADD COLUMN failed INTEGER NOT NULL DEFAULT 0",
            "ALTER TABLE sudoku_sessions ADD COLUMN hidden_cells_json TEXT NOT NULL DEFAULT '[]'",
            "ALTER TABLE sudoku_sessions ADD COLUMN special_cells_json TEXT NOT NULL DEFAULT '[]'",
            "ALTER TABLE sudoku_sessions ADD COLUMN item_state_json TEXT NOT NULL DEFAULT '{}'",
            "ALTER TABLE sudoku_rooms ADD COLUMN started_at_ts REAL NOT NULL DEFAULT 0",
            "ALTER TABLE sudoku_rooms ADD COLUMN special_cells_json TEXT NOT NULL DEFAULT '[]'",
        ):
            try:
                conn.execute(stmt)
            except sqlite3.OperationalError:
                pass


def loads(raw: Optional[str], default: Any) -> Any:
    if not raw:
        return default
    try:
        return json.loads(raw)
    except Exception:
        return default


# --- Users / Profiles ---

AVATAR_COLORS = ["#38bdf8", "#a78bfa", "#f472b6", "#34d399", "#fbbf24", "#fb7185", "#60a5fa", "#2dd4bf"]
AVATAR_EMOJIS = ["🎯", "🦊", "🐯", "🐼", "🚀", "⚡", "🎲", "👑", "🍀", "🔥"]


def _sanitize_user(row: Optional[sqlite3.Row]) -> Optional[Dict[str, Any]]:
    if not row:
        return None
    d = dict(row)
    d.pop("password_hash", None)
    d["is_guest"] = bool(d.get("is_guest", 0))
    return d


def create_user(
    username: str,
    password_hash: str,
    nickname: str,
    *,
    avatar_emoji: str = "",
    avatar_color: str = "",
    is_guest: bool = False,
    db_path: Path = DB_PATH,
) -> Dict[str, Any]:
    uid = new_id("usr")
    inv = gen_room_code(8)
    emoji = avatar_emoji or secrets.choice(AVATAR_EMOJIS)
    color = avatar_color or secrets.choice(AVATAR_COLORS)
    with get_conn(db_path) as conn:
        conn.execute(
            """
            INSERT INTO profiles (id, username, password_hash, nickname, avatar_color, avatar_emoji, invite_code, is_guest, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (uid, username.strip().lower(), password_hash, nickname.strip(), color, emoji, inv, 1 if is_guest else 0, now_iso()),
        )
    return get_user(uid, db_path)  # type: ignore[return-value]


def get_user(user_id: str, db_path: Path = DB_PATH) -> Optional[Dict[str, Any]]:
    with get_conn(db_path) as conn:
        row = conn.execute("SELECT * FROM profiles WHERE id = ?", (user_id,)).fetchone()
    return _sanitize_user(row)


def get_user_with_secret(username: str, db_path: Path = DB_PATH) -> Optional[Dict[str, Any]]:
    with get_conn(db_path) as conn:
        row = conn.execute("SELECT * FROM profiles WHERE username = ?", (username.strip().lower(),)).fetchone()
    return dict(row) if row else None


def get_user_by_invite_code(code: str, db_path: Path = DB_PATH) -> Optional[Dict[str, Any]]:
    with get_conn(db_path) as conn:
        row = conn.execute("SELECT * FROM profiles WHERE invite_code = ?", (code.strip().upper(),)).fetchone()
    return _sanitize_user(row)


def update_user_profile(
    user_id: str,
    *,
    nickname: Optional[str] = None,
    avatar_emoji: Optional[str] = None,
    avatar_color: Optional[str] = None,
    db_path: Path = DB_PATH,
) -> Optional[Dict[str, Any]]:
    cur = get_user(user_id, db_path)
    if not cur:
        return None
    with get_conn(db_path) as conn:
        conn.execute(
            "UPDATE profiles SET nickname = ?, avatar_emoji = ?, avatar_color = ? WHERE id = ?",
            (
                nickname.strip() if nickname else cur["nickname"],
                avatar_emoji if avatar_emoji else cur["avatar_emoji"],
                avatar_color if avatar_color else cur["avatar_color"],
                user_id,
            ),
        )
    return get_user(user_id, db_path)


def record_game_history(
    *,
    user_id: str,
    game_category: str,
    sub_mode: str = "",
    room_code: str = "",
    won: bool = False,
    is_first_place: bool = False,
    is_picked: bool = False,
    completed: bool = True,
    score: int = 0,
    elapsed_seconds: int = 0,
    activity_points: int = 10,
    meta: Optional[Dict[str, Any]] = None,
    db_path: Path = DB_PATH,
) -> str:
    gid = new_id("gh")
    with get_conn(db_path) as conn:
        conn.execute(
            """
            INSERT INTO game_history (
                id, user_id, game_category, sub_mode, room_code, won, is_first_place,
                is_picked, completed, score, elapsed_seconds, activity_points, meta_json, played_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                gid,
                user_id,
                game_category,
                sub_mode,
                room_code,
                1 if won else 0,
                1 if is_first_place else 0,
                1 if is_picked else 0,
                1 if completed else 0,
                int(score),
                int(elapsed_seconds),
                int(activity_points),
                json.dumps(meta or {}, ensure_ascii=False),
                now_iso(),
            ),
        )
    return gid
