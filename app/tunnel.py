"""공인 HTTPS 터널 자동 관리 모듈 (Cloudflare 1차 + localhost.run 폴백 + /health 자동 복구 워치독)."""
from __future__ import annotations

import atexit
import os
import re
import shutil
import subprocess
import threading
import time
import urllib.request
from typing import Any, Dict, Optional

from app.config import SGAME_ROOT

_TRYCF_RE = re.compile(r"https://[a-zA-Z0-9.-]+\.trycloudflare\.com")
_LHR_RE = re.compile(r"https://[a-zA-Z0-9.-]+\.lhr\.life")


class TunnelManager:
    """로컬 FastAPI 서버를 공인 HTTPS 주소로 연결하고 끊김(no tunnel/502/1033)을 자동 복구하는 매니저."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._proc: Optional[subprocess.Popen[str]] = None
        self._reader_thread: Optional[threading.Thread] = None
        self._watchdog_thread: Optional[threading.Thread] = None
        self.status: str = "idle"  # idle | starting | connected | error | unavailable
        self.public_url: str = ""
        self.provider: str = ""  # cloudflare | localhost.run
        self.error: str = ""
        self.port: int = 8010
        self._manual_stop: bool = False
        self._connected_at: float = 0.0
        atexit.register(self.stop)

    def find_cloudflared(self) -> Optional[str]:
        local_exe = SGAME_ROOT / "tools" / ("cloudflared.exe" if os.name == "nt" else "cloudflared")
        if local_exe.exists():
            return str(local_exe)
        return shutil.which("cloudflared")

    def find_ssh(self) -> Optional[str]:
        return shutil.which("ssh")

    def find_binary(self) -> Optional[str]:
        return self.find_cloudflared() or self.find_ssh()

    def is_running(self) -> bool:
        return self._proc is not None and self._proc.poll() is None

    def get_state(self) -> Dict[str, Any]:
        with self._lock:
            if self._proc is not None and self._proc.poll() is not None and self.status in ("starting", "connected"):
                self.status = "error"
                if not self.error:
                    self.error = "외부 터널 연결이 종료되었습니다. 자동 재연결 중입니다."
            return self._state_unlocked()

    def _state_unlocked(self) -> Dict[str, Any]:
        return {
            "status": self.status,
            "public_url": self.public_url,
            "provider": self.provider,
            "error": self.error,
            "binary_available": self.find_binary() is not None,
        }

    def _probe_public_health(self, url: str) -> bool:
        if not url:
            return False
        try:
            req = urllib.request.Request(f"{url}/health", headers={"User-Agent": "sgame-watchdog/1.0"})
            with urllib.request.urlopen(req, timeout=6) as r:
                body = r.read()
                return r.status == 200 and b"sudoku-daily" in body
        except Exception:
            return False

    def _ensure_watchdog_locked(self) -> None:
        if self._watchdog_thread is not None and self._watchdog_thread.is_alive():
            return
        self._watchdog_thread = threading.Thread(
            target=self._watchdog_loop,
            daemon=True,
            name="sgame-tunnel-watchdog",
        )
        self._watchdog_thread.start()

    def _watchdog_loop(self) -> None:
        fail_streak = 0
        while True:
            time.sleep(25)
            with self._lock:
                if self._manual_stop or self.status == "idle":
                    fail_streak = 0
                    continue
                cur_status = self.status
                cur_url = self.public_url
                cur_port = self.port
                cur_age = time.monotonic() - self._connected_at
                proc_dead = self._proc is None or self._proc.poll() is not None

            if cur_status == "starting":
                fail_streak = 0
                continue

            if proc_dead or cur_status == "error":
                fail_streak = 0
                print("  [자동 복구] 외부 터널 연결 끊김 감지 → 새 HTTPS 터널로 재연결합니다...", flush=True)
                self.start(port=cur_port, restart=True, wait_seconds=0.0)
                continue

            # 연결된 지 15초 이상 지난 뒤 실제 /health 응답으로 no tunnel / 502 / 1033 감지
            if cur_status == "connected" and cur_url and cur_age > 15:
                if self._probe_public_health(cur_url):
                    fail_streak = 0
                else:
                    fail_streak += 1
                    if fail_streak >= 2:
                        fail_streak = 0
                        print(f"  [자동 복구] 외부 터널({cur_url}) 만료/응답 없음 감지 → 새 주소로 자동 재연결합니다...", flush=True)
                        self.start(port=cur_port, restart=True, wait_seconds=0.0)

    def _spawn_process(self, provider: str, port: int) -> Optional[subprocess.Popen[str]]:
        creation_flags = getattr(subprocess, "CREATE_NO_WINDOW", 0) if os.name == "nt" else 0
        if provider == "cloudflare":
            binary = self.find_cloudflared()
            if not binary:
                return None
            cmd = [
                binary,
                "tunnel",
                "--url",
                f"http://127.0.0.1:{port}",
                "--no-autoupdate",
                "--protocol",
                "http2",
            ]
        elif provider == "localhost.run":
            ssh_bin = self.find_ssh()
            if not ssh_bin:
                return None
            null_host = "NUL" if os.name == "nt" else "/dev/null"
            cmd = [
                ssh_bin,
                "-T",
                "-o",
                "BatchMode=yes",
                "-o",
                "StrictHostKeyChecking=no",
                "-o",
                f"UserKnownHostsFile={null_host}",
                "-o",
                "ServerAliveInterval=20",
                "-o",
                "ServerAliveCountMax=3",
                "-o",
                "ExitOnForwardFailure=yes",
                "-o",
                "ConnectTimeout=10",
                "-R",
                f"80:127.0.0.1:{port}",
                "nokey@localhost.run",
            ]
        else:
            return None

        return subprocess.Popen(
            cmd,
            stdin=subprocess.DEVNULL,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
            bufsize=1,
            creationflags=creation_flags,
        )

    def start(self, port: int, restart: bool = False, wait_seconds: float = 0.0) -> Dict[str, Any]:
        with self._lock:
            if self.is_running() and not restart and self.port == port and self.status in ("starting", "connected"):
                state = self._state_unlocked()
            else:
                self._manual_stop = False
                self._stop_locked()
                if not self.find_binary():
                    self.status = "unavailable"
                    self.error = "외부 터널 실행 파일(cloudflared 또는 ssh)을 찾을 수 없습니다."
                    return self._state_unlocked()

                self.port = port
                self.status = "starting"
                self.public_url = ""
                self.provider = ""
                self.error = ""
                self._connected_at = 0.0

                first_provider = "cloudflare" if self.find_cloudflared() else "localhost.run"
                if not self._launch_provider_locked(first_provider, allow_fallback=True):
                    return self._state_unlocked()
                self._ensure_watchdog_locked()
                state = self._state_unlocked()

        if wait_seconds > 0:
            deadline = time.monotonic() + wait_seconds
            while time.monotonic() < deadline:
                cur = self.get_state()
                if cur["status"] in ("connected", "error", "unavailable"):
                    return cur
                time.sleep(0.25)
        return self.get_state() if wait_seconds > 0 else state

    def _launch_provider_locked(self, provider: str, allow_fallback: bool) -> bool:
        try:
            proc = self._spawn_process(provider, self.port)
        except Exception as exc:
            proc = None
            self.error = f"{provider} 터널 실행 실패: {exc}"
        if proc is None:
            if allow_fallback and provider == "cloudflare" and self.find_ssh():
                return self._launch_provider_locked("localhost.run", allow_fallback=False)
            self.status = "error"
            if not self.error:
                self.error = "외부 HTTPS 터널을 시작하지 못했습니다."
            return False

        self._proc = proc
        self.provider = provider
        self.status = "starting"
        self._reader_thread = threading.Thread(
            target=self._read_output,
            args=(proc, provider, allow_fallback),
            daemon=True,
            name=f"sgame-tunnel-{provider}",
        )
        self._reader_thread.start()
        return True

    def _read_output(self, proc: subprocess.Popen[str], provider: str, allow_fallback: bool) -> None:
        last_err_line = ""
        url_re = _TRYCF_RE if provider == "cloudflare" else _LHR_RE
        connected_this = False
        try:
            assert proc.stdout is not None
            for raw_line in proc.stdout:
                line = raw_line.strip()
                if not line:
                    continue
                m = url_re.search(line)
                if m and not connected_this:
                    url = m.group(0).rstrip("/")
                    connected_this = True
                    with self._lock:
                        if self._proc is proc:
                            self.public_url = url
                            self.provider = provider
                            self.status = "connected"
                            self.error = ""
                            self._connected_at = time.monotonic()
                    print("\n==========================================================", flush=True)
                    print(f"  🌐 LTE/5G 외부 스마트폰 접속 & 앱 설치 주소 ({provider})", flush=True)
                    print(f"  {url}", flush=True)
                    print("==========================================================\n", flush=True)
                elif "429" in line or "ERR" in line or "failed" in line.lower() or "denied" in line.lower():
                    last_err_line = line
        except Exception as exc:
            last_err_line = str(exc)
        finally:
            with self._lock:
                if self._proc is proc and not self._manual_stop:
                    if not connected_this and allow_fallback and provider == "cloudflare" and self.find_ssh():
                        self._stop_locked()
                        print("  [안내] Cloudflare 일시 제한 감지 → 대체 HTTPS 터널(localhost.run)로 자동 전환합니다...", flush=True)
                        self._launch_provider_locked("localhost.run", allow_fallback=False)
                    else:
                        self.status = "error"
                        self.public_url = ""
                        self.error = last_err_line or "외부 HTTPS 터널 연결이 종료되었습니다. 자동 복구 중입니다."

    def _stop_locked(self) -> None:
        if self._proc is not None:
            try:
                if self._proc.poll() is None:
                    self._proc.terminate()
                    try:
                        self._proc.wait(timeout=2)
                    except subprocess.TimeoutExpired:
                        self._proc.kill()
            except Exception:
                pass
            self._proc = None

    def stop(self) -> Dict[str, Any]:
        with self._lock:
            self._manual_stop = True
            self._stop_locked()
            self.status = "idle"
            self.public_url = ""
            self.provider = ""
            self.error = ""
        return self._state_unlocked()


tunnel_manager = TunnelManager()
