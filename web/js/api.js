/**
 * REST + WebSocket 자동 재접속 클라이언트.
 */
const TOKEN_KEY = "sgame_auth_token";

export function getToken() { return localStorage.getItem(TOKEN_KEY) || ""; }
export function setToken(t) { if (t) localStorage.setItem(TOKEN_KEY, t); else localStorage.removeItem(TOKEN_KEY); }

let _authRefreshListener = null;
export function onAuthRefresh(cb) { _authRefreshListener = cb; }

let _guestEnsurePromise = null;
async function _ensureGuestToken() {
  if (_guestEnsurePromise) return _guestEnsurePromise;
  _guestEnsurePromise = (async () => {
    const r = await fetch("/api/auth/guest", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ nickname: "" }),
    });
    if (!r.ok) return null;
    const data = await r.json();
    if (data?.token) {
      setToken(data.token);
      if (_authRefreshListener && data.user) _authRefreshListener(data.user);
      return data;
    }
    return null;
  })().finally(() => {
    _guestEnsurePromise = null;
  });
  return _guestEnsurePromise;
}

async function req(url, options = {}, _retried = false) {
  const headers = { ...(options.headers || {}) };
  const isAuthEndpoint = url.startsWith("/api/auth/");
  let tok = getToken();
  if (!tok && !isAuthEndpoint && url.startsWith("/api/")) {
    try {
      await _ensureGuestToken();
      tok = getToken();
    } catch (_) {}
  }
  if (tok) headers["Authorization"] = `Bearer ${tok}`;
  if (options.body && typeof options.body === "string" && !headers["Content-Type"]) {
    headers["Content-Type"] = "application/json";
  }
  let res;
  try {
    res = await fetch(url, { ...options, headers });
  } catch (_) {
    throw new Error("실시간 대결방 서버에 연결할 수 없습니다. 최신 접속 주소로 다시 열거나 새로고침해 주세요.");
  }
  if (res.status === 401 && !isAuthEndpoint && !_retried) {
    setToken("");
    const refreshed = await _ensureGuestToken().catch(() => null);
    if (refreshed?.token) {
      return req(url, options, true);
    }
  }
  if (!res.ok) {
    if (res.status === 502 || res.status === 503 || res.status >= 520) {
      throw new Error("실시간 대결방 서버 연결이 일시 중단되었습니다. 최신 접속 주소로 다시 열어 주세요.");
    }
    let msg = `요청 오류 (${res.status})`;
    try {
      const d = await res.json();
      if (d?.detail) msg = typeof d.detail === "string" ? d.detail : JSON.stringify(d.detail);
    } catch (_) {}
    throw new Error(msg);
  }
  return res.json();
}

export const api = {
  register: (p) => req("/api/auth/register", { method: "POST", body: JSON.stringify(p) }),
  login: (p) => req("/api/auth/login", { method: "POST", body: JSON.stringify(p) }),
  guest: (nickname = "") => req("/api/auth/guest", { method: "POST", body: JSON.stringify({ nickname }) }),
  me: () => req("/api/auth/me"),
  updateMe: (p) => req("/api/auth/me", { method: "PATCH", body: JSON.stringify(p) }),

  sudokuStart: (mode, difficulty) => req("/api/sudoku/start", { method: "POST", body: JSON.stringify({ mode, difficulty }) }),
  sudokuGet: (id) => req(`/api/sudoku/${id}`),
  sudokuHistory: () => req("/api/sudoku/history"),
  sudokuTimeRankings: (difficulty = "all") => req(`/api/sudoku/time-rankings?difficulty=${encodeURIComponent(difficulty)}`),
  sudokuMove: (id, p) => req(`/api/sudoku/${id}/move`, { method: "POST", body: JSON.stringify(p) }),
  sudokuHint: (id, row = null, col = null) => req(`/api/sudoku/${id}/hint`, { method: "POST", body: JSON.stringify({ row, col }) }),
  sudokuUseItem: (id, p) => req(`/api/sudoku/${id}/item`, { method: "POST", body: JSON.stringify(p) }),
  sudokuRoomList: () => req("/api/sudoku/rooms"),
  sudokuRoomCreate: (difficulty) => req("/api/sudoku/rooms", { method: "POST", body: JSON.stringify({ difficulty }) }),
  sudokuRoomJoin: (code) => req(`/api/sudoku/rooms/${code}/join`, { method: "POST" }),
  sudokuRoomStart: (code) => req(`/api/sudoku/rooms/${code}/start`, { method: "POST" }),
  sudokuRoomDifficulty: (code, difficulty) => req(`/api/sudoku/rooms/${code}/difficulty`, { method: "PATCH", body: JSON.stringify({ difficulty }) }),
  sudokuRoomLeave: (code) => req(`/api/sudoku/rooms/${code}/leave`, { method: "POST" }),
  sudokuRoomMove: (code, p) => req(`/api/sudoku/rooms/${code}/move`, { method: "POST", body: JSON.stringify(p) }),
  sudokuRoomUseItem: (code, p) => req(`/api/sudoku/rooms/${code}/item`, { method: "POST", body: JSON.stringify(p) }),
  sudokuRoomState: (code) => req(`/api/sudoku/rooms/${code}`),

  omokAiStart: (p) => req("/api/omok/ai/start", { method: "POST", body: JSON.stringify(p) }),
  omokRooms: () => req("/api/omok/rooms"),
  omokCreate: (p) => req("/api/omok/rooms", { method: "POST", body: JSON.stringify(p) }),
  omokJoin: (code) => req(`/api/omok/rooms/${code}/join`, { method: "POST" }),
  omokState: (code) => req(`/api/omok/rooms/${code}`),
  omokMove: (code, row, col) => req(`/api/omok/rooms/${code}/move`, { method: "POST", body: JSON.stringify({ row, col }) }),
  omokUndo: (code) => req(`/api/omok/rooms/${code}/undo`, { method: "POST" }),
  omokResign: (code) => req(`/api/omok/rooms/${code}/resign`, { method: "POST" }),
  omokRestart: (code, rule = null) => req(`/api/omok/rooms/${code}/restart`, { method: "POST", body: JSON.stringify({ rule }) }),
  omokLeave: (code) => req(`/api/omok/rooms/${code}/leave`, { method: "POST" }),

  bingoRooms: () => req("/api/bingo/rooms"),
  bingoCreate: (p) => req("/api/bingo/rooms", { method: "POST", body: JSON.stringify(p) }),
  bingoJoin: (code) => req(`/api/bingo/rooms/${code}/join`, { method: "POST" }),
  bingoReady: (code) => req(`/api/bingo/rooms/${code}/ready`, { method: "POST" }),
  bingoStart: (code) => req(`/api/bingo/rooms/${code}/start`, { method: "POST" }),
  bingoLeave: (code) => req(`/api/bingo/rooms/${code}/leave`, { method: "POST" }),
  bingoSelect: (code, number) => req(`/api/bingo/rooms/${code}/select`, { method: "POST", body: JSON.stringify({ number }) }),
  bingoRestart: (code, mode = null, board_size = null) => req(`/api/bingo/rooms/${code}/restart`, { method: "POST", body: JSON.stringify({ mode, board_size }) }),
  bingoState: (code) => req(`/api/bingo/rooms/${code}`),
  bingoHistory: () => req("/api/bingo/history"),

  luckyRooms: () => req("/api/lucky/rooms"),
  luckyCreate: (p) => req("/api/lucky/rooms", { method: "POST", body: JSON.stringify(p) }),
  luckyJoin: (code) => req(`/api/lucky/rooms/${code}/join`, { method: "POST" }),
  luckyReady: (code) => req(`/api/lucky/rooms/${code}/ready`, { method: "POST" }),
  luckySettings: (code, patch) => req(`/api/lucky/rooms/${code}/settings`, { method: "PATCH", body: JSON.stringify(patch) }),
  luckyStart: (code) => req(`/api/lucky/rooms/${code}/start`, { method: "POST" }),
  luckyReset: (code) => req(`/api/lucky/rooms/${code}/reset`, { method: "POST" }),
  luckyLeave: (code) => req(`/api/lucky/rooms/${code}/leave`, { method: "POST" }),
  luckyPick: (code, card_index, picker_name = "") => req(`/api/lucky/rooms/${code}/pick`, { method: "POST", body: JSON.stringify({ card_index, picker_name }) }),
  luckyRevealAll: (code) => req(`/api/lucky/rooms/${code}/reveal-all`, { method: "POST" }),
  luckyBombPass: (code, checkOnly = false) => req(`/api/lucky/rooms/${code}/bomb/pass?check_only=${checkOnly}`, { method: "POST" }),
  luckyState: (code) => req(`/api/lucky/rooms/${code}`),

  customList: () => req("/api/lucky/custom"),
  customSave: (p) => req("/api/lucky/custom", { method: "POST", body: JSON.stringify(p) }),
  customDelete: (id) => req(`/api/lucky/custom/${id}`, { method: "DELETE" }),

  friendsOverview: () => req("/api/friends"),
  friendRequest: (target) => req("/api/friends/request", { method: "POST", body: JSON.stringify({ target }) }),
  friendRespond: (id, accept) => req(`/api/friends/requests/${id}`, { method: "POST", body: JSON.stringify({ accept }) }),
  friendDelete: (fid) => req(`/api/friends/${fid}`, { method: "DELETE" }),

  rankings: (category, scope, period) => req(`/api/rankings?category=${category}&scope=${scope}&period=${period}`),
  recordLocalResult: (p) => req("/api/local-record", { method: "POST", body: JSON.stringify(p) }),
  mobileInfo: () => req("/api/mobile/info"),
  mobileTunnelStart: (restart = false) => req("/api/mobile/tunnel/start", { method: "POST", body: JSON.stringify({ restart }) }),
  mobileTunnelStop: () => req("/api/mobile/tunnel/stop", { method: "POST" }),
  mobileSetPublicUrl: (public_url) => req("/api/mobile/public-url", { method: "POST", body: JSON.stringify({ public_url }) }),
};

export function connectRoomWS(kind, code, onMessage) {
  const proto = location.protocol === "https:" ? "wss" : "ws";
  const url = `${proto}://${location.host}/ws/${kind}/${code}?token=${encodeURIComponent(getToken())}`;
  let ws = null;
  let closed = false;
  let pingTimer = null;

  function open() {
    if (closed) return;
    ws = new WebSocket(url);
    ws.onopen = () => {
      pingTimer = setInterval(() => {
        if (ws && ws.readyState === WebSocket.OPEN) ws.send("ping");
      }, 20000);
    };
    ws.onmessage = (ev) => {
      if (ev.data === "pong") return;
      try { onMessage(JSON.parse(ev.data)); } catch (_) {}
    };
    ws.onclose = () => {
      if (pingTimer) clearInterval(pingTimer);
      if (!closed) setTimeout(open, 2000);
    };
  }
  open();
  return () => {
    closed = true;
    if (pingTimer) clearInterval(pingTimer);
    if (ws) ws.close();
  };
}

export function esc(v) {
  return String(v ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

let cachedPublicOrigin = "";
export function setPublicOrigin(origin) {
  cachedPublicOrigin = String(origin || "").replace(/\/+$/, "");
}

export function buildInviteLink(kind, code) {
  const isLocal = ["127.0.0.1", "localhost"].includes(location.hostname);
  const base = (isLocal && cachedPublicOrigin) ? cachedPublicOrigin : location.origin;
  return `${base}/?join=${kind}:${code}`;
}

export async function copyTextReliable(text) {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch (_) {}
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(ta);
    return ok;
  } catch (_) {
    return false;
  }
}

export async function shareOrCopyLink(title, url, onFallbackCopy) {
  await copyTextReliable(url);
  if (navigator.share) {
    try {
      await navigator.share({ title, text: `${title} 게임에 초대합니다!`, url });
      return true;
    } catch (_) {}
  }
  if (onFallbackCopy) onFallbackCopy(url);
  return false;
}
