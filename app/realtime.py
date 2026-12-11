"""WebSocket 실시간 멀티플레이 룸 브로드캐스트 매니저 (재접속 상태 복구 지원)."""
from __future__ import annotations

import asyncio
from collections import defaultdict
from typing import Any, Dict, Set

from fastapi import WebSocket


class RoomConnectionManager:
    """방 키(예: 'bingo:ROOMCODE', 'lucky:ROOMCODE', 'sudoku:ROOMCODE')별 실시간 브로드캐스트."""

    def __init__(self) -> None:
        self._rooms: Dict[str, Set[WebSocket]] = defaultdict(set)
        self._lock = asyncio.Lock()

    async def connect(self, room_key: str, ws: WebSocket) -> None:
        await ws.accept()
        async with self._lock:
            self._rooms[room_key].add(ws)

    async def disconnect(self, room_key: str, ws: WebSocket) -> None:
        async with self._lock:
            self._rooms[room_key].discard(ws)
            if not self._rooms[room_key]:
                self._rooms.pop(room_key, None)

    async def broadcast(self, room_key: str, event_type: str, payload: Dict[str, Any]) -> None:
        message = {"type": event_type, "payload": payload}
        async with self._lock:
            targets = list(self._rooms.get(room_key, set()))
        dead: list[WebSocket] = []
        for ws in targets:
            try:
                await ws.send_json(message)
            except Exception:
                dead.append(ws)
        if dead:
            async with self._lock:
                for ws in dead:
                    self._rooms[room_key].discard(ws)

    def connection_count(self, room_key: str) -> int:
        return len(self._rooms.get(room_key, set()))

    def active_room_codes(self, kind: str) -> Set[str]:
        """현재 실시간 WebSocket 접속자가 1명 이상 있는 방 코드 집합을 반환한다."""
        prefix = f"{kind}:"
        return {
            key[len(prefix) :]
            for key, conns in self._rooms.items()
            if key.startswith(prefix) and len(conns) > 0
        }


ws_manager = RoomConnectionManager()
