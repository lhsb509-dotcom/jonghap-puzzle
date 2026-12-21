/**
 * SUDOKU DAILY – BINGO & LUCKY EXPANSION 메인 컨트롤러.
 * - 공통 프로필/회원가입/로그인/초대 링크 게스트 자동 입장
 * - 5대 메인 탭 라우팅 (SUDOKU / BINGO / LUCKY / FRIENDS / RANKING)
 */
import { api, copyTextReliable, esc, getToken, onAuthRefresh, setPublicOrigin, setToken, shareOrCopyLink } from "./api.js?v=26";
import { sfx } from "./sound.js?v=26";
import { enterSudokuRoom, renderSudokuView } from "./views/sudokuView.js?v=26";
import { enterOmokRoom, renderOmokView } from "./views/omokView.js?v=26";
import { enterBingoRoom, renderBingoView } from "./views/bingoView.js?v=26";
import { enterLuckyRoom, renderLuckyView } from "./views/luckyView.js?v=26";
import { renderFriendsView } from "./views/friendsView.js?v=26";
import { renderRankingView } from "./views/rankingView.js?v=26";

const state = {
  tab: "sudoku",
  user: null,
  sudoku: { sub: "solo", soloMode: "mission", missionStage: 1, angle3d: "classic", diff: "medium", session: null, selectedCell: null, elapsed: 0, timer: null, room: null, wsClose: null },
  omok: { sub: "ai", aiMode: "mission", missionStage: 1, view3d: true, aiLevel: "medium", rule: "renju", playerStone: 1, room: null, wsClose: null, pending: null, confirmTap: true },
  bingo: { sub: "solo", view3d: true, selectedBoardSize: 5, soloMode: "3line", soloBotCount: 1, soloAiLevel: "medium", room: null, wsClose: null, autoTimer: null, aiTurnTimer: null, lastDrawn: null },
  lucky: { room: null, wsClose: null, bombTimer: null, showCustomBuilder: false },
  ranking: { category: "overall", scope: "all", period: "all" },
};

const appMain = document.getElementById("appMain");
const toastBox = document.getElementById("toastBox");
const authModal = document.getElementById("authModal");
const authModalTitle = document.getElementById("authModalTitle");
const authModalBody = document.getElementById("authModalBody");

function toast(msg, type = "") {
  const el = document.createElement("div");
  el.className = `toast ${type}`;
  el.textContent = msg;
  toastBox.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function updateHeaderProfile() {
  const av = document.getElementById("headerAvatar");
  const nm = document.getElementById("headerNickname");
  if (state.user) {
    av.textContent = state.user.avatar_emoji || "🎯";
    nm.textContent = state.user.nickname;
  } else {
    av.textContent = "👤";
    nm.textContent = "로그인";
  }
}

function renderTab() {
  document.querySelectorAll("#bottomNav .tab-btn").forEach((b) => {
    b.classList.toggle("active", b.dataset.tab === state.tab);
  });
  const ctx = {
    state,
    get user() { return state.user; },
    toast,
    switchTab(t) { state.tab = t; renderTab(); },
  };
  if (state.tab === "sudoku") renderSudokuView(appMain, ctx);
  else if (state.tab === "omok") renderOmokView(appMain, ctx);
  else if (state.tab === "bingo") renderBingoView(appMain, ctx);
  else if (state.tab === "lucky") renderLuckyView(appMain, ctx);
  else if (state.tab === "friends") renderFriendsView(appMain, ctx);
  else if (state.tab === "ranking") renderRankingView(appMain, ctx);
}

let modalHistoryPushed = false;

function showModal() {
  const wasHidden = authModal.classList.contains("hidden");
  authModal.classList.remove("hidden");
  if (wasHidden && !modalHistoryPushed) {
    try {
      history.pushState({ sgameModal: true }, "");
      modalHistoryPushed = true;
    } catch (_) {}
  }
}

function closeModal(fromPopState = false) {
  if (mobileModalPollTimer) {
    clearTimeout(mobileModalPollTimer);
    mobileModalPollTimer = null;
  }
  const wasOpen = !authModal.classList.contains("hidden");
  authModal.classList.add("hidden");
  if (!fromPopState && modalHistoryPushed && wasOpen) {
    modalHistoryPushed = false;
    try { history.back(); } catch (_) {}
  } else if (fromPopState) {
    modalHistoryPushed = false;
  }
}

window.addEventListener("popstate", () => {
  if (!authModal.classList.contains("hidden")) {
    closeModal(true);
  }
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !authModal.classList.contains("hidden")) {
    closeModal();
  }
});

authModal.addEventListener("click", (e) => {
  if (e.target === authModal) closeModal();
});

function openAuthModal() {
  showModal();
  if (state.user) {
    authModalTitle.textContent = "내 프로필 & 계정";
    authModalBody.innerHTML = `
      <div class="list-item">
        <div>
          <span style="font-size:24px;">${esc(state.user.avatar_emoji)}</span>
          <strong>${esc(state.user.nickname)}</strong>
          <div class="small muted">@${esc(state.user.username)} · 초대 코드: <strong>${esc(state.user.invite_code)}</strong></div>
        </div>
      </div>
      <label class="label">닉네임 변경</label>
      <input id="profNick" class="input" value="${esc(state.user.nickname)}" />
      <label class="label">프로필 이모지</label>
      <input id="profEmoji" class="input" value="${esc(state.user.avatar_emoji)}" />
      <div class="row" style="margin-top:12px;">
        <button class="btn btn-primary" style="flex:1;" id="btnSaveProf">프로필 저장</button>
        <button class="btn btn-danger" id="btnLogout">로그아웃</button>
      </div>
    `;
    authModalBody.querySelector("#btnSaveProf").addEventListener("click", async () => {
      try {
        const res = await api.updateMe({
          nickname: authModalBody.querySelector("#profNick").value.trim(),
          avatar_emoji: authModalBody.querySelector("#profEmoji").value.trim(),
        });
        state.user = res.user;
        updateHeaderProfile();
        closeModal();
        toast("프로필을 저장했습니다!", "ok");
      } catch (e) { toast(e.message, "err"); }
    });
    authModalBody.querySelector("#btnLogout").addEventListener("click", () => {
      setToken("");
      state.user = null;
      updateHeaderProfile();
      openAuthModal();
    });
    return;
  }

  authModalTitle.textContent = "로그인 / 빠른 시작";
  authModalBody.innerHTML = `
    <div class="soft-card">
      <div class="small muted" style="margin-bottom:6px;">초대 링크나 빠른 체험용 — 닉네임만으로 즉시 시작</div>
      <div class="row">
        <input id="guestNick" class="input" style="flex:1;" placeholder="닉네임 (예: 민수)" />
        <button class="btn btn-green" id="btnGuestGo">바로 시작</button>
      </div>
    </div>
    <label class="label">아이디</label>
    <input id="authUser" class="input" placeholder="영문/숫자 아이디" />
    <label class="label">비밀번호</label>
    <input id="authPass" type="password" class="input" placeholder="비밀번호" />
    <label class="label">닉네임 (회원가입 시)</label>
    <input id="authNick" class="input" placeholder="표시 이름" />
    <div class="row" style="margin-top:12px;">
      <button class="btn btn-primary" style="flex:1;" id="btnLoginDo">로그인</button>
      <button class="btn btn-cyan" style="flex:1;" id="btnRegDo">회원가입</button>
    </div>
  `;

  authModalBody.querySelector("#btnGuestGo").addEventListener("click", async () => {
    try {
      const res = await api.guest(authModalBody.querySelector("#guestNick").value.trim());
      setToken(res.token);
      state.user = res.user;
      updateHeaderProfile();
      closeModal();
      renderTab();
      toast(`${state.user.nickname}님 환영합니다!`, "ok");
    } catch (e) { toast(e.message, "err"); }
  });
  authModalBody.querySelector("#btnLoginDo").addEventListener("click", async () => {
    try {
      const res = await api.login({
        username: authModalBody.querySelector("#authUser").value.trim(),
        password: authModalBody.querySelector("#authPass").value,
      });
      setToken(res.token);
      state.user = res.user;
      updateHeaderProfile();
      closeModal();
      renderTab();
      toast("로그인 완료!", "ok");
    } catch (e) { toast(e.message, "err"); }
  });
  authModalBody.querySelector("#btnRegDo").addEventListener("click", async () => {
    try {
      const u = authModalBody.querySelector("#authUser").value.trim();
      const res = await api.register({
        username: u,
        password: authModalBody.querySelector("#authPass").value,
        nickname: authModalBody.querySelector("#authNick").value.trim() || u,
      });
      setToken(res.token);
      state.user = res.user;
      updateHeaderProfile();
      closeModal();
      renderTab();
      toast("회원가입 및 로그인 완료!", "ok");
    } catch (e) { toast(e.message, "err"); }
  });
}

let deferredInstallPrompt = null;
let installBannerDismissed = false;
let mobileModalPollTimer = null;

function isStandaloneMode() {
  return window.matchMedia("(display-mode: standalone)").matches || Boolean(window.navigator.standalone);
}

function isMobileDevice() {
  return /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent);
}

function isIOSDevice() {
  return /iPhone|iPad|iPod/i.test(navigator.userAgent);
}

function refreshInstallBanner() {
  const banner = document.getElementById("installBanner");
  const subEl = document.getElementById("installBannerSub");
  const btnEl = document.getElementById("btnBannerInstall");
  if (!banner) return;
  if (installBannerDismissed || isStandaloneMode()) {
    banner.classList.add("hidden");
    return;
  }
  if (deferredInstallPrompt) {
    banner.classList.remove("hidden");
    if (subEl) subEl.textContent = "한 번 터치로 홈 화면에 앱 설치 · 전체화면 실행";
    if (btnEl) btnEl.textContent = "📲 지금 설치";
    return;
  }
  if (isMobileDevice()) {
    banner.classList.remove("hidden");
    if (subEl) {
      subEl.textContent = isIOSDevice()
        ? "Safari 공유(□↑) → '홈 화면에 추가'로 앱처럼 사용!"
        : "메뉴(⋮) → '앱 설치' 또는 QR 안내 보기";
    }
    if (btnEl) btnEl.textContent = "📲 설치 방법";
    return;
  }
  banner.classList.add("hidden");
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  refreshInstallBanner();
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  installBannerDismissed = true;
  refreshInstallBanner();
  toast("🎉 종합퍼즐 앱 설치가 완료되었습니다!", "ok");
});

const bannerInstallBtn = document.getElementById("btnBannerInstall");
if (bannerInstallBtn) {
  bannerInstallBtn.addEventListener("click", async () => {
    if (deferredInstallPrompt) {
      deferredInstallPrompt.prompt();
      const choice = await deferredInstallPrompt.userChoice;
      if (choice.outcome === "accepted") toast("홈 화면 앱 설치를 시작합니다!", "ok");
      deferredInstallPrompt = null;
      refreshInstallBanner();
    } else {
      openMobileInstallModal();
    }
  });
}
const bannerCloseBtn = document.getElementById("btnBannerClose");
if (bannerCloseBtn) {
  bannerCloseBtn.addEventListener("click", () => {
    installBannerDismissed = true;
    refreshInstallBanner();
  });
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    setTimeout(() => {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }, 1200);
  });
}

async function openMobileInstallModal(preferredMode = null) {
  if (mobileModalPollTimer) {
    clearTimeout(mobileModalPollTimer);
    mobileModalPollTimer = null;
  }
  showModal();
  authModalTitle.textContent = "📱 스마트폰 · 앱으로 사용하기";
  authModalBody.innerHTML = `<div class="muted small">모바일 접속 및 외부 HTTPS 터널 상태를 확인하는 중...</div>`;
  try {
    const info = await api.mobileInfo();
    const publicUrl = info.public_url || "";
    if (publicUrl) setPublicOrigin(publicUrl);
    const lanUrl = (info.lan_urls && info.lan_urls[0]) || location.origin;
    const isLocalHost = ["127.0.0.1", "localhost"].includes(location.hostname);
    const currentNonLocal = !isLocalHost ? location.origin : "";
    const bestPublic = publicUrl || (currentNonLocal.startsWith("https://") ? currentNonLocal : "");

    const explicitMode = preferredMode === "public" || preferredMode === "wifi" ? preferredMode : null;
    const mode = explicitMode || (bestPublic ? "public" : "wifi");
    const targetUrl = mode === "public" ? (bestPublic || lanUrl) : lanUrl;
    const isIOS = isIOSDevice();
    const isStandalone = isStandaloneMode();
    const tStatus = info.tunnel_status || "idle";

    const statusBadge = bestPublic
      ? `<span class="badge b-green">🌐 LTE/5G 외부 접속 ON (HTTPS)</span>`
      : tStatus === "starting"
      ? `<span class="badge b-amber">⏳ LTE/5G 공인 HTTPS 연결 중...</span>`
      : `<span class="badge b-cyan">📶 같은 Wi-Fi 전용 모드</span>`;

    authModalBody.innerHTML = `
      <div class="row" style="justify-content:space-between; margin-bottom:10px;">
        ${statusBadge}
        ${isStandalone ? `<span class="badge b-green">✅ 앱 모드 실행 중</span>` : ""}
      </div>

      ${
        !isStandalone && deferredInstallPrompt
          ? `<button class="btn btn-green btn-lg btn-block" id="btnTriggerPwaInstall" style="margin-bottom:10px;">📲 지금 기기에 앱 바로 설치하기</button>`
          : ""
      }

      <div class="qr-mode-tabs">
        <button class="qr-mode-btn ${mode === "public" ? "active" : ""}" id="btnQrModePublic">🌐 LTE/5G 어디서나 (HTTPS)</button>
        <button class="qr-mode-btn ${mode === "wifi" ? "active" : ""}" id="btnQrModeWifi">📶 같은 Wi-Fi 빠른 접속</button>
      </div>

      <div class="soft-card" style="text-align:center;">
        ${
          mode === "public" && !bestPublic
            ? `
          <div style="font-weight:900; margin-bottom:6px;">
            ${tStatus === "starting" ? "⏳ 외부 LTE/5G 접속 주소를 생성하고 있습니다..." : "🌐 LTE/5G 외부 접속이 아직 켜지지 않았습니다"}
          </div>
          <div class="small muted" style="margin-bottom:10px;">
            ${
              tStatus === "starting"
                ? "잠시(3~8초)만 기다리면 HTTPS 주소와 QR 코드가 자동으로 표시됩니다."
                : esc(info.tunnel_error || "아래 버튼을 누르면 Wi-Fi가 꺼진 스마트폰(LTE/5G)과 친구들도 바로 접속하고 앱으로 설치할 수 있는 HTTPS 주소가 열립니다.")
            }
          </div>
          <button class="btn btn-primary" id="btnStartTunnelNow" ${tStatus === "starting" ? "disabled" : ""}>
            ${tStatus === "starting" ? "연결 중..." : "🌐 LTE/5G 외부 접속(HTTPS) 켜기"}
          </button>
          `
            : `
          <div style="font-weight:900; margin-bottom:4px;">
            ${mode === "public" ? "🌐 Wi-Fi 꺼도 접속! 스마트폰 카메라로 QR 스캔" : "📶 같은 Wi-Fi 스마트폰 카메라로 QR 스캔"}
          </div>
          <div class="small muted" style="margin-bottom:8px;">
            ${mode === "public" ? "HTTPS 공인 주소라서 Android/iPhone 홈 화면 앱 설치가 정식 지원됩니다." : "집·사무실 같은 공유기(Wi-Fi) 안에서 가장 빠르게 접속합니다."}
          </div>
          <div class="qr-img-frame">
            <img src="/api/mobile/qr?url=${encodeURIComponent(targetUrl)}" alt="모바일 접속 QR"
                 style="width:184px; height:184px; display:block;"
                 onerror="this.style.display='none'" />
          </div>
          <div class="seed-box stat-blue" style="text-align:center; font-size:12px; font-weight:800;">${esc(targetUrl)}</div>
          <div class="row" style="justify-content:center; margin-top:9px;">
            <button class="btn btn-cyan btn-sm" id="btnCopyMobileUrl">📋 주소 복사</button>
            <button class="btn btn-green btn-sm" id="btnShareMobileUrl">💬 카톡·문자 공유</button>
            ${mode === "public" && isLocalHost && info.tunnel_available ? `<button class="btn btn-sm" id="btnReconnectTunnel">↻ 새 주소</button>` : ""}
          </div>
          `
        }
      </div>

      <div class="soft-card">
        <div style="font-weight:900; margin-bottom:6px;">📲 스마트폰 홈 화면에 진짜 앱으로 설치하기</div>
        <div class="small muted" style="line-height:1.55;">
          ${
            isIOS
              ? "1. 위 주소로 <strong>iPhone Safari</strong>에서 접속합니다.<br/>2. 하단 <strong>공유 버튼(□↑)</strong> → <strong>'홈 화면에 추가'</strong>를 누르면 주소창 없는 전체화면 앱으로 설치됩니다."
              : "<strong>Android (Chrome):</strong> 위 HTTPS 주소 접속 → 상단 <strong>'📲 지금 설치'</strong> 또는 우측 상단 <strong>⋮ → '앱 설치'</strong><br/><strong>iPhone (Safari):</strong> 하단 <strong>공유(□↑) → '홈 화면에 추가'</strong><br/><strong>PC (Chrome/Edge):</strong> 주소창 오른쪽 <strong>앱 설치(⊕)</strong> 아이콘 클릭"
          }
        </div>
      </div>

      <details class="guide-details">
        <summary>☁️ PC를 꺼도 24시간 접속 + 안드로이드 APK 앱 만들기</summary>
        <div class="small muted" style="line-height:1.55;">
          • <strong>24시간 무료 클라우드 서버</strong>: <code>sgame/render.yaml</code>을 Render.com에 연결하면 PC를 꺼도 고정 HTTPS 주소로 언제든 접속·앱 설치가 가능합니다.<br/>
          • <strong>Android 설치파일(.apk)</strong>: <code>sgame/mobile_native/capacitor.config.json</code>에 서버 주소를 입력하고 GitHub Actions(<code>build-android-apk.yml</code>)를 실행하면 <code>app-debug.apk</code>가 자동 빌드됩니다.
        </div>
      </details>

      <div class="modal-footer-close">
        <button class="btn btn-primary btn-block" id="btnCloseMobileModalBottom">← 게임 화면으로 돌아가기</button>
      </div>
    `;

    const installBtn = authModalBody.querySelector("#btnTriggerPwaInstall");
    if (installBtn && deferredInstallPrompt) {
      installBtn.addEventListener("click", async () => {
        deferredInstallPrompt.prompt();
        const choice = await deferredInstallPrompt.userChoice;
        if (choice.outcome === "accepted") toast("홈 화면 앱 설치를 시작합니다!", "ok");
        deferredInstallPrompt = null;
        refreshInstallBanner();
      });
    }
    authModalBody.querySelector("#btnQrModePublic")?.addEventListener("click", () => openMobileInstallModal("public"));
    authModalBody.querySelector("#btnQrModeWifi")?.addEventListener("click", () => openMobileInstallModal("wifi"));
    authModalBody.querySelector("#btnCopyMobileUrl")?.addEventListener("click", async () => {
      await copyTextReliable(targetUrl);
      toast("스마트폰 접속 주소가 복사되었습니다!", "ok");
    });
    authModalBody.querySelector("#btnShareMobileUrl")?.addEventListener("click", async () => {
      await shareOrCopyLink("종합퍼즐 게임 앱", targetUrl, () =>
        toast("접속 링크를 복사했습니다! 카톡/문자에 붙여넣어 보세요.", "ok")
      );
    });
    authModalBody.querySelector("#btnStartTunnelNow")?.addEventListener("click", async (e) => {
      e.currentTarget.disabled = true;
      e.currentTarget.textContent = "연결 중 (최대 10초)...";
      try {
        const res = await api.mobileTunnelStart(false);
        if (res.public_url) {
          setPublicOrigin(res.public_url);
          toast("🌐 LTE/5G 외부 HTTPS 접속이 열렸습니다!", "ok");
        } else if (res.error) {
          toast(res.error, "err");
        }
        openMobileInstallModal("public");
      } catch (err) {
        toast(err.message, "err");
        openMobileInstallModal("public");
      }
    });
    authModalBody.querySelector("#btnCloseMobileModalBottom")?.addEventListener("click", () => closeModal());
    authModalBody.querySelector("#btnReconnectTunnel")?.addEventListener("click", async (e) => {
      if (!window.confirm("새 주소를 발급하면 기존 주소로 접속 중인 기기는 연결이 끊어집니다. 새로 발급할까요?")) return;
      e.currentTarget.disabled = true;
      e.currentTarget.textContent = "재연결 중...";
      try {
        const res = await api.mobileTunnelStart(true);
        if (res.public_url) setPublicOrigin(res.public_url);
        toast("외부 HTTPS 주소를 새로 발급했습니다!", "ok");
      } catch (err) {
        toast(err.message, "err");
      }
      openMobileInstallModal("public");
    });

    if (mode === "public" && !bestPublic && tStatus === "starting" && !authModal.classList.contains("hidden")) {
      mobileModalPollTimer = setTimeout(() => {
        if (!authModal.classList.contains("hidden")) openMobileInstallModal("public");
      }, 2200);
    }
  } catch (e) {
    const msg = /failed to fetch|networkerror/i.test(String(e?.message || ""))
      ? "서버에 연결할 수 없습니다. PC에서 '종합퍼즐.exe' 또는 서버가 실행 중인지 확인한 뒤 새로고침해 주세요."
      : e.message;
    authModalBody.innerHTML = `
      <div class="soft-card" style="text-align:center;">
        <div style="font-size:24px; margin-bottom:6px;">⚠️</div>
        <div style="font-weight:800; margin-bottom:6px;">서버 연결 오류</div>
        <div class="small muted">${esc(msg)}</div>
      </div>
      <div class="modal-footer-close">
        <button class="btn btn-primary btn-block" id="btnCloseErrModal">← 닫기</button>
      </div>`;
    authModalBody.querySelector("#btnCloseErrModal")?.addEventListener("click", () => closeModal());
  }
}

function applyTheme(theme, silent = false) {
  const next = theme === "dark" ? "dark" : "casual";
  document.documentElement.setAttribute("data-theme", next);
  try { localStorage.setItem("sgame_theme", next); } catch (_) {}
  const meta = document.getElementById("metaThemeColor");
  if (meta) meta.setAttribute("content", next === "dark" ? "#0b1020" : "#5cb8f6");
  const btn = document.getElementById("btnThemeToggle");
  if (btn) {
    btn.textContent = next === "dark" ? "☀️" : "🌙";
    btn.title = next === "dark" ? "화사한 캐주얼 테마로 전환" : "다크 모드로 전환";
  }
  if (!silent) {
    sfx.playClick();
    toast(next === "dark" ? "🌙 다크 모드로 전환했습니다." : "☀️ 화사한 캐주얼 테마로 전환했습니다.");
    if (state.tab === "lucky") renderTab();
  }
}

const initThemeBtn = document.getElementById("btnThemeToggle");
if (initThemeBtn) {
  applyTheme(document.documentElement.getAttribute("data-theme") || "casual", true);
  initThemeBtn.addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme") || "casual";
    applyTheme(cur === "dark" ? "casual" : "dark");
  });
}

document.getElementById("btnCopySiteUrl").addEventListener("click", async () => {
  try {
    const info = await api.mobileInfo();
    const isLocal = ["127.0.0.1", "localhost"].includes(location.hostname);
    const url = (isLocal && info.primary_url) ? info.primary_url : location.origin;
    await copyTextReliable(url);
    toast(`사이트 주소 복사 완료! (${url})`, "ok");
  } catch (_) {
    await copyTextReliable(location.origin);
    toast(`사이트 주소 복사 완료!`, "ok");
  }
});
document.getElementById("btnMobileInstall").addEventListener("click", () => openMobileInstallModal());
document.getElementById("btnProfile").addEventListener("click", openAuthModal);
document.getElementById("closeAuthModal").addEventListener("click", () => closeModal());
document.getElementById("btnSoundToggle").addEventListener("click", (e) => {
  sfx.enabled = !sfx.enabled;
  e.currentTarget.textContent = sfx.enabled ? "🔊" : "🔇";
  if (sfx.enabled) sfx.playCheck();
  toast(sfx.enabled ? "🔊 효과음 켜짐" : "🔇 효과음 꺼짐");
});
document.querySelectorAll("#bottomNav .tab-btn").forEach((b) => {
  b.addEventListener("click", async () => {
    sfx.playClick();
    const targetTab = b.dataset.tab;
    if (targetTab === state.tab) {
      // 이미 활성화된 탭을 다시 누르면 해당 게임의 처음 화면으로 복귀
      if (targetTab === "sudoku") {
        if (state.sudoku.room) {
          await api.sudokuRoomLeave(state.sudoku.room.room_code).catch(() => {});
          if (state.sudoku.wsClose) state.sudoku.wsClose();
          if (state.sudoku.duelClockTimer) clearInterval(state.sudoku.duelClockTimer);
          state.sudoku.wsClose = null;
          state.sudoku.duelClockTimer = null;
          state.sudoku.room = null;
        }
        if (state.sudoku.session) {
          if (state.sudoku.timer) clearInterval(state.sudoku.timer);
          if (state.sudoku.hideTimer) clearInterval(state.sudoku.hideTimer);
          state.sudoku.timer = null;
          state.sudoku.hideTimer = null;
          state.sudoku.session = null;
          state.sudoku.selectedCell = null;
          state.sudoku.highlightNum = 0;
        }
      } else if (targetTab === "omok") {
        if (state.omok.room) {
          if (!state.omok.room.is_local) {
            await api.omokLeave(state.omok.room.room_code).catch(() => {});
          }
          if (state.omok.wsClose) state.omok.wsClose();
          state.omok.wsClose = null;
          state.omok.room = null;
          state.omok.pending = null;
        }
      } else if (targetTab === "lucky") {
        if (state.lucky.room) {
          await api.luckyLeave(state.lucky.room.room_code).catch(() => {});
          if (state.lucky.wsClose) state.lucky.wsClose();
          if (state.lucky.bombTimer) clearInterval(state.lucky.bombTimer);
          state.lucky.wsClose = null;
          state.lucky.bombTimer = null;
          state.lucky.room = null;
        }
        state.lucky.showCustomBuilder = false;
      } else if (targetTab === "bingo") {
        if (state.bingo.room) {
          await api.bingoLeave(state.bingo.room.room_code).catch(() => {});
          if (state.bingo.wsClose) state.bingo.wsClose();
          state.bingo.wsClose = null;
          state.bingo.room = null;
        }
        state.bingo.sub = "lobby";
      }
    }
    state.tab = targetTab;
    renderTab();
  });
});

async function handleInviteLinkIfAny() {
  const params = new URLSearchParams(location.search);
  const tabParam = params.get("tab");
  const modeParam = params.get("mode");
  if (tabParam && ["sudoku", "omok", "bingo", "lucky", "friends", "ranking"].includes(tabParam)) {
    state.tab = tabParam;
    if (tabParam === "sudoku" && modeParam === "daily") state.sudoku.sub = "daily";
    renderTab();
    history.replaceState({}, "", "/");
  }

  const addFriendCode = params.get("addfriend");
  if (addFriendCode) {
    try {
      const res = await api.friendRequest(addFriendCode);
      state.tab = "friends";
      renderTab();
      toast(res.status === "accepted" ? `${res.nickname}님과 친구가 되었습니다!` : `${res.nickname}님에게 친구 요청을 보냈습니다!`, "ok");
    } catch (e) {
      toast(`친구 추가 안내: ${e.message}`, "err");
    }
    history.replaceState({}, "", "/");
    return;
  }

  const join = params.get("join");
  if (!join || !join.includes(":")) return;
  const [kind, code] = join.split(":");
  const ctx = { state, get user() { return state.user; }, toast, switchTab(t) { state.tab = t; renderTab(); } };
  try {
    if (kind === "bingo") {
      const rm = await api.bingoJoin(code);
      state.tab = "bingo";
      enterBingoRoom(rm, appMain, ctx);
    } else if (kind === "lucky") {
      const rm = await api.luckyJoin(code);
      state.tab = "lucky";
      enterLuckyRoom(rm, appMain, ctx);
    } else if (kind === "sudoku") {
      const rm = await api.sudokuRoomJoin(code);
      state.tab = "sudoku";
      enterSudokuRoom(rm, appMain, ctx);
    } else if (kind === "omok") {
      const rm = await api.omokJoin(code);
      state.tab = "omok";
      enterOmokRoom(rm, appMain, ctx);
    }
    history.replaceState({}, "", "/");
    toast(`초대 링크로 방 #${code}에 입장했습니다!`, "ok");
  } catch (e) {
    toast(`방 입장 실패: ${e.message}`, "err");
  }
}

async function syncPublicOrigin(retries = 6) {
  try {
    const info = await api.mobileInfo();
    if (info && info.public_url) {
      setPublicOrigin(info.public_url);
      return;
    }
    if (info && info.primary_url) setPublicOrigin(info.primary_url);
    if (info && info.tunnel_status === "starting" && retries > 0) {
      setTimeout(() => syncPublicOrigin(retries - 1), 2500);
    }
  } catch (_) {}
}

onAuthRefresh((user) => {
  state.user = user;
  updateHeaderProfile();
});

(async function boot() {
  // 첫 화면을 기다림 없이 즉시 렌더링하고, 인증·공인주소 동기화는 백그라운드에서 병렬 처리
  refreshInstallBanner();
  renderTab();
  if (location.protocol === "https:") {
    setPublicOrigin(location.origin);
  } else {
    syncPublicOrigin(6);
  }

  if (getToken()) {
    try {
      const res = await api.me();
      state.user = res.user;
    } catch (_) {
      setToken("");
    }
  }
  if (!state.user) {
    try {
      const res = await api.guest("");
      setToken(res.token);
      state.user = res.user;
    } catch (_) {}
  }
  updateHeaderProfile();
  if (state.sudoku.room || state.omok.room) {
    renderTab();
  }
  await handleInviteLinkIfAny();
})();
