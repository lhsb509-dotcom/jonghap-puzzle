"""애플리케이션 경로 및 보안 설정 (소스 실행 & PyInstaller .exe 실행 모두 지원)."""
from __future__ import annotations

import os
import secrets
import sys
from pathlib import Path

IS_FROZEN = bool(getattr(sys, "frozen", False))
if IS_FROZEN and hasattr(sys, "_MEIPASS"):
    SGAME_ROOT = Path(sys._MEIPASS)
    _default_data = Path(os.environ.get("LOCALAPPDATA") or Path.home()) / "종합퍼즐" / "data"
else:
    SGAME_ROOT = Path(__file__).resolve().parent.parent
    _default_data = SGAME_ROOT / "data"

DATA_DIR = Path(os.environ.get("SGAME_DATA_DIR") or _default_data)
DATA_DIR.mkdir(parents=True, exist_ok=True)
DB_PATH = DATA_DIR / "sgame.db"
WEB_DIR = SGAME_ROOT / "web"

SECRET_FILE = DATA_DIR / ".jwt_secret"
if not SECRET_FILE.exists():
    SECRET_FILE.write_text(secrets.token_hex(32), encoding="utf-8")
APP_SECRET = os.environ.get("SGAME_SECRET") or SECRET_FILE.read_text(encoding="utf-8").strip()
DEFAULT_PORT = int(os.environ.get("PORT") or os.environ.get("SGAME_PORT") or "8010")
