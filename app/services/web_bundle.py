"""단일 HTTP 요청으로 전체 프론트엔드(HTML+CSS+JS+핵심 이미지)를 GZip 전송하는 인메모리 번들러.

해외 터널(localhost.run) 등 RTT가 높은 외부 망에서도 15~20회의 순차 워터폴 대신
단 1회 GET / 응답(~105KB GZip)으로 즉시 렌더링·플레이할 수 있도록 구성한다.
"""
from __future__ import annotations

import base64
import gzip
import hashlib
import posixpath
import re
import threading
from pathlib import Path
from typing import Dict, List, Optional, Tuple

from app.config import WEB_DIR

# 의존성 순서대로 번들링할 ES 모듈 목록
_MODULE_ORDER: List[str] = [
    "js/api.js",
    "js/sound.js",
    "js/boardZoom.js",
    "js/localEngine.js",
    "js/views/sudokuView.js",
    "js/views/omokView.js",
    "js/views/bingoView.js",
    "js/views/luckyView.js",
    "js/views/friendsView.js",
    "js/views/rankingView.js",
    "js/app.js",
]

_IMPORT_RE = re.compile(
    r'^\s*import\s*\{([^}]+)\}\s*from\s*["\']([^"\']+)["\']\s*;?\s*$',
    re.MULTILINE,
)
_EXPORT_DECL_RE = re.compile(
    r"^(\s*)export\s+(async\s+function|function|const|let|var)\s+([A-Za-z_$][A-Za-z0-9_$]*)",
    re.MULTILINE,
)
_GOOGLE_FONT_LINK_RE = re.compile(
    r'^\s*<link[^>]+fonts\.(?:googleapis|gstatic)\.com[^>]*>\s*\r?\n?',
    re.MULTILINE | re.IGNORECASE,
)
_STYLESHEET_LINK_RE = re.compile(
    r'<link\s+rel=["\']stylesheet["\']\s+href=["\']/static/styles\.css(?:\?[^"\']*)?["\']\s*/?>',
    re.IGNORECASE,
)
_APP_SCRIPT_RE = re.compile(
    r'<script\s+type=["\']module["\']\s+src=["\']/static/js/app\.js(?:\?[^"\']*)?["\']\s*></script>',
    re.IGNORECASE,
)
_BG_MEADOW_RE = re.compile(r"/static/img/bg-meadow\.jpg(?:\?[^)'\"\s]*)?")
_ICON_192_RE = re.compile(r"/static/icons/icon-192\.png(?:\?[^)'\"\s]*)?")
_CLOSING_SCRIPT_RE = re.compile(r"</script", re.IGNORECASE)

_LOCK = threading.Lock()
_CACHE_SIG: Optional[Tuple[Tuple[str, int, int], ...]] = None
_CACHE_PAYLOAD: Optional[Tuple[bytes, bytes, str]] = None  # (raw_utf8, gzip_bytes, etag)


def _resolve_module_key(current_key: str, spec: str) -> str:
    clean_spec = spec.split("?", 1)[0].split("#", 1)[0]
    base_dir = posixpath.dirname(current_key)
    resolved = posixpath.normpath(posixpath.join(base_dir, clean_spec))
    return resolved


def _transform_module(mod_key: str, code: str) -> str:
    exports: List[str] = []

    def _replace_import(m: re.Match[str]) -> str:
        bindings = m.group(1).strip()
        target_key = _resolve_module_key(mod_key, m.group(2))
        # ES import alias `a as b` -> JS destructuring `a: b`
        js_bindings = re.sub(r"\s+as\s+", ": ", bindings)
        return f'const {{ {js_bindings} }} = __SG["{target_key}"];'

    def _replace_export(m: re.Match[str]) -> str:
        indent, kw, name = m.group(1), m.group(2), m.group(3)
        if name not in exports:
            exports.append(name)
        return f"{indent}{kw} {name}"

    out = _IMPORT_RE.sub(_replace_import, code)
    out = _EXPORT_DECL_RE.sub(_replace_export, out)
    out = _CLOSING_SCRIPT_RE.sub("<\\/script", out)

    export_line = ""
    if exports:
        export_line = f'\n__SG["{mod_key}"] = {{ {", ".join(exports)} }};'
    return f'/* === {mod_key} === */\n(function(){{\n{out}{export_line}\n}})();'


def _data_uri(path: Path, mime: str) -> str:
    b64 = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:{mime};base64,{b64}"


def _watched_files() -> List[Path]:
    files = [
        WEB_DIR / "index.html",
        WEB_DIR / "styles.css",
        WEB_DIR / "icons" / "icon-192.png",
        WEB_DIR / "img" / "bg-meadow.jpg",
    ]
    for mod in _MODULE_ORDER:
        files.append(WEB_DIR / mod)
    return files


def _compute_signature(files: List[Path]) -> Tuple[Tuple[str, int, int], ...]:
    sig = []
    for p in files:
        if p.exists():
            st = p.stat()
            sig.append((p.name, st.st_mtime_ns, st.st_size))
        else:
            sig.append((p.name, 0, 0))
    return tuple(sig)


def _build_bundle_html() -> str:
    html = (WEB_DIR / "index.html").read_text(encoding="utf-8")
    css = (WEB_DIR / "styles.css").read_text(encoding="utf-8")

    bg_path = WEB_DIR / "img" / "bg-meadow.jpg"
    if bg_path.exists():
        bg_uri = _data_uri(bg_path, "image/jpeg")
        css = _BG_MEADOW_RE.sub(bg_uri, css)

    icon_path = WEB_DIR / "icons" / "icon-192.png"
    if icon_path.exists():
        icon_uri = _data_uri(icon_path, "image/png")
        html = _ICON_192_RE.sub(icon_uri, html)

    # 외부 Google Fonts 렌더 차단 제거
    html = _GOOGLE_FONT_LINK_RE.sub("", html)

    # CSS 인라인 삽입
    css_safe = css.replace("</style", "<\\/style")
    html = _STYLESHEET_LINK_RE.sub(lambda _: f"<style>{css_safe}</style>", html, count=1)

    # 전체 JS 모듈 단일 스크립트로 번들링
    parts = ["window.__SG_BUNDLED__ = true;", "const __SG = Object.create(null);"]
    for mod_key in _MODULE_ORDER:
        mod_path = WEB_DIR / mod_key
        src = mod_path.read_text(encoding="utf-8")
        parts.append(_transform_module(mod_key, src))
    bundled_js = "\n".join(parts)

    html = _APP_SCRIPT_RE.sub(lambda _: f"<script>\n{bundled_js}\n</script>", html, count=1)
    return html


def get_bundled_index() -> Tuple[bytes, bytes, str]:
    """캐시된 (raw_html_bytes, gzip_html_bytes, etag)를 반환한다."""
    global _CACHE_SIG, _CACHE_PAYLOAD
    files = _watched_files()
    sig = _compute_signature(files)
    with _LOCK:
        if _CACHE_SIG == sig and _CACHE_PAYLOAD is not None:
            return _CACHE_PAYLOAD
        html = _build_bundle_html()
        raw = html.encode("utf-8")
        gz = gzip.compress(raw, compresslevel=6)
        etag = f'W/"{hashlib.sha256(raw).hexdigest()[:16]}"'
        _CACHE_SIG = sig
        _CACHE_PAYLOAD = (raw, gz, etag)
        return _CACHE_PAYLOAD
