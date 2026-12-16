"""SUDOKU DAILY – BINGO & LUCKY EXPANSION FastAPI + WebSocket 통합 서버."""
from __future__ import annotations

import os
import secrets
import socket
from contextlib import asynccontextmanager
from typing import Any, AsyncIterator, Dict, List, Optional

from fastapi import Depends, FastAPI, HTTPException, Query, Request, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, HTMLResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app import auth, db
from app.config import WEB_DIR
from app.realtime import ws_manager
from app.services import bingo_engine, friends_service, lucky_engine, omok_engine, ranking_service, sudoku_engine, web_bundle
from app.tunnel import tunnel_manager


@asynccontextmanager
async def _lifespan(_app: FastAPI) -> AsyncIterator[None]:
    db.init_db()
    try:
        web_bundle.get_bundled_index()
    except Exception:
        pass
    yield
    tunnel_manager.stop()


app = FastAPI(title="SUDOKU DAILY – BINGO & LUCKY EXPANSION", version="2.0.0", lifespan=_lifespan)
app.add_middleware(GZipMiddleware, minimum_size=500)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def _static_cache_headers(request: Request, call_next):
    response = await call_next(request)
    path = request.url.path
    if path.startswith("/static/"):
        if "v=" in str(request.url.query):
            response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
        else:
            response.headers["Cache-Control"] = "public, max-age=86400"
    elif path in ("/", "/sw.js"):
        response.headers["Cache-Control"] = "no-cache"
    return response


# --- Pydantic Schemas ---

class RegisterReq(BaseModel):
    username: str = Field(..., min_length=2, max_length=32)
    password: str = Field(..., min_length=3, max_length=64)
    nickname: str = Field(..., min_length=1, max_length=24)
    avatar_emoji: str = Field(default="")


class LoginReq(BaseModel):
    username: str
    password: str


class GuestReq(BaseModel):
    nickname: str = Field(default="")


class ProfileUpdateReq(BaseModel):
    nickname: Optional[str] = None
    avatar_emoji: Optional[str] = None
    avatar_color: Optional[str] = None


class SudokuStartReq(BaseModel):
    mode: str = Field(default="solo")  # solo | daily
    difficulty: str = Field(default="medium")


class SudokuMoveReq(BaseModel):
    row: int
    col: int
    value: int
    elapsed_seconds: int = 0


class SudokuRoomCreateReq(BaseModel):
    difficulty: str = Field(default="medium")


class SudokuHintReq(BaseModel):
    row: Optional[int] = None
    col: Optional[int] = None


class SudokuItemUseReq(BaseModel):
    item_type: str
    row: Optional[int] = None
    col: Optional[int] = None
    elapsed_seconds: int = 0


class OmokAiStartReq(BaseModel):
    ai_level: str = Field(default="medium")  # easy | medium | hard
    rule: str = Field(default="renju")       # renju | free
    player_stone: int = Field(default=1)     # 1=흑(선공) | 2=백(후공)


class OmokRoomCreateReq(BaseModel):
    rule: str = Field(default="renju")


class OmokMoveReq(BaseModel):
    row: int
    col: int


class OmokRestartReq(BaseModel):
    rule: Optional[str] = None


class BingoCreateReq(BaseModel):
    title: str = Field(default="FRIENDS BINGO")
    mode: str = Field(default="3line")
    board_size: int = Field(default=5, description="5 (5x5, 1~25) 또는 7 (7x7, 1~49)")
    max_players: int = Field(default=4, ge=2, le=4)


class BingoSelectReq(BaseModel):
    number: int


class BingoRestartReq(BaseModel):
    mode: Optional[str] = None
    board_size: Optional[int] = None


class LuckyCreateReq(BaseModel):
    game_type: str
    title: str = Field(default="")
    max_players: int = Field(default=20, ge=2, le=20)
    settings: Optional[Dict[str, Any]] = None


class LuckyPickReq(BaseModel):
    card_index: int
    picker_name: str = Field(default="")


class CustomLuckySaveReq(BaseModel):
    id: Optional[str] = None
    title: str = Field(..., min_length=1, max_length=80)
    base_game_type: str = Field(default="custom")
    participants: List[str] = Field(default_factory=list)
    outcomes: List[str] = Field(default_factory=list)
    winner_count: int = Field(default=1, ge=0, le=20)
    dud_count: int = Field(default=1, ge=0, le=20)
    reveal_mode: str = Field(default="one_by_one")
    duration_sec: int = Field(default=15, ge=5, le=120)
    theme: str = Field(default="neon")
    sound_enabled: bool = Field(default=True)


class FriendReqBody(BaseModel):
    target: str


class FriendRespondBody(BaseModel):
    accept: bool


# --- Auth & Profile ---

@app.post("/api/auth/register")
def api_register(req: RegisterReq) -> Dict[str, Any]:
    if db.get_user_with_secret(req.username):
        raise HTTPException(status_code=400, detail="이미 사용 중인 아이디입니다.")
    user = db.create_user(req.username, auth.hash_password(req.password), req.nickname, avatar_emoji=req.avatar_emoji)
    return {"token": auth.create_token(user["id"]), "user": user}


@app.post("/api/auth/login")
def api_login(req: LoginReq) -> Dict[str, Any]:
    rec = db.get_user_with_secret(req.username)
    if not rec or not auth.verify_password(req.password, rec["password_hash"]):
        raise HTTPException(status_code=401, detail="아이디 또는 비밀번호가 올바르지 않습니다.")
    user = db.get_user(rec["id"])
    return {"token": auth.create_token(rec["id"]), "user": user}


@app.post("/api/auth/guest")
def api_guest_login(req: GuestReq) -> Dict[str, Any]:
    """초대 링크로 들어온 오프라인/비회원 친구도 즉시 닉네임만으로 멀티플레이 참여 가능."""
    tag = secrets.token_hex(3).upper()
    nick = req.nickname.strip() or f"플레이어_{tag}"
    uname = f"guest_{tag.lower()}_{secrets.token_hex(2)}"
    user = db.create_user(uname, auth.hash_password(secrets.token_hex(12)), nick, is_guest=True)
    return {"token": auth.create_token(user["id"]), "user": user}


@app.get("/api/auth/me")
def api_me(user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    return {"user": user}


@app.patch("/api/auth/me")
def api_update_me(req: ProfileUpdateReq, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    updated = db.update_user_profile(user["id"], nickname=req.nickname, avatar_emoji=req.avatar_emoji, avatar_color=req.avatar_color)
    return {"user": updated}


# --- 1. SUDOKU ---

@app.get("/api/sudoku/rooms")
def api_sudoku_room_list() -> Dict[str, Any]:
    return {"rooms": sudoku_engine.list_open_sudoku_rooms(active_codes=ws_manager.active_room_codes("sudoku"))}


@app.post("/api/sudoku/rooms")
def api_sudoku_room_create(req: SudokuRoomCreateReq, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    return sudoku_engine.create_sudoku_room(user, difficulty=req.difficulty)


@app.post("/api/sudoku/rooms/{room_code}/join")
async def api_sudoku_room_join(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = sudoku_engine.join_sudoku_room(room_code, user)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    await ws_manager.broadcast(f"sudoku:{st['room_code']}", "room_update", st)
    return st


@app.post("/api/sudoku/rooms/{room_code}/start")
async def api_sudoku_room_start(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = sudoku_engine.start_sudoku_room(room_code, user["id"])
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    await ws_manager.broadcast(f"sudoku:{st['room_code']}", "room_update", st)
    return st


@app.patch("/api/sudoku/rooms/{room_code}/difficulty")
async def api_sudoku_room_difficulty(
    room_code: str,
    req: SudokuRoomCreateReq,
    user: Dict[str, Any] = Depends(auth.get_current_user),
) -> Dict[str, Any]:
    try:
        st = sudoku_engine.update_sudoku_room_difficulty(room_code, user["id"], req.difficulty)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    await ws_manager.broadcast(f"sudoku:{st['room_code']}", "room_update", st)
    return st


@app.post("/api/sudoku/rooms/{room_code}/leave")
async def api_sudoku_room_leave(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    res = sudoku_engine.leave_sudoku_room(room_code, user["id"])
    await ws_manager.broadcast(f"sudoku:{res['room_code']}", "room_update", res)
    return res


@app.post("/api/sudoku/rooms/{room_code}/move")
async def api_sudoku_room_move(room_code: str, req: SudokuMoveReq, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = sudoku_engine.move_sudoku_room(room_code, user["id"], req.row, req.col, req.value, req.elapsed_seconds)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    await ws_manager.broadcast(f"sudoku:{st['room_code']}", "room_update", st)
    return st


@app.post("/api/sudoku/rooms/{room_code}/item")
async def api_sudoku_room_item(room_code: str, req: SudokuItemUseReq, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = sudoku_engine.use_sudoku_room_item(
            room_code, user["id"], req.item_type, row=req.row, col=req.col, elapsed_seconds=req.elapsed_seconds
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    await ws_manager.broadcast(f"sudoku:{st['room_code']}", "room_update", st)
    return st


@app.get("/api/sudoku/rooms/{room_code}")
def api_sudoku_room_state(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        return sudoku_engine.get_sudoku_room_state(room_code, user["id"])
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.get("/api/sudoku/history")
def api_sudoku_history(user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    return sudoku_engine.list_user_sudoku_history(user["id"])


@app.get("/api/sudoku/time-rankings")
def api_sudoku_time_rankings(difficulty: str = Query(default="all")) -> Dict[str, Any]:
    return sudoku_engine.get_sudoku_time_leaderboard(difficulty=difficulty)


@app.post("/api/sudoku/start")
def api_sudoku_start(req: SudokuStartReq, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    return sudoku_engine.start_solo_or_daily(user["id"], mode=req.mode, difficulty=req.difficulty)


@app.get("/api/sudoku/{session_id}")
def api_sudoku_get(session_id: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        return sudoku_engine.get_sudoku_session(session_id, user["id"])
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.post("/api/sudoku/{session_id}/move")
def api_sudoku_move(session_id: str, req: SudokuMoveReq, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        return sudoku_engine.make_sudoku_move(session_id, user["id"], req.row, req.col, req.value, req.elapsed_seconds)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/sudoku/{session_id}/hint")
def api_sudoku_hint(
    session_id: str,
    req: Optional[SudokuHintReq] = None,
    user: Dict[str, Any] = Depends(auth.get_current_user),
) -> Dict[str, Any]:
    try:
        return sudoku_engine.request_sudoku_hint(
            session_id,
            user["id"],
            row=req.row if req else None,
            col=req.col if req else None,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/sudoku/{session_id}/item")
def api_sudoku_item(session_id: str, req: SudokuItemUseReq, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        return sudoku_engine.use_sudoku_item(
            session_id, user["id"], req.item_type, row=req.row, col=req.col, elapsed_seconds=req.elapsed_seconds
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


# --- 1-B. OMOK 15x15 (AI 대전 + 친구 실시간 1:1 대결) ---

@app.post("/api/omok/ai/start")
def api_omok_ai_start(req: OmokAiStartReq, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    return omok_engine.start_ai_omok(user, ai_level=req.ai_level, rule=req.rule, player_stone=req.player_stone)


@app.get("/api/omok/rooms")
def api_omok_room_list() -> Dict[str, Any]:
    return {"rooms": omok_engine.list_open_omok_rooms(active_codes=ws_manager.active_room_codes("omok"))}


@app.post("/api/omok/rooms")
def api_omok_room_create(req: OmokRoomCreateReq, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    return omok_engine.create_omok_room(user, rule=req.rule)


@app.get("/api/omok/rooms/{room_code}")
def api_omok_room_state(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        return omok_engine.get_omok_room_state(room_code, user["id"])
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.post("/api/omok/rooms/{room_code}/join")
async def api_omok_room_join(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = omok_engine.join_omok_room(room_code, user)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    await ws_manager.broadcast(f"omok:{st['room_code']}", "room_update", {"room_code": st["room_code"], "event": "join"})
    return st


@app.post("/api/omok/rooms/{room_code}/move")
async def api_omok_room_move(room_code: str, req: OmokMoveReq, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = omok_engine.place_omok_stone(room_code, user["id"], req.row, req.col)
    except (ValueError, PermissionError) as e:
        raise HTTPException(status_code=403 if isinstance(e, PermissionError) else 400, detail=str(e))
    if st["mode"] == "pvp":
        await ws_manager.broadcast(f"omok:{st['room_code']}", "omok_move", {"room_code": st["room_code"], "event": "move"})
    return st


@app.post("/api/omok/rooms/{room_code}/undo")
def api_omok_room_undo(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        return omok_engine.undo_omok_move(room_code, user["id"])
    except (ValueError, PermissionError) as e:
        raise HTTPException(status_code=403 if isinstance(e, PermissionError) else 400, detail=str(e))


@app.post("/api/omok/rooms/{room_code}/resign")
async def api_omok_room_resign(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = omok_engine.resign_omok(room_code, user["id"])
    except (ValueError, PermissionError) as e:
        raise HTTPException(status_code=403 if isinstance(e, PermissionError) else 400, detail=str(e))
    if st["mode"] == "pvp":
        await ws_manager.broadcast(f"omok:{st['room_code']}", "omok_resign", {"room_code": st["room_code"], "event": "resign"})
    return st


@app.post("/api/omok/rooms/{room_code}/restart")
async def api_omok_room_restart(
    room_code: str,
    req: Optional[OmokRestartReq] = None,
    user: Dict[str, Any] = Depends(auth.get_current_user),
) -> Dict[str, Any]:
    try:
        st = omok_engine.restart_omok(room_code, user["id"], rule=req.rule if req else None)
    except (ValueError, PermissionError) as e:
        raise HTTPException(status_code=403 if isinstance(e, PermissionError) else 400, detail=str(e))
    if st["mode"] == "pvp":
        await ws_manager.broadcast(f"omok:{st['room_code']}", "omok_restart", {"room_code": st["room_code"], "event": "restart"})
    return st


@app.post("/api/omok/rooms/{room_code}/leave")
async def api_omok_room_leave(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    res = omok_engine.leave_omok_room(room_code, user["id"])
    await ws_manager.broadcast(
        f"omok:{room_code.strip().upper()}",
        "room_closed" if res.get("closed") else "room_update",
        {"room_code": room_code.strip().upper(), "closed": bool(res.get("closed"))},
    )
    return res


# --- 2. FRIENDS BINGO (MODULE 1) ---

@app.get("/api/bingo/modes")
def api_bingo_modes() -> Dict[str, Any]:
    return {"modes": bingo_engine.BINGO_MODES}


@app.get("/api/bingo/rooms")
def api_bingo_room_list() -> Dict[str, Any]:
    return {"rooms": bingo_engine.list_open_bingo_rooms(active_codes=ws_manager.active_room_codes("bingo"))}


@app.post("/api/bingo/rooms")
def api_bingo_create(req: BingoCreateReq, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    return bingo_engine.create_bingo_room(
        user,
        title=req.title,
        mode=req.mode,
        board_size=req.board_size,
        max_players=req.max_players,
    )


@app.post("/api/bingo/rooms/{room_code}/join")
async def api_bingo_join(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = bingo_engine.join_bingo_room(room_code, user)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    await ws_manager.broadcast(f"bingo:{st['room_code']}", "room_update", {"room_code": st["room_code"], "event": "join"})
    return st


@app.post("/api/bingo/rooms/{room_code}/ready")
async def api_bingo_ready(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = bingo_engine.toggle_bingo_ready(room_code, user["id"])
    except (ValueError, PermissionError) as e:
        raise HTTPException(status_code=403 if isinstance(e, PermissionError) else 400, detail=str(e))
    await ws_manager.broadcast(f"bingo:{st['room_code']}", "room_update", {"room_code": st["room_code"], "event": "ready"})
    return st


@app.post("/api/bingo/rooms/{room_code}/start")
async def api_bingo_start(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = bingo_engine.start_bingo_game(room_code, user["id"])
    except (ValueError, PermissionError) as e:
        raise HTTPException(status_code=403 if isinstance(e, PermissionError) else 400, detail=str(e))
    await ws_manager.broadcast(f"bingo:{st['room_code']}", "game_started", {"room_code": st["room_code"], "seed_hash": st["seed_hash"]})
    return st


@app.post("/api/bingo/rooms/{room_code}/leave")
async def api_bingo_leave(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    res = bingo_engine.leave_bingo_room(room_code, user["id"])
    await ws_manager.broadcast(f"bingo:{res['room_code']}", "room_update", {"room_code": res["room_code"], "event": "leave", "closed": res["closed"]})
    return res


@app.post("/api/bingo/rooms/{room_code}/select")
async def api_bingo_select(room_code: str, req: BingoSelectReq, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = bingo_engine.select_bingo_number(room_code, user["id"], req.number)
    except (ValueError, PermissionError) as e:
        raise HTTPException(status_code=403 if isinstance(e, PermissionError) else 400, detail=str(e))
    await ws_manager.broadcast(
        f"bingo:{st['room_code']}",
        "number_selected",
        {
            "room_code": st["room_code"],
            "number": st.get("last_drawn_number"),
            "caller": st.get("latest_caller"),
            "next_turn": st.get("current_turn_nickname"),
            "status": st["status"],
        },
    )
    return st


@app.post("/api/bingo/rooms/{room_code}/restart")
async def api_bingo_restart(room_code: str, req: BingoRestartReq, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = bingo_engine.restart_bingo_room(room_code, user["id"], mode=req.mode, board_size=req.board_size)
    except (ValueError, PermissionError) as e:
        raise HTTPException(status_code=403 if isinstance(e, PermissionError) else 400, detail=str(e))
    await ws_manager.broadcast(f"bingo:{st['room_code']}", "game_started", {"room_code": st["room_code"], "round_no": st["round_no"]})
    return st


@app.get("/api/bingo/rooms/{room_code}")
def api_bingo_state(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        return bingo_engine.get_bingo_room_state(room_code, user["id"])
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.get("/api/bingo/history")
def api_bingo_history(user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    return {"history": bingo_engine.list_user_bingo_history(user["id"])}


# --- 3. FRIENDS LUCKY & CUSTOM (MODULE 2 & 3) ---

@app.get("/api/lucky/rooms")
def api_lucky_room_list() -> Dict[str, Any]:
    return {"rooms": lucky_engine.list_open_lucky_rooms(active_codes=ws_manager.active_room_codes("lucky"))}


@app.post("/api/lucky/rooms")
def api_lucky_create(req: LuckyCreateReq, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        return lucky_engine.create_lucky_room(
            user,
            game_type=req.game_type,
            title=req.title,
            max_players=req.max_players,
            settings=req.settings,
        )
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/lucky/rooms/{room_code}/join")
async def api_lucky_join(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = lucky_engine.join_lucky_room(room_code, user)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    await ws_manager.broadcast(f"lucky:{st['room_code']}", "room_update", st)
    return st


@app.post("/api/lucky/rooms/{room_code}/ready")
async def api_lucky_ready(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = lucky_engine.toggle_lucky_ready(room_code, user["id"])
    except (ValueError, PermissionError) as e:
        raise HTTPException(status_code=403 if isinstance(e, PermissionError) else 400, detail=str(e))
    await ws_manager.broadcast(f"lucky:{st['room_code']}", "room_update", st)
    return st


@app.patch("/api/lucky/rooms/{room_code}/settings")
async def api_lucky_settings(room_code: str, patch: Dict[str, Any], user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = lucky_engine.update_lucky_settings(room_code, user["id"], patch)
    except (ValueError, PermissionError) as e:
        raise HTTPException(status_code=403 if isinstance(e, PermissionError) else 400, detail=str(e))
    await ws_manager.broadcast(f"lucky:{st['room_code']}", "room_update", st)
    return st


@app.post("/api/lucky/rooms/{room_code}/start")
async def api_lucky_start(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = lucky_engine.start_lucky_game(room_code, user["id"])
    except (ValueError, PermissionError) as e:
        raise HTTPException(status_code=403 if isinstance(e, PermissionError) else 400, detail=str(e))
    await ws_manager.broadcast(f"lucky:{st['room_code']}", "lucky_started", st)
    return st


@app.post("/api/lucky/rooms/{room_code}/reset")
async def api_lucky_reset(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = lucky_engine.reset_lucky_room(room_code, user["id"])
    except (ValueError, PermissionError) as e:
        raise HTTPException(status_code=403 if isinstance(e, PermissionError) else 400, detail=str(e))
    await ws_manager.broadcast(f"lucky:{st['room_code']}", "room_update", st)
    return st


@app.post("/api/lucky/rooms/{room_code}/leave")
async def api_lucky_leave(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    res = lucky_engine.leave_lucky_room(room_code, user["id"])
    await ws_manager.broadcast(f"lucky:{res['room_code']}", "room_update", res)
    return res


@app.post("/api/lucky/rooms/{room_code}/pick")
async def api_lucky_pick(room_code: str, req: LuckyPickReq, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = lucky_engine.pick_lucky_card(room_code, user["id"], req.card_index, req.picker_name)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    await ws_manager.broadcast(f"lucky:{st['room_code']}", "card_picked", st)
    return st


@app.post("/api/lucky/rooms/{room_code}/reveal-all")
async def api_lucky_reveal_all(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = lucky_engine.reveal_all_lucky_cards(room_code, user["id"])
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    await ws_manager.broadcast(f"lucky:{st['room_code']}", "revealed_all", st)
    return st


@app.post("/api/lucky/rooms/{room_code}/bomb/pass")
async def api_lucky_bomb_pass(room_code: str, check_only: bool = Query(default=False), user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        st = lucky_engine.pass_bomb(room_code, user["id"], force_check_only=check_only)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    await ws_manager.broadcast(f"lucky:{st['room_code']}", "bomb_update", st)
    return st


@app.get("/api/lucky/rooms/{room_code}")
def api_lucky_state(room_code: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        return lucky_engine.get_lucky_room_state(room_code, user["id"])
    except ValueError as e:
        raise HTTPException(status_code=404, detail=str(e))


@app.get("/api/lucky/custom")
def api_custom_list(user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    return {"games": lucky_engine.list_custom_lucky_games(user["id"])}


@app.post("/api/lucky/custom")
def api_custom_save(req: CustomLuckySaveReq, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    return lucky_engine.save_custom_lucky_game(user["id"], req.model_dump())


@app.delete("/api/lucky/custom/{game_id}")
def api_custom_delete(game_id: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    ok = lucky_engine.delete_custom_lucky_game(game_id, user["id"])
    if not ok:
        raise HTTPException(status_code=404, detail="저장된 게임을 찾을 수 없습니다.")
    return {"deleted": True}


# --- 4. FRIENDS (MODULE 4) ---

@app.get("/api/friends")
def api_friends_overview(user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    return friends_service.get_friends_overview(user["id"])


@app.post("/api/friends/request")
def api_friend_request(req: FriendReqBody, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        return friends_service.send_friend_request(user["id"], req.target)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/api/friends/requests/{request_id}")
def api_friend_respond(request_id: str, req: FriendRespondBody, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    try:
        return friends_service.respond_friend_request(user["id"], request_id, req.accept)
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))


@app.delete("/api/friends/{friend_id}")
def api_friend_delete(friend_id: str, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    return {"deleted": friends_service.remove_friend(user["id"], friend_id)}


# --- 5. RANKING (MODULE 6) ---

@app.get("/api/rankings")
def api_rankings(
    category: str = Query(default="overall"),
    scope: str = Query(default="all"),
    period: str = Query(default="all"),
    user: Optional[Dict[str, Any]] = Depends(auth.get_optional_user),
) -> Dict[str, Any]:
    return ranking_service.get_rankings(
        category=category,
        scope=scope,
        period=period,
        viewer_user_id=user["id"] if user else None,
    )


# --- WebSocket 실시간 동기화 (재접속 자동 스냅샷 복구) ---

@app.websocket("/ws/{game_kind}/{room_code}")
async def ws_room_endpoint(ws: WebSocket, game_kind: str, room_code: str, token: str = Query(default="")) -> None:
    uid = auth.decode_token(token)
    room_key = f"{game_kind}:{room_code.strip().upper()}"
    await ws_manager.connect(room_key, ws)
    try:
        # 접속/재접속 시 최신 상태 즉시 푸시
        if game_kind == "bingo":
            snap = bingo_engine.get_bingo_room_state(room_code, uid)
            await ws.send_json({"type": "snapshot", "payload": snap})
        elif game_kind == "lucky":
            snap = lucky_engine.get_lucky_room_state(room_code, uid)
            await ws.send_json({"type": "snapshot", "payload": snap})
        elif game_kind == "sudoku":
            snap = sudoku_engine.get_sudoku_room_state(room_code, uid)
            await ws.send_json({"type": "snapshot", "payload": snap})
        elif game_kind == "omok":
            snap = omok_engine.get_omok_room_state(room_code, uid)
            await ws.send_json({"type": "snapshot", "payload": snap})

        while True:
            msg = await ws.receive_text()
            if msg == "ping":
                await ws.send_text("pong")
    except WebSocketDisconnect:
        await ws_manager.disconnect(room_key, ws)
    except Exception:
        await ws_manager.disconnect(room_key, ws)


# --- Mobile PWA & LAN Info ---

def _detect_lan_ips() -> List[str]:
    ips: List[str] = []
    # 외부 연결 시도 없이 라우팅 인터페이스 IP 추출
    try:
        s = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        s.connect(("8.8.8.8", 80))
        ip = s.getsockname()[0]
        s.close()
        if ip and not ip.startswith("127."):
            ips.append(ip)
    except Exception:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip and not ip.startswith(("127.", "169.254.")) and ip not in ips:
                ips.append(ip)
    except Exception:
        pass
    return ips


_RUNTIME_PUBLIC_URL = os.environ.get("SGAME_PUBLIC_URL", "").strip().rstrip("/")


class LocalRecordReq(BaseModel):
    game_category: str = Field(...)  # sudoku | omok | bingo
    sub_mode: str = Field(default="")
    won: bool = Field(default=True)
    completed: bool = Field(default=True)
    score: int = Field(default=0)
    elapsed_seconds: int = Field(default=0)
    activity_points: int = Field(default=20)
    meta: Dict[str, Any] = Field(default_factory=dict)


class PublicUrlReq(BaseModel):
    public_url: str = Field(default="")


@app.post("/api/local-record")
def api_local_record(req: LocalRecordReq, user: Dict[str, Any] = Depends(auth.get_current_user)) -> Dict[str, Any]:
    if req.game_category not in ("sudoku", "omok", "bingo"):
        raise HTTPException(status_code=400, detail="지원하지 않는 기록 카테고리입니다.")
    db.record_game_history(
        user_id=user["id"],
        game_category=req.game_category,
        sub_mode=req.sub_mode[:40],
        won=bool(req.won),
        is_first_place=bool(req.won),
        completed=bool(req.completed),
        score=max(0, min(5000, int(req.score))),
        elapsed_seconds=max(0, int(req.elapsed_seconds)),
        activity_points=max(0, min(50, int(req.activity_points))),
        meta=req.meta if isinstance(req.meta, dict) else {},
    )
    return {"saved": True}


@app.post("/api/mobile/public-url")
def api_set_public_url(req: PublicUrlReq) -> Dict[str, Any]:
    global _RUNTIME_PUBLIC_URL
    _RUNTIME_PUBLIC_URL = req.public_url.strip().rstrip("/")
    return {"public_url": _RUNTIME_PUBLIC_URL}


class TunnelStartReq(BaseModel):
    restart: bool = Field(default=False)


@app.post("/api/mobile/tunnel/start")
def api_start_mobile_tunnel(request: Request, req: TunnelStartReq = TunnelStartReq()) -> Dict[str, Any]:
    port = request.url.port or int(os.environ.get("SGAME_ACTUAL_PORT", "8010"))
    state = tunnel_manager.start(port=port, restart=req.restart, wait_seconds=10.0)
    return state


@app.post("/api/mobile/tunnel/stop")
def api_stop_mobile_tunnel() -> Dict[str, Any]:
    return tunnel_manager.stop()


@app.get("/health")
def api_health() -> Dict[str, Any]:
    return {"status": "ok", "service": "sudoku-daily"}


@app.get("/api/mobile/info")
def api_mobile_info(request: Request) -> Dict[str, Any]:
    port = request.url.port or int(os.environ.get("SGAME_ACTUAL_PORT", "8010"))
    forwarded_proto = request.headers.get("x-forwarded-proto", "").split(",")[0].strip()
    scheme = forwarded_proto or request.url.scheme or "http"
    lan_ips = _detect_lan_ips()
    lan_urls = [f"http://{ip}:{port}" for ip in lan_ips]
    tunnel_state = tunnel_manager.get_state()
    effective_public_url = _RUNTIME_PUBLIC_URL or tunnel_state.get("public_url") or ""
    host_is_local = request.url.hostname in ("127.0.0.1", "localhost")
    if not effective_public_url and not host_is_local and scheme == "https":
        effective_public_url = f"https://{request.url.netloc}"

    if effective_public_url:
        primary_url = effective_public_url
    elif not host_is_local:
        primary_url = f"{scheme}://{request.url.netloc}"
    elif lan_urls:
        primary_url = lan_urls[0]
    else:
        primary_url = str(request.base_url).rstrip("/")

    return {
        "primary_url": primary_url,
        "public_url": effective_public_url,
        "lan_urls": lan_urls,
        "port": port,
        "pwa_ready": True,
        "is_https": primary_url.startswith("https://"),
        "tunnel_status": tunnel_state.get("status", "idle"),
        "tunnel_error": tunnel_state.get("error", ""),
        "tunnel_available": bool(tunnel_state.get("binary_available", False)),
    }


@app.get("/api/mobile/qr")
def api_mobile_qr(url: str = Query(...)) -> Response:
    try:
        import io
        import segno

        qr = segno.make(url, error="m")
        buf = io.BytesIO()
        qr.save(buf, kind="svg", scale=6, border=2, dark="#0b1020", light="#ffffff")
        return Response(content=buf.getvalue(), media_type="image/svg+xml")
    except Exception:
        raise HTTPException(status_code=503, detail="QR 생성 모듈(segno)이 설치되지 않았습니다.")


# --- PWA Web Frontend ---

if WEB_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(WEB_DIR)), name="static")


@app.get("/manifest.json")
def serve_manifest() -> FileResponse:
    return FileResponse(str(WEB_DIR / "manifest.json"), media_type="application/manifest+json")


@app.get("/sw.js")
def serve_sw() -> FileResponse:
    return FileResponse(str(WEB_DIR / "sw.js"), media_type="application/javascript")


@app.get("/", response_class=HTMLResponse)
def serve_index(request: Request) -> Response:
    raw, gz, etag = web_bundle.get_bundled_index()
    if request.headers.get("if-none-match") == etag:
        return Response(status_code=304, headers={"ETag": etag, "Cache-Control": "no-cache"})
    accept_enc = request.headers.get("accept-encoding", "")
    if "gzip" in accept_enc.lower():
        return Response(
            content=gz,
            media_type="text/html; charset=utf-8",
            headers={
                "Content-Encoding": "gzip",
                "Vary": "Accept-Encoding",
                "ETag": etag,
                "Cache-Control": "no-cache",
            },
        )
    return Response(
        content=raw,
        media_type="text/html; charset=utf-8",
        headers={
            "Vary": "Accept-Encoding",
            "ETag": etag,
            "Cache-Control": "no-cache",
        },
    )
