"""SUDOKU DAILY – BINGO & LUCKY EXPANSION 원클릭 서버 실행기 (PC + Wi-Fi + LTE/5G 공인 HTTPS 앱 접속)."""
from __future__ import annotations

import os
import socket
import sys
import threading
import time
import urllib.request
import webbrowser
from pathlib import Path

SGAME_DIR = Path(__file__).resolve().parent
if str(SGAME_DIR) not in sys.path:
    sys.path.insert(0, str(SGAME_DIR))

from app.config import DEFAULT_PORT
from app.main import _detect_lan_ips, app
from app.tunnel import tunnel_manager


def find_free_port(host: str, preferred: int) -> int:
    for p in range(preferred, preferred + 20):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as s:
            try:
                s.bind((host, p))
                return p
            except OSError:
                continue
    return preferred


def main() -> None:
    # 기본 0.0.0.0 바인딩 + Cloudflare 공인 HTTPS 터널 자동 실행으로
    # PC, 같은 Wi-Fi, LTE/5G 외부 스마트폰 및 홈 화면 앱 설치(PWA)까지 모두 지원!
    host = os.environ.get("SGAME_HOST", "0.0.0.0")
    is_cloud = bool(
        os.environ.get("PORT")
        or os.environ.get("RENDER")
        or os.environ.get("RAILWAY_ENVIRONMENT")
        or os.environ.get("KOYEB_APP_NAME")
        or os.environ.get("SPACE_ID")
    )
    port = DEFAULT_PORT if is_cloud else find_free_port(host, DEFAULT_PORT)
    os.environ["SGAME_ACTUAL_PORT"] = str(port)
    local_url = f"http://127.0.0.1:{port}"
    lan_ips = _detect_lan_ips()
    enable_tunnel = (
        not is_cloud
        and "--no-tunnel" not in sys.argv
        and os.environ.get("SGAME_DISABLE_TUNNEL", "").strip().lower() not in ("1", "true", "yes")
        and not os.environ.get("SGAME_PUBLIC_URL", "").strip()
    )

    print("==========================================================", flush=True)
    print("  SUDOKU DAILY – FRIENDS BINGO & LUCKY EXPANSION (MOBILE)", flush=True)
    print(f"  PC 접속 주소     : {local_url}", flush=True)
    if lan_ips:
        for ip in lan_ips:
            print(f"  스마트폰(Wi-Fi)  : http://{ip}:{port}", flush=True)
    if enable_tunnel and tunnel_manager.find_binary():
        print("  스마트폰(LTE/5G) : Cloudflare 공인 HTTPS 터널 연결 중...", flush=True)
    print("==========================================================", flush=True)

    def _post_boot() -> None:
        # 서버 기동 확인 후 외부 HTTPS 터널 시작 및 필요 시 브라우저 열기
        ready = False
        for _ in range(40):
            try:
                with urllib.request.urlopen(f"{local_url}/api/mobile/info", timeout=1):
                    ready = True
                    break
            except Exception:
                time.sleep(0.25)
        if not ready:
            return
        if enable_tunnel and tunnel_manager.find_binary():
            tunnel_manager.start(port=port, restart=False, wait_seconds=0.0)
        if "--open" in sys.argv:
            webbrowser.open(local_url)

    threading.Thread(target=_post_boot, daemon=True).start()

    import uvicorn
    uvicorn.run(app, host=host, port=port, log_level="info")


if __name__ == "__main__":
    main()
