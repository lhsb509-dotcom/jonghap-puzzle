/**
 * 1. SUDOKU 탭: 혼자 하기 / 친구와 대결(최대 5명) / 데일리 챌린지 / 시간 기록.
 *    - 유일해 퍼즐 검증 + 1~3회 실수 경고, 4회 실수부터 기존 숫자 1개 20초 가림 페널티
 *    - 실시간 게임 타이머(MM:SS) 및 난이도별 최단 시간/기록 저장
 */
import { api, buildInviteLink, connectRoomWS, esc, shareOrCopyLink } from "../api.js?v=26";
import { bindBoardZoom, ensureZoomState, renderBoardZoomBar, resetZoomState, wrapBoardZoomViewport } from "../boardZoom.js?v=26";
import { getSudokuStageMeta, localSudoku, SUDOKU_CHARACTERS, SUDOKU_FRAMES, sudokuCharacterStore, sudokuMissionStore } from "../localEngine.js?v=26";
import { launchConfetti, sfx } from "../sound.js?v=26";

const DIFF_LABEL = { easy: "쉬움", medium: "보통", hard: "어려움", expert: "전문가" };
const ITEM_META = [
  { key: "reveal_hidden", ico: "👁️", name: "히든해제" },
  { key: "auto_fill", ico: "⚡", name: "찬스원샷" },
  { key: "shield", ico: "🛡️", name: "방어막" },
  { key: "time_freeze", ico: "❄️", name: "시간동결" },
];
const DIFF_META = [
  { key: "easy", ico: "🟢", name: "쉬움", desc: "빈칸 32개 · 입문" },
  { key: "medium", ico: "🔵", name: "보통", desc: "빈칸 42개 · 기본" },
  { key: "hard", ico: "🟠", name: "어려움", desc: "빈칸 48개 · 도전" },
  { key: "expert", ico: "🔴", name: "전문가", desc: "빈칸 53개 · 고수" },
];
const MODE_LABEL = { solo: "혼자 하기", daily: "데일리", duel: "친구 대결" };

function formatClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
}

function formatKoreanTime(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return m > 0 ? `${m}분 ${r}초` : `${r}초`;
}

function formatPlayedAt(iso) {
  if (!iso) return "";
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace("T", " ");
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mi = String(d.getMinutes()).padStart(2, "0");
    return `${mm}/${dd} ${hh}:${mi}`;
  } catch (_) {
    return "";
  }
}

function startHiddenPenaltyTicker(st, hiddenCells, serverTime, onExpire) {
  if (st.hideTimer) {
    clearInterval(st.hideTimer);
    st.hideTimer = null;
  }
  if (!hiddenCells || !hiddenCells.length) return;

  const skewMs = Date.now() - (serverTime || Date.now() / 1000) * 1000;
  st.hideTimer = setInterval(() => {
    let anyExpired = false;
    for (const h of hiddenCells) {
      const localUntil = Number(h.until) * 1000 + skewMs;
      const rem = Math.max(0, Math.ceil((localUntil - Date.now()) / 1000));
      const el = document.querySelector(`[data-hide-cell="${h.row}-${h.col}"]`);
      if (el) el.textContent = `${rem}s`;
      if (rem <= 0) anyExpired = true;
    }
    if (anyExpired) {
      clearInterval(st.hideTimer);
      st.hideTimer = null;
      onExpire();
    }
  }, 400);
}

function startDuelClock(st, room) {
  if (st.duelClockTimer) {
    clearInterval(st.duelClockTimer);
    st.duelClockTimer = null;
  }
  if (!room || room.status !== "playing") return;
  const baseSec = Math.max(0, Number(room.elapsed_seconds || 0) - Number(room.frozen_bonus_sec || 0));
  const baseLocal = Date.now();
  st.duelStartedAt = baseLocal - baseSec * 1000;
  if ((room.freeze_remaining_sec || 0) > 0) {
    st.duelFreezeUntil = Date.now() + Number(room.freeze_remaining_sec) * 1000;
  }

  st.duelClockTimer = setInterval(() => {
    if (!st.room || st.room.status !== "playing") {
      clearInterval(st.duelClockTimer);
      st.duelClockTimer = null;
      return;
    }
    const frozen = st.duelFreezeUntil && Date.now() < st.duelFreezeUntil;
    if (frozen) {
      st.duelStartedAt += 1000;
    }
    const sec = Math.max(0, Math.floor((Date.now() - st.duelStartedAt) / 1000));
    const el = document.getElementById("duelTimerBadge");
    if (el) el.textContent = `${frozen ? "❄️" : "⏱"} ${formatClock(sec)}`;
  }, 1000);
}

function renderSudokuHeroBanner(compact = false) {
  return `
    <div class="sudoku-hero-banner ${compact ? "compact" : ""}" aria-label="SUDOKU">
      <svg class="sudoku-hero-svg" viewBox="0 0 420 108" xmlns="http://www.w3.org/2000/svg">
        <defs>
          <linearGradient id="gradS" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ffd13b"/><stop offset="55%" stop-color="#ff8c1a"/><stop offset="100%" stop-color="#e8590c"/></linearGradient>
          <linearGradient id="gradU1" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#fff46b"/><stop offset="55%" stop-color="#ffd41d"/><stop offset="100%" stop-color="#f09a00"/></linearGradient>
          <linearGradient id="gradD" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#96f254"/><stop offset="55%" stop-color="#40c057"/><stop offset="100%" stop-color="#1e8c3a"/></linearGradient>
          <linearGradient id="gradO" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#ff7878"/><stop offset="55%" stop-color="#fa3e3e"/><stop offset="100%" stop-color="#c9182b"/></linearGradient>
          <linearGradient id="gradK" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#7ce0ff"/><stop offset="55%" stop-color="#22a6f2"/><stop offset="100%" stop-color="#1565c0"/></linearGradient>
          <linearGradient id="gradU2" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#dfb0ff"/><stop offset="55%" stop-color="#a855f7"/><stop offset="100%" stop-color="#6d28d9"/></linearGradient>
        </defs>
        <!-- 반짝이는 별 & 전구 장식 -->
        <g class="hero-sparkle">
          <path d="M26 24 L29 14 L32 24 L42 27 L32 30 L29 40 L26 30 L16 27 Z" fill="#ffe047" stroke="#c77d00" stroke-width="1.5"/>
          <circle cx="48" cy="86" r="5" fill="#fff29c" stroke="#e09a00" stroke-width="1.5"/>
        </g>
        <g class="hero-sparkle delay">
          <path d="M388 22 L391 12 L394 22 L404 25 L394 28 L391 38 L388 28 L378 25 Z" fill="#ffe047" stroke="#c77d00" stroke-width="1.5"/>
          <path d="M366 86 L368 80 L370 86 L376 88 L370 90 L368 96 L366 90 L360 88 Z" fill="#7dd3fc" stroke="#0284c7" stroke-width="1"/>
        </g>
        <!-- 1층: 두꺼운 흰색 스티커 외곽선 -->
        <g font-family="Fredoka, 'Noto Sans KR', sans-serif" font-weight="700" font-size="72" text-anchor="middle" stroke="#ffffff" stroke-width="19" stroke-linejoin="round" stroke-linecap="round">
          <text x="64" y="79" transform="rotate(-5 64 60)">S</text>
          <text x="122" y="76" transform="rotate(3 122 60)">U</text>
          <text x="182" y="78" transform="rotate(-3 182 60)">D</text>
          <text x="242" y="76" transform="rotate(4 242 60)">O</text>
          <text x="300" y="78" transform="rotate(-3 300 60)">K</text>
          <text x="357" y="79" transform="rotate(5 357 60)">U</text>
        </g>
        <!-- 2층: 따뜻한 브라운 외곽선 -->
        <g font-family="Fredoka, 'Noto Sans KR', sans-serif" font-weight="700" font-size="72" text-anchor="middle" stroke="#5c2d0c" stroke-width="9" stroke-linejoin="round" stroke-linecap="round">
          <text x="64" y="79" transform="rotate(-5 64 60)">S</text>
          <text x="122" y="76" transform="rotate(3 122 60)">U</text>
          <text x="182" y="78" transform="rotate(-3 182 60)">D</text>
          <text x="242" y="76" transform="rotate(4 242 60)">O</text>
          <text x="300" y="78" transform="rotate(-3 300 60)">K</text>
          <text x="357" y="79" transform="rotate(5 357 60)">U</text>
        </g>
        <!-- 3층: 알록달록 3D 풍선 채우기 -->
        <g font-family="Fredoka, 'Noto Sans KR', sans-serif" font-weight="700" font-size="72" text-anchor="middle">
          <text x="64" y="79" fill="url(#gradS)" transform="rotate(-5 64 60)">S</text>
          <text x="122" y="76" fill="url(#gradU1)" transform="rotate(3 122 60)">U</text>
          <text x="182" y="78" fill="url(#gradD)" transform="rotate(-3 182 60)">D</text>
          <text x="242" y="76" fill="url(#gradO)" transform="rotate(4 242 60)">O</text>
          <text x="300" y="78" fill="url(#gradK)" transform="rotate(-3 300 60)">K</text>
          <text x="357" y="79" fill="url(#gradU2)" transform="rotate(5 357 60)">U</text>
        </g>
      </svg>
    </div>
  `;
}

function renderItemPanel(stateObj) {
  const items = stateObj?.items || {};
  const shieldActive = Boolean(stateObj?.shield_active);
  const freezeRem = Number(stateObj?.freeze_remaining_sec || 0);
  const streak = Number(stateObj?.streak || 0);
  return `
    <div class="sdk-item-panel">
      <div class="row" style="justify-content:space-between;">
        <span class="small sdk-item-title">🎒 스도쿠 아이템</span>
        <div class="row">
          ${streak >= 2 ? `<span class="badge b-amber">🔥 ${streak}연속</span>` : ""}
          ${shieldActive ? `<span class="badge b-green">🛡️ 방어막 ON</span>` : ""}
          ${freezeRem > 0 ? `<span class="badge b-cyan">❄️ 동결 ${freezeRem}s</span>` : ""}
        </div>
      </div>
      <div class="sdk-item-bar">
        ${ITEM_META.map((it) => {
          const cnt = Number(items[it.key] || 0);
          const isBuffOn = (it.key === "shield" && shieldActive) || (it.key === "time_freeze" && freezeRem > 0);
          const cls = `sdk-item-btn ${cnt > 0 ? "ready" : ""} ${isBuffOn ? "active-buff" : ""}`;
          return `
            <button class="${cls}" data-useitem="${it.key}" ${cnt < 1 ? "disabled" : ""}>
              <span class="sdk-item-ico">${it.ico}</span>
              <span>${it.name}</span>
              <span class="sdk-item-cnt">x${cnt}</span>
            </button>`;
        }).join("")}
      </div>
      <div class="small muted" style="margin-top:5px; font-size:11px;">
        🎯 미션 칸(2회 내 정답)→👁️히든해제 · 🎁 찬스 칸 & 🔥 5연속→랜덤 아이템!
      </div>
    </div>
  `;
}

function announceRewards(res, ctx) {
  const rewards = res?.reward_events || [];
  if (!rewards.length) return;
  sfx.playCheck();
  for (const rw of rewards) {
    ctx.toast(`${rw.source} → ${rw.label} +1 획득!`, "ok");
  }
}

const SDK_3D_ANGLES = [
  { key: "classic", label: "🧊 3D 입체" },
  { key: "deep", label: "🏔️ 깊은 3D" },
  { key: "isoL", label: "↙ 좌측 3D" },
  { key: "isoR", label: "↘ 우측 3D" },
  { key: "flat", label: "📐 평면" },
];

const SDK_3D_SKINS = [
  { key: "clay", label: "🍬 클레이 3D" },
  { key: "wood", label: "🪵 우드 디오라마" },
  { key: "neon", label: "💎 네온 글래스" },
];

const RIVAL_DECOS = ["🐮", "🎩", "🐼", "🦊", "🐻", "🦄"];

function renderCharacterAvatarHtml(charCfg, extraCls = "", idAttr = "") {
  return `
    <button type="button" class="candy-avatar-frame ${charCfg.frame.cls} ${extraCls}" ${idAttr ? `id="${idAttr}"` : ""} title="내 캐릭터 · 눌러서 꾸미기">
      <span class="candy-avatar-inner">${charCfg.char.emoji}</span>
      <span class="candy-avatar-badge">${charCfg.char.badge}</span>
    </button>
  `;
}

function renderCandyAdventureMap(st, missionProg, selStageMeta, totalStars, ctx) {
  const charCfg = sudokuCharacterStore.load();
  const displayName = charCfg.customName || ctx.user?.nickname || charCfg.char.name;
  const unlocked = missionProg.unlocked;

  // 기본 기준 레벨: 현재 내 레벨이 길의 아래쪽 황금 위치에 오도록 배치
  if (!st.mapBaseLevel || st.mapBaseLevel < 1) {
    st.mapBaseLevel = Math.max(1, unlocked - 2);
  }
  const baseLv = st.mapBaseLevel;
  const stepCount = 15; // 한 구간에 15계단씩 위로 등반 (끝없이 +10/-10 탐색 가능)
  const stepGap = 62;
  const topPad = 94;
  const bottomPad = 68;
  const svgH = topPad + (stepCount - 1) * stepGap + bottomPad;

  // i=0 이 맨 아래(baseLv), i=stepCount-1 이 맨 위(baseLv + stepCount - 1)
  const pts = [];
  for (let i = 0; i < stepCount; i++) {
    const lv = baseLv + i;
    const y = svgH - bottomPad - i * stepGap;
    const wave = Math.sin(lv * 0.82);
    const x = Math.round(190 + wave * 76);
    pts.push({ lv, x, y, wave, meta: getSudokuStageMeta(lv) });
  }

  // 부드러운 S자 큐빅 베지어 경로 생성
  let pathD = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[i];
    const p1 = pts[i + 1];
    const midY = ((p0.y + p1.y) / 2).toFixed(1);
    pathD += ` C ${p0.x} ${midY}, ${p1.x} ${midY}, ${p1.x} ${p1.y}`;
  }

  const topLv = pts[pts.length - 1].lv;
  const nextBossLv = Math.ceil(topLv / 10) * 10;
  const nextBossMeta = getSudokuStageMeta(nextBossLv);

  return `
    <div class="candy-adventure-shell">
      <!-- 상단 캔디 프로필 & 골드 바 HUD (이미지 상단 구성) -->
      <div class="candy-hud-top">
        <div class="candy-stat-pill" title="연속 클리어 & 플레이 컨디션">
          <span class="c-heart">${missionProg.hearts || 5}</span>
          <span>${missionProg.winStreak >= 2 ? `🔥 ${missionProg.winStreak}연승` : "가득 참"}</span>
        </div>

        ${renderCharacterAvatarHtml(charCfg, "", "btnOpenCharTop")}

        <div class="row" style="gap:5px;">
          <div class="candy-stat-pill" title="레벨 클리어로 모은 골드 바">
            <span>🪙</span>
            <span>${(missionProg.coins || 0).toLocaleString()}</span>
          </div>
          <button type="button" class="candy-gear-btn" id="btnToggleCharGear" title="캐릭터 & 액자 설정">⚙️</button>
        </div>
      </div>

      ${
        st.showCharEditor
          ? `
        <!-- ✨ 캐릭터 & 액자 설정 패널 -->
        <div class="char-customizer-panel">
          <div class="row" style="justify-content:space-between; margin-bottom:6px;">
            <div class="row" style="gap:8px;">
              ${renderCharacterAvatarHtml(charCfg)}
              <div>
                <div style="font-weight:900; font-size:14px;">${esc(displayName)} <span class="badge b-pink">${esc(charCfg.char.title)}</span></div>
                <div class="small muted">내 레벨 옆에 함께 서서 계단을 올라갑니다!</div>
              </div>
            </div>
            <button type="button" class="close-btn" id="btnCloseCharPanel">닫기 ✕</button>
          </div>

          <label class="label">내 캐릭터 별명</label>
          <input id="charCustomNameInput" class="input" maxlength="14" placeholder="${esc(charCfg.char.name)}" value="${esc(charCfg.customName)}" style="margin-bottom:6px;" />

          <label class="label">캐릭터 선택 (12종)</label>
          <div class="char-pick-grid">
            ${SUDOKU_CHARACTERS.map(
              (c) => `
              <button type="button" class="char-pick-item ${charCfg.charId === c.id ? "active" : ""}" data-pick-char="${c.id}">
                <span class="cp-emo">${c.emoji}</span>
                <span class="cp-name">${esc(c.name)}</span>
              </button>`
            ).join("")}
          </div>

          <label class="label">액자 테두리 스타일 (6종)</label>
          <div class="frame-pick-row">
            ${SUDOKU_FRAMES.map(
              (f) => `
              <button type="button" class="frame-pick-btn ${charCfg.frameId === f.id ? "active" : ""}" data-pick-frame="${f.id}">
                <span class="frame-swatch ${f.cls}"></span>
                <span>${esc(f.name)}</span>
              </button>`
            ).join("")}
          </div>

          <button type="button" class="btn btn-candy-play btn-block" id="btnSaveCharCfg">✨ 이 캐릭터로 저장하기</button>
        </div>
        `
          : ""
      }

      <!-- 한 계단씩 위로 올라가는 S자 캔디 로드맵 -->
      <div class="candy-map-wrap">
        <!-- 좌·우 플로팅 배지 (이미지 양옆 아이콘 감성) -->
        <div class="candy-side-dock left">
          <button type="button" class="candy-side-btn pink" id="btnSideChar">
            <span class="cs-ico">${charCfg.char.emoji}</span>
            <span>캐릭터</span>
          </button>
          <button type="button" class="candy-side-btn" id="btnSideMyLv">
            <span class="cs-ico">🏁</span>
            <span>Lv.${unlocked}</span>
          </button>
          <div class="candy-side-btn gold" title="누적 획득 별">
            <span class="cs-ico">⭐</span>
            <span>${totalStars}별</span>
          </div>
        </div>

        <div class="candy-side-dock right">
          <button type="button" class="candy-side-btn" id="btnMapUp10" title="위쪽 다음 레벨 미리보기">
            <span class="cs-ico">⬆️</span>
            <span>+10계단</span>
          </button>
          <button type="button" class="candy-side-btn pink" id="btnMapDown10" title="아래쪽 지난 레벨 보기" ${baseLv <= 1 ? "disabled style='opacity:0.45;'" : ""}>
            <span class="cs-ico">⬇️</span>
            <span>-10계단</span>
          </button>
        </div>

        <div class="candy-map-scroll" id="candyMapScroll">
          <div class="candy-map-stage" style="height:${svgH}px;">
            <div class="candy-castle-banner">
              <span style="font-size:20px;">🎁🏰</span>
              <span>Lv.${nextBossLv} ${esc(nextBossMeta.title)} (보상 🪙+${nextBossMeta.coinReward})</span>
            </div>

            <!-- S자 산책로 & 핑크·화이트 캔디 트레일 SVG -->
            <svg class="candy-road-svg" viewBox="0 0 380 ${svgH}" preserveAspectRatio="none">
              <defs>
                <radialGradient id="hillPink" cx="50%" cy="50%" r="50%">
                  <stop offset="0%" stop-color="#fbcfe8" stop-opacity="0.72" />
                  <stop offset="100%" stop-color="#f472b6" stop-opacity="0" />
                </radialGradient>
              </defs>
              <!-- 동화 언덕 배경 장식 -->
              <circle cx="42" cy="${Math.round(svgH * 0.25)}" r="110" fill="url(#hillPink)" />
              <circle cx="342" cy="${Math.round(svgH * 0.55)}" r="120" fill="url(#hillPink)" />
              <circle cx="48" cy="${Math.round(svgH * 0.82)}" r="115" fill="url(#hillPink)" />

              <!-- 넓은 모래·크림 산책로 외곽선 + 본체 -->
              <path d="${pathD}" fill="none" stroke="#d5ad78" stroke-width="134" stroke-linecap="round" opacity="0.72" />
              <path d="${pathD}" fill="none" stroke="#efd8b2" stroke-width="122" stroke-linecap="round" />

              <!-- 길 중앙 캔디 스트라이프 연결 트레일 -->
              <path d="${pathD}" fill="none" stroke="#ffffff" stroke-width="12" stroke-linecap="round" />
              <path d="${pathD}" fill="none" stroke="#ff6fae" stroke-width="12" stroke-dasharray="14 14" stroke-linecap="round" />
            </svg>

            <!-- 계단별 레벨 노드 배치 (아래 -> 위) -->
            ${pts
              .map((pt) => {
                const { lv, x, y, wave, meta } = pt;
                const isUnlocked = lv <= unlocked;
                const isCurrent = lv === unlocked;
                const isSelected = lv === selStageMeta.stage;
                const stStars = Number(missionProg.stars[lv] || 0);
                const isCleared = stStars > 0 || lv < unlocked;
                const leftPct = ((x / 380) * 100).toFixed(2);
                const tokenRightSide = wave < -0.15;

                const crest = meta.isBoss
                  ? `<span class="candy-node-crest">👑</span>`
                  : meta.isHard
                  ? `<span class="candy-node-crest">😈</span>`
                  : "";

                // 이미지처럼 길 옆에 가끔 놓이는 귀여운 NPC 목표 액자 장식
                const showRival = !isCurrent && lv > unlocked && lv % 4 === 2;
                const rivalEmoji = RIVAL_DECOS[(lv / 2) % RIVAL_DECOS.length | 0] || "🐮";

                return `
                  <div class="candy-step-anchor" style="left:${leftPct}%; top:${y}px;" ${isCurrent ? 'id="candyCurrentAnchor"' : ""}>
                    ${
                      isCurrent
                        ? `<div class="map-player-token ${tokenRightSide ? "place-right" : ""}" id="btnTokenOpenChar">
                             <div class="candy-avatar-frame ${charCfg.frame.cls}">
                               <span class="candy-avatar-inner">${charCfg.char.emoji}</span>
                               <span class="candy-avatar-badge">${charCfg.char.badge}</span>
                             </div>
                             <span class="map-player-name">${esc(displayName)}</span>
                           </div>`
                        : ""
                    }
                    ${
                      showRival
                        ? `<div class="map-friend-deco ${wave > 0 ? "left-side" : ""}" title="목표 라이벌 마커">${rivalEmoji}</div>`
                        : ""
                    }
                    <button
                      type="button"
                      class="candy-node-btn kind-${meta.nodeKind} ${isCurrent ? "is-current" : ""} ${isCleared && !isCurrent ? "is-cleared" : ""} ${isSelected ? "is-selected" : ""} ${!isUnlocked ? "candy-node-Locked" : ""}"
                      data-sdkstage="${lv}"
                      title="레벨 ${lv} · ${esc(meta.title)}"
                    >
                      ${crest}
                      <span>${lv}</span>
                    </button>
                    ${
                      stStars > 0
                        ? `<div class="candy-node-stars">${"⭐".repeat(stStars)}</div>`
                        : ""
                    }
                  </div>
                `;
              })
              .join("")}
          </div>
        </div>

        <!-- 맵 빠른 이동 바 -->
        <div class="candy-nav-strip">
          <span class="small" style="font-weight:900; color:#9d174d;">🗺️ 구간 Lv.${baseLv} ~ Lv.${topLv} (무한 레벨 확장)</span>
          <div class="row" style="gap:4px;">
            <button type="button" class="btn btn-sm" id="btnJumpLv1" ${baseLv === 1 ? "disabled" : ""}>Lv.1</button>
            <button type="button" class="btn btn-sm btn-primary" id="btnSdkJumpCur">📍 내 레벨(${unlocked})</button>
          </div>
        </div>

        <!-- 선택한 계단 즉시 출발 도크 -->
        <div class="candy-stage-dock">
          <div class="row" style="justify-content:space-between; align-items:center; margin-bottom:7px;">
            <div style="min-width:0;">
              <div class="row" style="gap:5px;">
                <span class="badge b-pink">LEVEL ${selStageMeta.stage}</span>
                <span class="badge b-cyan">${esc(selStageMeta.grade)}</span>
                ${selStageMeta.isBoss ? `<span class="badge b-amber">👑 보스 관문</span>` : selStageMeta.isHard ? `<span class="badge b-purple">😈 하드</span>` : ""}
                <span class="badge b-amber">🪙 +${selStageMeta.coinReward}</span>
              </div>
              <div style="font-weight:900; font-size:15px; margin-top:4px;">${selStageMeta.ico} ${esc(selStageMeta.title)}</div>
              <div class="small muted" style="margin-top:2px;">🎯 ${esc(selStageMeta.goal)} · ★★★ ${formatClock(selStageMeta.targetSec)} 내</div>
            </div>
          </div>
          <button type="button" class="btn btn-candy-play btn-lg btn-block" id="btnStartSdkHero">
            ▶ 레벨 ${selStageMeta.stage} 한 계단 오르기!
          </button>
        </div>
      </div>
    </div>
  `;
}

function tryVibrate(pattern) {
  try {
    if (navigator && typeof navigator.vibrate === "function") navigator.vibrate(pattern);
  } catch (_) {}
}

function getSdkSkin(st) {
  if (!st.skin3d) {
    try {
      st.skin3d = localStorage.getItem("sgame_sdk_skin3d") || "clay";
    } catch (_) {
      st.skin3d = "clay";
    }
  }
  return st.skin3d;
}

function render3dAngleBar(angle, skin = "clay") {
  const cur = angle || "classic";
  const curSkin = skin || "clay";
  return `
    <div class="sdk-3d-controls">
      <div class="sdk-3d-bar" role="group" aria-label="3D 재질 스킨 선택">
        ${SDK_3D_SKINS.map(
          (sk) => `<button class="sdk-3d-btn skin-btn ${curSkin === sk.key ? "active" : ""}" data-skin3d="${sk.key}">${sk.label}</button>`
        ).join("")}
      </div>
      <div class="sdk-3d-bar" role="group" aria-label="3D 시점 선택">
        ${SDK_3D_ANGLES.map(
          (a) => `<button class="sdk-3d-btn ${cur === a.key ? "active" : ""}" data-angle3d="${a.key}">${a.label}</button>`
        ).join("")}
      </div>
    </div>
  `;
}

function renderStars(count = 0, max = 3) {
  let out = "";
  for (let i = 1; i <= max; i++) out += i <= count ? "⭐" : "☆";
  return out;
}

function bind3dControls(container, st) {
  const syncSceneClass = () => {
    const scene = container.querySelector(".sdk-3d-scene");
    if (!scene) return;
    scene.className = `sdk-3d-scene angle-${st.angle3d || "classic"} skin-${getSdkSkin(st)}`;
    const board = scene.querySelector(".sdk-3d-board");
    if (board) {
      board.style.removeProperty("--tilt-x");
      board.style.removeProperty("--tilt-y");
    }
  };

  container.querySelectorAll("[data-angle3d]").forEach((btn) => {
    btn.addEventListener("click", () => {
      st.angle3d = btn.dataset.angle3d;
      sfx.playClick();
      tryVibrate(10);
      container.querySelectorAll("[data-angle3d]").forEach((b) =>
        b.classList.toggle("active", b.dataset.angle3d === st.angle3d)
      );
      syncSceneClass();
    });
  });

  container.querySelectorAll("[data-skin3d]").forEach((btn) => {
    btn.addEventListener("click", () => {
      st.skin3d = btn.dataset.skin3d;
      try { localStorage.setItem("sgame_sdk_skin3d", st.skin3d); } catch (_) {}
      sfx.playClick();
      tryVibrate(12);
      container.querySelectorAll("[data-skin3d]").forEach((b) =>
        b.classList.toggle("active", b.dataset.skin3d === st.skin3d)
      );
      syncSceneClass();
    });
  });

  const scene = container.querySelector(".sdk-3d-scene");
  const board = scene?.querySelector(".sdk-3d-board");
  if (scene && board) {
    scene.addEventListener("pointermove", (ev) => {
      if (ev.pointerType !== "mouse" || (st.angle3d || "classic") === "flat") return;
      const rect = scene.getBoundingClientRect();
      const px = (ev.clientX - rect.left) / Math.max(1, rect.width);
      const py = (ev.clientY - rect.top) / Math.max(1, rect.height);
      const nx = px - 0.5;
      const ny = py - 0.5;
      board.style.setProperty("--tilt-x", `${(-ny * 6.5).toFixed(2)}deg`);
      board.style.setProperty("--tilt-y", `${(nx * 7.5).toFixed(2)}deg`);
      board.style.setProperty("--light-x", `${(px * 100).toFixed(1)}%`);
      board.style.setProperty("--light-y", `${(py * 100).toFixed(1)}%`);
    });
    scene.addEventListener("pointerleave", () => {
      board.style.setProperty("--tilt-x", "0deg");
      board.style.setProperty("--tilt-y", "0deg");
      board.style.setProperty("--light-x", "30%");
      board.style.setProperty("--light-y", "20%");
    });
  }
}

export function renderSudokuView(root, ctx) {
  const st = ctx.state.sudoku;
  const sub = st.sub || "solo";
  if (st.hideTimer) {
    clearInterval(st.hideTimer);
    st.hideTimer = null;
  }
  if (st.duelClockTimer && sub !== "duel") {
    clearInterval(st.duelClockTimer);
    st.duelClockTimer = null;
  }

  root.innerHTML = `
    <div class="sub-pills">
      <button class="sub-pill ${sub === "solo" ? "active" : ""}" data-s="solo">혼자 하기</button>
      <button class="sub-pill ${sub === "duel" ? "active" : ""}" data-s="duel">친구와 대결 (5명)</button>
      <button class="sub-pill ${sub === "daily" ? "active" : ""}" data-s="daily">데일리</button>
      <button class="sub-pill ${sub === "records" ? "active" : ""}" data-s="records">⏱ 시간 기록</button>
    </div>
    <div id="sudokuBody"></div>
  `;

  root.querySelectorAll("[data-s]").forEach((b) => {
    b.addEventListener("click", () => {
      const targetSub = b.dataset.s;
      if (targetSub === st.sub && (targetSub === "solo" || targetSub === "daily") && st.session) {
        if (st.timer) { clearInterval(st.timer); st.timer = null; }
        if (st.hideTimer) { clearInterval(st.hideTimer); st.hideTimer = null; }
        st.session = null;
        st.selectedCell = null;
        st.highlightNum = 0;
        st.wrongCell = null;
      }
      st.sub = targetSub;
      renderSudokuView(root, ctx);
    });
  });

  const body = root.querySelector("#sudokuBody");

  // --- ⏱ 스도쿠 시간 기록 & 아이디별 순위 탭 ---
  if (sub === "records") {
    const recDiff = st.recDiff || "all";
    body.innerHTML = `<div class="card muted small">아이디별 시간 순위와 기록을 불러오는 중...</div>`;
    Promise.all([api.sudokuTimeRankings(recDiff), api.sudokuHistory()])
      .then(([lb, data]) => {
        const rows = lb.rankings || [];
        const bestDiff = data.best_by_difficulty || {};
        const recs = data.records || [];
        body.innerHTML = `
          <div class="card">
            <div class="card-head">
              <h3 class="card-title">🏆 스도쿠 최단 시간 순위 (아이디별)</h3>
              <span class="badge b-amber">${recDiff === "all" ? "전체 난이도" : DIFF_LABEL[recDiff]}</span>
            </div>
            <div class="row" style="margin-bottom:10px;">
              ${["all", "easy", "medium", "hard", "expert"]
                .map(
                  (d) =>
                    `<button class="btn btn-sm ${recDiff === d ? "btn-primary" : ""}" data-recdiff="${d}">${d === "all" ? "전체" : DIFF_LABEL[d]}</button>`
                )
                .join("")}
            </div>
            ${
              rows.length
                ? rows
                    .map((r) => {
                      const medal = r.rank === 1 ? "🥇" : r.rank === 2 ? "🥈" : r.rank === 3 ? "🥉" : `#${r.rank}`;
                      const isMe = r.user_id === ctx.user?.id;
                      return `
                        <div class="list-item ${isMe ? "is-me-row" : ""}">
                          <div style="min-width:0;">
                            <div>
                              <span style="font-weight:900; margin-right:4px;">${medal}</span>
                              <span>${esc(r.avatar_emoji)}</span>
                              <strong>${esc(r.is_guest ? r.nickname : r.username)}</strong>
                              <span class="small muted">${esc(r.is_guest ? `(@${r.username})` : `(${r.nickname})`)}</span>
                              ${isMe ? `<span class="badge b-cyan">나</span>` : ""}
                            </div>
                            <div class="small muted" style="margin-top:3px;">
                              ${DIFF_LABEL[r.best_difficulty] || r.best_difficulty} · ${MODE_LABEL[r.best_mode] || r.best_mode} · 실수 ${r.best_mistakes}회 · 완료 ${r.completed_count}회
                            </div>
                          </div>
                          <div style="text-align:right; flex-shrink:0;">
                            <div class="stat-green" style="font-weight:900; font-size:16px;">⏱ ${formatClock(r.best_seconds)}</div>
                            <div class="small muted">평균 ${formatClock(r.avg_seconds)}</div>
                          </div>
                        </div>`;
                    })
                    .join("")
                : `<p class="muted small">아직 해당 난이도의 완료 기록이 없습니다. 스도쿠를 완료하면 아이디별 최단 시간 순위에 바로 올라갑니다!</p>`
            }
          </div>

          <div class="card">
            <div class="card-head">
              <h3 class="card-title">📋 내 스도쿠 시간 요약 (${esc(ctx.user?.username || "")})</h3>
              <span class="badge b-cyan">완료 ${data.total_completed || 0}회</span>
            </div>
            <div class="grid-2" style="margin-bottom:10px;">
              <div class="list-item" style="flex-direction:column; align-items:flex-start; gap:4px;">
                <span class="small muted">내 전체 최단 시간</span>
                <strong class="stat-blue" style="font-size:18px;">${data.best_overall_seconds != null ? formatClock(data.best_overall_seconds) : "--:--"}</strong>
              </div>
              <div class="list-item" style="flex-direction:column; align-items:flex-start; gap:4px;">
                <span class="small muted">내 평균 클리어 시간</span>
                <strong class="stat-purple" style="font-size:18px;">${data.avg_seconds != null ? formatClock(data.avg_seconds) : "--:--"}</strong>
              </div>
            </div>
            <div class="grid-2" style="margin-bottom:10px;">
              ${["easy", "medium", "hard", "expert"]
                .map(
                  (d) => `
                <div class="list-item">
                  <span>${DIFF_LABEL[d]}</span>
                  <strong class="${bestDiff[d] != null ? "stat-green" : "muted"}">${bestDiff[d] != null ? `⏱ ${formatClock(bestDiff[d])}` : "기록 없음"}</strong>
                </div>`
                )
                .join("")}
            </div>
            <div class="label">내 최근 플레이 기록</div>
            <div>
              ${
                recs.length
                  ? recs
                      .map(
                        (r) => `
                    <div class="list-item">
                      <div>
                        <span class="badge b-cyan">${MODE_LABEL[r.mode] || r.mode}</span>
                        <span class="badge b-purple">${DIFF_LABEL[r.difficulty] || r.difficulty}</span>
                        ${r.room_code ? `<span class="small muted">#${esc(r.room_code)}</span>` : ""}
                        <div class="small muted" style="margin-top:3px;">
                          실수 ${r.mistakes}회 · 점수 ${r.score}점 · ${formatPlayedAt(r.played_at)}
                        </div>
                      </div>
                      <div style="text-align:right;">
                        <div class="${r.completed ? "stat-green" : "stat-amber"}" style="font-weight:900; font-size:15px;">
                          ⏱ ${formatClock(r.elapsed_seconds)}
                        </div>
                        <div class="small muted">${r.completed ? "완주" : "미완주"}</div>
                      </div>
                    </div>`
                      )
                      .join("")
                  : `<p class="muted small">아직 내 스도쿠 플레이 기록이 없습니다.</p>`
              }
            </div>
          </div>
        `;
        body.querySelectorAll("[data-recdiff]").forEach((btn) => {
          btn.addEventListener("click", () => {
            st.recDiff = btn.dataset.recdiff;
            sfx.playClick();
            renderSudokuView(root, ctx);
          });
        });
      })
      .catch((e) => {
        body.innerHTML = `<div class="card muted small">${esc(e.message)}</div>`;
      });
    return;
  }

  // --- 혼자 하기 (20단계 개인 미션 / 자유 연습) / 데일리 챌린지 ---
  if (sub === "solo" || sub === "daily") {
    const sess = st.session;
    const soloMode = st.soloMode || "mission"; // mission | free
    const missionProg = sudokuMissionStore.load();
    const totalStars = Object.values(missionProg.stars || {}).reduce((acc, v) => acc + Number(v || 0), 0);
    if (!st.missionStage || st.missionStage > missionProg.unlocked) {
      st.missionStage = missionProg.unlocked;
    }
    const selStageMeta = getSudokuStageMeta(st.missionStage || missionProg.unlocked);
    const curAngle = st.angle3d || "classic";
    const curSkin = getSdkSkin(st);
    const zoomObj = ensureZoomState(st);

    const hiddenCells = sess?.hidden_cells || [];
    const freeLimit = sess?.free_mistakes_limit ?? 3;
    const maxHints = sess?.max_hints ?? 3;
    const hintsLeft = sess?.hints_remaining ?? Math.max(0, maxHints - (sess?.hints_used || 0));
    const mCnt = sess?.mistakes || 0;
    const mistakeBadgeClass = mCnt >= freeLimit ? "b-red" : "b-amber";
    const mistakeText =
      mCnt > freeLimit
        ? `실수 ${mCnt}회 (20초 가림 적용)`
        : mCnt === freeLimit
        ? `실수 ${mCnt}/${freeLimit} (다음부터 20초 가림!)`
        : `실수 ${mCnt}/${freeLimit}`;

    const activeMission = sess?.mission_stage || null;
    const missionRes = sess?.mission_result || null;

    body.innerHTML = `
      ${sess ? "" : renderSudokuHeroBanner(false)}
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">${
            sub === "daily"
              ? "📅 데일리 3D 챌린지"
              : activeMission
              ? `${activeMission.ico} ${activeMission.stage}단계 · ${esc(activeMission.title)}`
              : "🧊 3D 스도쿠"
          }</h3>
          <div class="row" style="gap:6px;">
            ${sess ? `<button class="btn btn-sm" id="btnBackSdkHome">← 단계 목록</button>` : ""}
            ${
              sess && sub === "solo" && !activeMission
                ? `<select id="sdkDiff" class="select" style="width:auto; padding:5px 9px;">
                     <option value="easy" ${st.diff === "easy" ? "selected" : ""}>쉬움</option>
                     <option value="medium" ${st.diff === "medium" ? "selected" : ""}>보통</option>
                     <option value="hard" ${st.diff === "hard" ? "selected" : ""}>어려움</option>
                     <option value="expert" ${st.diff === "expert" ? "selected" : ""}>전문가</option>
                   </select>`
                : ""
            }
            ${sess ? `<button class="btn btn-primary btn-sm" id="btnStartSdk">다시 풀기</button>` : ""}
          </div>
        </div>
        ${
          sess
            ? `
          ${
            activeMission
              ? `<div class="mission-goal-strip">
                   <span>🎯 <strong>${activeMission.stage}단계 미션</strong> (${activeMission.tierLabel}) · ${esc(activeMission.goal)}</span>
                   <span class="badge b-amber">★★★ ${formatClock(activeMission.targetSec)} 내</span>
                 </div>`
              : ""
          }
          <div class="row" style="justify-content:space-between; margin-bottom:6px; gap:5px;">
            <span class="badge b-cyan">${
              activeMission
                ? `STAGE ${activeMission.stage}`
                : DIFF_LABEL[sess.difficulty] || esc(sess.difficulty.toUpperCase())
            }</span>
            <span class="badge ${mistakeBadgeClass}">${mistakeText}</span>
            ${
              hiddenCells.length
                ? `<span class="badge b-red">🙈 가림 ${hiddenCells.length}칸</span>`
                : ""
            }
            <span class="badge b-purple" id="sdkTimerBadge">⏱ ${formatClock(sess.completed ? (sess.elapsed_seconds || st.elapsed) : st.elapsed)}</span>
            <button class="btn ${hintsLeft > 0 ? "btn-amber" : ""} btn-sm" id="btnSdkHint" ${sess.completed || hintsLeft <= 0 ? "disabled" : ""}>💡 힌트 ${hintsLeft}/${maxHints}</button>
          </div>
          ${render3dAngleBar(curAngle, curSkin)}
          ${renderBoardZoomBar(zoomObj, "스도쿠 확대/축소")}
          ${wrapBoardZoomViewport(
            renderSudokuGrid(sess.puzzle, sess.current, st.selectedCell, st.wrongCell, hiddenCells, sess.special_cells || [], st.hintedCells, st.highlightNum, curAngle, st.lastPlacedCell, curSkin, st.waveCells),
            zoomObj
          )}
          ${
            sess.completed
              ? `<div class="card theme-gold" style="margin-top:12px; text-align:center;">
                   <div style="font-size:21px; font-weight:900;">${
                     activeMission ? `🎉 레벨 ${activeMission.stage} 클리어! 한 계단 상승!` : "🎉 3D 스도쿠 완료!"
                   }</div>
                   ${
                     missionRes
                       ? `<div class="mission-star-pop">${renderStars(missionRes.stars, 3)}</div>
                          <div class="row" style="justify-content:center; gap:6px; margin:4px 0;">
                            ${missionRes.coinsEarned ? `<span class="badge b-amber">🪙 골드 +${missionRes.coinsEarned}</span>` : ""}
                            ${
                              missionRes.newlyUnlocked
                                ? `<span class="badge b-green">🔓 레벨 ${missionRes.nextStage} 오픈!</span>`
                                : ""
                            }
                          </div>`
                       : ""
                   }
                   <div class="stat-blue" style="margin-top:6px; font-weight:900;">⏱ 클리어 시간: ${formatKoreanTime(sess.elapsed_seconds || st.elapsed)} (${formatClock(sess.elapsed_seconds || st.elapsed)})</div>
                   <div class="small muted" style="margin-top:4px;">점수 ${sess.score}점 · 실수 ${sess.mistakes}회 · 시간 기록 자동 저장 완료</div>
                   <div class="row" style="justify-content:center; margin-top:10px; gap:6px;">
                     ${
                       missionRes && missionRes.nextStage
                         ? `<button class="btn btn-candy-play" id="btnNextSdkStage">▶ 다음 계단 (레벨 ${missionRes.nextStage}) 도전!</button>`
                         : ""
                     }
                     <button class="btn btn-cyan btn-sm" id="btnGoRecords">⏱ 시간 기록</button>
                     <button class="btn btn-sm" id="btnDoneBackHome">← 레벨 지도</button>
                   </div>
                 </div>`
              : `${renderNumpad(sess.current)}${renderItemPanel(sess)}`
          }
          <div class="sdk-legend">
            <span><i class="sdk-legend-dot" style="background:var(--cell-fixed-text);"></i>기본</span>
            <span><i class="sdk-legend-dot" style="background:var(--cell-input-text);"></i>입력</span>
            <span><i class="sdk-legend-dot" style="background:var(--cell-hint-text);"></i>힌트</span>
            <span><i class="sdk-legend-dot" style="background:#ef4444;"></i>오답</span>
            <span>· 🧊 3D 입체 블록 보드</span>
          </div>
        `
            : `
          ${
            sub === "solo"
              ? `
            <div class="mode-switch-row">
              <button class="mode-switch-btn ${soloMode === "mission" ? "active" : ""}" data-solomode="mission">🗺️ 레벨 어드벤처 (계단 맵)</button>
              <button class="mode-switch-btn ${soloMode === "free" ? "active" : ""}" data-solomode="free">🎛️ 자유 연습</button>
            </div>
            ${
              soloMode === "mission"
                ? renderCandyAdventureMap(st, missionProg, selStageMeta, totalStars, ctx)
                : `
              <p class="muted small" style="margin-top:0;">원하는 난이도를 골라 3D 입체 스도쿠를 자유롭게 연습할 수 있습니다.</p>
              <div class="grid-2" style="margin:10px 0 12px;">
                ${DIFF_META.map(
                  (dm) => `
                  <button class="lucky-tile ${st.diff === dm.key ? "tile-active" : ""}" data-solodiff="${dm.key}">
                    <div class="t-ico">${dm.ico}</div>
                    <div class="t-name">${dm.name}</div>
                    <div class="t-desc">${dm.desc}</div>
                  </button>`
                ).join("")}
              </div>
              <button class="btn btn-green btn-lg btn-block" id="btnStartSdkHero">
                🧊 [${DIFF_LABEL[st.diff] || "보통"}] 3D 스도쿠 바로 시작!
              </button>
              `
            }
          `
              : `
            <div class="soft-card" style="text-align:center; margin:10px 0 12px;">
              <div style="font-size:26px; margin-bottom:4px;">📅🧊✨</div>
              <div style="font-weight:900;">오늘 전 세계 플레이어와 같은 3D 퍼즐 도전!</div>
              <div class="small muted" style="margin-top:3px;">매일 자정 새로운 데일리 스도쿠가 열립니다.</div>
            </div>
            <button class="btn btn-green btn-lg btn-block" id="btnStartSdkHero">
              ▶ 오늘의 3D 데일리 챌린지 시작!
            </button>
          `
          }
        `
        }
      </div>
    `;

    const backToSudokuHome = () => {
      if (st.timer) { clearInterval(st.timer); st.timer = null; }
      if (st.hideTimer) { clearInterval(st.hideTimer); st.hideTimer = null; }
      if (st.keyHandler) { window.removeEventListener("keydown", st.keyHandler); st.keyHandler = null; }
      st.session = null;
      st.selectedCell = null;
      st.highlightNum = 0;
      st.wrongCell = null;
      st.lastPlacedCell = null;
      st.waveCells = [];
      resetZoomState(st);
      const latestProg = sudokuMissionStore.load();
      st.missionStage = latestProg.unlocked;
      st.mapBaseLevel = Math.max(1, latestProg.unlocked - 2);
      sfx.playClick();
      renderSudokuView(root, ctx);
    };
    body.querySelector("#btnBackSdkHome")?.addEventListener("click", backToSudokuHome);
    body.querySelector("#btnDoneBackHome")?.addEventListener("click", backToSudokuHome);

    const goRecBtn = body.querySelector("#btnGoRecords");
    if (goRecBtn) {
      goRecBtn.addEventListener("click", () => {
        st.sub = "records";
        renderSudokuView(root, ctx);
      });
    }

    const launchSudokuSession = (stageNoOverride = null) => {
      try {
        const useMission =
          sub === "solo" &&
          (stageNoOverride != null || (sess?.mission_stage ? true : (st.soloMode || "mission") === "mission"));
        if (useMission) {
          const targetStage = stageNoOverride ?? (sess?.mission_stage?.stage || st.missionStage || 1);
          st.missionStage = targetStage;
          st.mapBaseLevel = Math.max(1, targetStage - 2);
          st.session = localSudoku.startMission(targetStage);
        } else {
          const diffEl = body.querySelector("#sdkDiff");
          const diff = sub === "solo" ? (diffEl ? diffEl.value : st.diff || "medium") : "medium";
          st.diff = diff;
          st.session = localSudoku.start(sub, diff);
        }
        resetZoomState(st);
        st.selectedCell = null;
        st.highlightNum = 0;
        st.wrongCell = null;
        st.lastPlacedCell = null;
        st.waveCells = [];
        st.hintedCells = new Set();
        st.elapsed = 0;
        st.soloFreezeUntil = 0;
        if (st.timer) clearInterval(st.timer);
        st.timer = setInterval(() => {
          if (st.session && !st.session.completed) {
            const frozen = st.soloFreezeUntil && Date.now() < st.soloFreezeUntil;
            if (!frozen) st.elapsed++;
            const el = document.getElementById("sdkTimerBadge");
            if (el) el.textContent = `${frozen ? "❄️" : "⏱"} ${formatClock(st.elapsed)}`;
          }
        }, 1000);
        sfx.playDraw();
        renderSudokuView(root, ctx);
      } catch (e) { ctx.toast(e.message, "err"); }
    };

    body.querySelector("#btnStartSdk")?.addEventListener("click", () => launchSudokuSession());
    body.querySelector("#btnStartSdkHero")?.addEventListener("click", () => launchSudokuSession());
    body.querySelector("#btnNextSdkStage")?.addEventListener("click", () => {
      if (missionRes?.nextStage) launchSudokuSession(missionRes.nextStage);
    });

    body.querySelectorAll("[data-solomode]").forEach((btn) => {
      btn.addEventListener("click", () => {
        st.soloMode = btn.dataset.solomode;
        sfx.playClick();
        renderSudokuView(root, ctx);
      });
    });
    // --- 캔디 어드벤처 맵 & 캐릭터 설정 이벤트 바인딩 ---
    const toggleCharEditor = () => {
      st.showCharEditor = !st.showCharEditor;
      sfx.playClick();
      renderSudokuView(root, ctx);
    };
    body.querySelector("#btnOpenCharTop")?.addEventListener("click", toggleCharEditor);
    body.querySelector("#btnToggleCharGear")?.addEventListener("click", toggleCharEditor);
    body.querySelector("#btnSideChar")?.addEventListener("click", toggleCharEditor);
    body.querySelector("#btnTokenOpenChar")?.addEventListener("click", toggleCharEditor);
    body.querySelector("#btnCloseCharPanel")?.addEventListener("click", () => {
      st.showCharEditor = false;
      sfx.playClick();
      renderSudokuView(root, ctx);
    });

    body.querySelectorAll("[data-pick-char]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nameEl = body.querySelector("#charCustomNameInput");
        sudokuCharacterStore.save({
          charId: btn.dataset.pickChar,
          customName: nameEl ? nameEl.value : undefined,
        });
        sfx.playClick();
        renderSudokuView(root, ctx);
      });
    });
    body.querySelectorAll("[data-pick-frame]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const nameEl = body.querySelector("#charCustomNameInput");
        sudokuCharacterStore.save({
          frameId: btn.dataset.pickFrame,
          customName: nameEl ? nameEl.value : undefined,
        });
        sfx.playClick();
        renderSudokuView(root, ctx);
      });
    });
    body.querySelector("#btnSaveCharCfg")?.addEventListener("click", () => {
      const nameEl = body.querySelector("#charCustomNameInput");
      const savedCfg = sudokuCharacterStore.save({
        customName: nameEl ? nameEl.value : "",
      });
      st.showCharEditor = false;
      sfx.playCheck();
      ctx.toast(`✨ 캐릭터 '${savedCfg.customName || savedCfg.char.name}' 설정 완료!`, "ok");
      renderSudokuView(root, ctx);
    });

    const jumpToMyLevel = () => {
      st.missionStage = missionProg.unlocked;
      st.mapBaseLevel = Math.max(1, missionProg.unlocked - 2);
      st.skipMapAutoScroll = false;
      sfx.playClick();
      renderSudokuView(root, ctx);
    };
    body.querySelector("#btnSdkJumpCur")?.addEventListener("click", jumpToMyLevel);
    body.querySelector("#btnSideMyLv")?.addEventListener("click", jumpToMyLevel);
    body.querySelector("#btnJumpLv1")?.addEventListener("click", () => {
      st.mapBaseLevel = 1;
      st.missionStage = 1;
      st.skipMapAutoScroll = true;
      sfx.playClick();
      renderSudokuView(root, ctx);
      const sc = root.querySelector("#candyMapScroll");
      if (sc) sc.scrollTop = sc.scrollHeight;
    });
    body.querySelector("#btnMapUp10")?.addEventListener("click", () => {
      st.mapBaseLevel = (st.mapBaseLevel || 1) + 10;
      st.skipMapAutoScroll = true;
      sfx.playClick();
      renderSudokuView(root, ctx);
    });
    body.querySelector("#btnMapDown10")?.addEventListener("click", () => {
      st.mapBaseLevel = Math.max(1, (st.mapBaseLevel || 1) - 10);
      st.skipMapAutoScroll = true;
      sfx.playClick();
      renderSudokuView(root, ctx);
    });

    body.querySelectorAll("[data-sdkstage]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const sNo = Number(btn.dataset.sdkstage);
        if (sNo > missionProg.unlocked) {
          sfx.playError();
          ctx.toast(`🔒 레벨 ${missionProg.unlocked}부터 순서대로 한 계단씩 올라갈 수 있습니다!`, "err");
          return;
        }
        // 이미 선택된 레벨(또는 현재 도전 레벨)을 누르면 즉시 게임 시작!
        if (sNo === selStageMeta.stage) {
          launchSudokuSession(sNo);
          return;
        }
        st.missionStage = sNo;
        st.skipMapAutoScroll = true;
        sfx.playClick();
        renderSudokuView(root, ctx);
      });
    });

    // 로드맵 초기 표시 시 현재 내 캐릭터/레벨이 아래쪽 보기 좋은 위치에 오도록 스크롤 정렬
    const mapScrollEl = body.querySelector("#candyMapScroll");
    if (mapScrollEl && !sess) {
      if (!st.skipMapAutoScroll) {
        const curAnchor = body.querySelector("#candyCurrentAnchor");
        if (curAnchor) {
          const anchorTop = curAnchor.offsetTop;
          mapScrollEl.scrollTop = Math.max(0, anchorTop - mapScrollEl.clientHeight + 115);
        } else {
          mapScrollEl.scrollTop = mapScrollEl.scrollHeight;
        }
      }
      st.skipMapAutoScroll = false;
    }
    body.querySelectorAll("[data-solodiff]").forEach((btn) => {
      btn.addEventListener("click", () => {
        st.diff = btn.dataset.solodiff;
        sfx.playClick();
        renderSudokuView(root, ctx);
      });
    });
    const diffSelectEl = body.querySelector("#sdkDiff");
    if (diffSelectEl) {
      diffSelectEl.addEventListener("change", () => {
        st.diff = diffSelectEl.value;
        if (!sess) renderSudokuView(root, ctx);
      });
    }

    if (sess) {
      bind3dControls(body, st);
      bindBoardZoom(body, st);
    }

    if (sess && !sess.completed) {
      const syncSoloCompletion = (doneSess) => {
        if (!doneSess?.completed) return;
        api
          .recordLocalResult({
            game_category: "sudoku",
            sub_mode: doneSess.mission_stage
              ? `mission:s${doneSess.mission_stage.stage}`
              : `${doneSess.mode}:${doneSess.difficulty}`,
            won: true,
            completed: true,
            score: doneSess.score || 150,
            elapsed_seconds: Math.max(1, doneSess.elapsed_seconds || st.elapsed),
            activity_points: doneSess.mission_stage ? 35 : 30,
            meta: {
              difficulty: doneSess.difficulty,
              mission_stage: doneSess.mission_stage?.stage || null,
              mission_stars: doneSess.mission_result?.stars || null,
              mistakes: doneSess.mistakes || 0,
              hints_used: doneSess.hints_used || 0,
              daily_date: doneSess.daily_date || "",
            },
          })
          .catch(() => {});
      };

      startHiddenPenaltyTicker(st, hiddenCells, sess.server_time, async () => {
        try {
          if (!st.session || st.session.id !== sess.id) return;
          st.session = sess.is_local ? localSudoku.get(sess.id) : await api.sudokuGet(sess.id);
          if (ctx.state.tab === "sudoku" && (st.sub === "solo" || st.sub === "daily")) {
            renderSudokuView(root, ctx);
          }
        } catch (_) {}
      });

      bindGridAndNumpad(body, sess.puzzle, st, async (r, c, val) => {
        if (st.busy) return;
        st.busy = true;
        try {
          const updated = sess.is_local
            ? localSudoku.move(sess.id, r, c, val, Math.max(1, st.elapsed))
            : await api.sudokuMove(sess.id, { row: r, col: c, value: val, elapsed_seconds: Math.max(1, st.elapsed) });
          st.session = updated;
          if (updated.completed) {
            st.wrongCell = null;
            st.selectedCell = null;
            st.highlightNum = 0;
            st.lastPlacedCell = { r, c };
            st.waveCells = updated.wave_cells || [];
            tryVibrate([20, 40, 40]);
            sfx.playFanfare();
            launchConfetti();
            const stageTxt = updated.mission_stage ? `${updated.mission_stage.stage}단계 클리어! ` : "완료! ";
            ctx.toast(`${stageTxt}⏱ ${formatClock(updated.elapsed_seconds || st.elapsed)} (+${updated.score}점)`, "ok");
            if (sess.is_local) syncSoloCompletion(updated);
          } else if (updated.shield_blocked) {
            st.wrongCell = null;
            st.waveCells = [];
            tryVibrate(20);
            sfx.playCheck();
            ctx.toast(updated.reject_reason || "🛡️ 실수 방어막 발동!", "ok");
          } else if (updated.last_move_correct === false) {
            st.wrongCell = { r, c };
            st.lastPlacedCell = null;
            st.waveCells = [];
            tryVibrate([30, 35, 30]);
            sfx.playError();
            ctx.toast(updated.reject_reason || "오답입니다!", "err");
          } else {
            st.wrongCell = null;
            st.lastPlacedCell = val > 0 ? { r, c } : null;
            st.waveCells = updated.wave_cells || [];
            if (val > 0) {
              st.selectedCell = null;
              st.highlightNum = 0;
            }
            if (st.waveCells.length) {
              tryVibrate([15, 25, 25]);
              sfx.playCheck();
            } else {
              tryVibrate(12);
              sfx.playSudokuPop();
            }
            announceRewards(updated, ctx);
          }
          renderSudokuView(root, ctx);
        } catch (e) {
          sfx.playError();
          ctx.toast(e.message, "err");
        } finally {
          st.busy = false;
        }
      });

      body.querySelectorAll("[data-useitem]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          if (st.busy) return;
          const itype = btn.dataset.useitem;
          st.busy = true;
          try {
            const updated = sess.is_local
              ? localSudoku.useItem(
                  sess.id,
                  itype,
                  st.selectedCell ? st.selectedCell.r : null,
                  st.selectedCell ? st.selectedCell.c : null,
                  Math.max(1, st.elapsed)
                )
              : await api.sudokuUseItem(sess.id, {
                  item_type: itype,
                  row: st.selectedCell ? st.selectedCell.r : null,
                  col: st.selectedCell ? st.selectedCell.c : null,
                  elapsed_seconds: Math.max(1, st.elapsed),
                });
            st.session = updated;
            if (itype === "time_freeze" && (updated.freeze_remaining_sec || 0) > 0) {
              st.soloFreezeUntil = Date.now() + Number(updated.freeze_remaining_sec) * 1000;
            }
            if (updated.completed) {
              sfx.playFanfare();
              launchConfetti();
              ctx.toast(`완료! ⏱ ${formatClock(updated.elapsed_seconds || st.elapsed)} (+${updated.score}점)`, "ok");
              if (sess.is_local) syncSoloCompletion(updated);
            } else {
              sfx.playCheck();
              ctx.toast(updated.item_used_message || "아이템을 사용했습니다!", "ok");
            }
            renderSudokuView(root, ctx);
          } catch (e) {
            sfx.playError();
            ctx.toast(e.message, "err");
          } finally {
            st.busy = false;
          }
        });
      });

      const hintBtn = body.querySelector("#btnSdkHint");
      if (hintBtn) {
        hintBtn.addEventListener("click", async () => {
          if (st.busy) return;
          const curMax = sess.max_hints ?? 3;
          const curLeft = sess.hints_remaining ?? Math.max(0, curMax - (sess.hints_used || 0));
          if (curLeft <= 0) {
            sfx.playError();
            ctx.toast(`힌트는 한 판에 최대 ${curMax}회까지만 사용할 수 있습니다.`, "err");
            return;
          }
          st.busy = true;
          try {
            const prevBoard = (sess.current || []).map((row) => row.slice());
            st.session = sess.is_local
              ? localSudoku.hint(
                  sess.id,
                  st.selectedCell ? st.selectedCell.r : null,
                  st.selectedCell ? st.selectedCell.c : null
                )
              : await api.sudokuHint(
                  sess.id,
                  st.selectedCell ? st.selectedCell.r : null,
                  st.selectedCell ? st.selectedCell.c : null
                );
            st.selectedCell = null;
            st.highlightNum = 0;
            if (!st.hintedCells) st.hintedCells = new Set();
            const nextBoard = st.session.current || [];
            for (let r = 0; r < 9; r++) {
              for (let c = 0; c < 9; c++) {
                if ((prevBoard[r]?.[c] || 0) === 0 && (nextBoard[r]?.[c] || 0) > 0) {
                  st.hintedCells.add(`${r}-${c}`);
                }
              }
            }
            if (st.session.completed) {
              sfx.playFanfare();
              launchConfetti();
              ctx.toast(`완료! ⏱ ${formatClock(st.session.elapsed_seconds || st.elapsed)} (+${st.session.score}점)`, "ok");
              if (sess.is_local) syncSoloCompletion(st.session);
            } else {
              sfx.playCheck();
              const nextLeft = st.session.hints_remaining ?? Math.max(0, (st.session.max_hints ?? 3) - (st.session.hints_used || 0));
              ctx.toast(
                nextLeft > 0
                  ? `💡 힌트 적용! (남은 힌트 ${nextLeft}회)`
                  : "💡 마지막 힌트를 사용했습니다! (남은 힌트 0회)",
                nextLeft > 0 ? "ok" : ""
              );
            }
            renderSudokuView(root, ctx);
          } catch (e) {
            sfx.playError();
            ctx.toast(e.message, "err");
          }
          finally { st.busy = false; }
        });
      }
    }
    return;
  }

  // --- 친구와 대결 (실시간 멀티플레이 · 최대 5명) ---
  const room = st.room;
  if (!room) {
    const selDuelDiff = st.duelCreateDiff || "medium";
    body.innerHTML = `
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">⚔️ 스도쿠 친구와 실시간 대결</h3>
          <span class="badge b-pink">최대 5명</span>
        </div>
        <p class="muted small" style="margin-top:0;">최대 5명이 같은 유일해 스도쿠를 누가 먼저 완성하는지 겨룹니다. 3회 실수까지는 경고, 4회 실수부터 기존 숫자 1개가 20초간 가려지며 아이디별 최단 시간이 기록됩니다.</p>
        <label class="label">대결방 난이도 선택</label>
        <div class="grid-2" style="margin-bottom:10px;">
          ${DIFF_META.map(
            (dm) => `
            <button class="lucky-tile ${selDuelDiff === dm.key ? "tile-active" : ""}" data-dueldiff="${dm.key}">
              <div class="t-ico">${dm.ico}</div>
              <div class="t-name">${dm.name}</div>
              <div class="t-desc">${dm.desc}</div>
            </button>`
          ).join("")}
        </div>
        <button class="btn btn-primary btn-block" id="btnCreateDuel">
          ⚔️ [${DIFF_LABEL[selDuelDiff]}] 스도쿠 대결방 만들기 (최대 5명)
        </button>
      </div>
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">🟢 열려 있는 스도쿠 대결방</h3>
          <button class="btn btn-sm" id="btnRefreshSdkRooms">↻ 새로고침</button>
        </div>
        <div id="openSdkRoomsBox"><div class="muted small">열려 있는 방을 불러오는 중...</div></div>
      </div>
      <div class="card">
        <h3 class="card-title">🔢 방 번호(숫자)로 참가</h3>
        <div class="row" style="margin-top:8px;">
          <input id="duelJoinCode" class="input" inputmode="numeric" style="flex:1; font-weight:800; letter-spacing:2px;" placeholder="방 번호 숫자 4자리 입력" />
          <button class="btn btn-cyan" id="btnJoinDuel">입장</button>
        </div>
      </div>
    `;
    body.querySelectorAll("[data-dueldiff]").forEach((btn) => {
      btn.addEventListener("click", () => {
        st.duelCreateDiff = btn.dataset.dueldiff;
        sfx.playClick();
        renderSudokuView(root, ctx);
      });
    });
    const loadSdkRooms = async () => {
      const box = body.querySelector("#openSdkRoomsBox");
      if (!box) return;
      try {
        const res = await api.sudokuRoomList();
        const rooms = res.rooms || [];
        if (!rooms.length) {
          box.innerHTML = `<div class="muted small">열려 있는 스도쿠 대결방이 없습니다.</div>`;
          return;
        }
        box.innerHTML = rooms
          .map(
            (rm) => `
          <div class="list-item">
            <div class="row" style="gap:10px;">
              <span class="room-num-pill">${esc(rm.room_code)}</span>
              <div>
                <strong>스도쿠 대결 (${DIFF_LABEL[rm.difficulty] || esc(rm.difficulty.toUpperCase())})</strong>
                <div class="small muted">방장 ${esc(rm.host_nickname || "유저")} · ${rm.player_count}/${rm.max_players || 5}명</div>
              </div>
            </div>
            ${rm.can_join ? `<button class="btn btn-green btn-sm" data-quick-sjoin="${esc(rm.room_code)}">바로 입장</button>` : `<span class="badge b-amber">${rm.status === "playing" ? "진행 중" : "만원"}</span>`}
          </div>`
          )
          .join("");
        box.querySelectorAll("[data-quick-sjoin]").forEach((btn) => {
          btn.addEventListener("click", async () => {
            try {
              const joined = await api.sudokuRoomJoin(btn.dataset.quickSjoin);
              enterSudokuRoom(joined, root, ctx);
            } catch (e) { ctx.toast(e.message, "err"); }
          });
        });
      } catch (e) { box.innerHTML = `<div class="muted small">${esc(e.message)}</div>`; }
    };
    loadSdkRooms();
    body.querySelector("#btnRefreshSdkRooms").addEventListener("click", loadSdkRooms);
    body.querySelector("#btnCreateDuel").addEventListener("click", async () => {
      try {
        const rm = await api.sudokuRoomCreate(selDuelDiff);
        enterSudokuRoom(rm, root, ctx);
      } catch (e) { ctx.toast(e.message, "err"); }
    });
    body.querySelector("#btnJoinDuel").addEventListener("click", async () => {
      const code = body.querySelector("#duelJoinCode").value.trim();
      if (!code) return ctx.toast("방 코드를 입력하세요.", "err");
      try {
        const rm = await api.sudokuRoomJoin(code);
        enterSudokuRoom(rm, root, ctx);
      } catch (e) { ctx.toast(e.message, "err"); }
    });
    return;
  }

  const isHost = room.host_id === ctx.user?.id;
  const invLink = buildInviteLink("sudoku", room.room_code);
  const duelHidden = room.hidden_cells || [];
  const winnerObj = room.participants.find((x) => x.user_id === room.winner_id) || null;
  const currentDuelSec =
    room.status === "playing"
      ? st.duelStartedAt
        ? Math.max(0, Math.floor((Date.now() - st.duelStartedAt) / 1000))
        : Number(room.elapsed_seconds || 0)
      : winnerObj
      ? Number(winnerObj.elapsed_seconds || 0)
      : 0;

  body.innerHTML = `
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">⚔️ 대결방 #${esc(room.room_code)}</h3>
        <button class="btn btn-sm" id="btnLeaveDuel">← 처음으로</button>
      </div>
      <div class="row" style="margin-bottom:8px;">
        <span class="badge b-cyan">${room.status === "waiting" ? "대기 중" : room.status === "playing" ? "진행 중" : "종료"}</span>
        <span class="badge b-purple">${room.participants.length} / ${room.max_players || 5}명</span>
        <span class="badge b-amber">${DIFF_LABEL[room.difficulty] || esc(room.difficulty.toUpperCase())}</span>
        ${
          room.status !== "waiting"
            ? `<span class="badge b-green" id="duelTimerBadge">⏱ ${formatClock(currentDuelSec)}</span>`
            : ""
        }
        ${duelHidden.length ? `<span class="badge b-red">🙈 내 가림 ${duelHidden.length}칸</span>` : ""}
        <button class="btn btn-sm btn-cyan" id="btnCopyDuelLink">🔗 초대 링크</button>
      </div>
      <div id="duelParticipantsBox">
      ${renderDuelParticipantsHtml(room)}
      </div>
      ${
        room.status === "waiting" && isHost
          ? `<div style="margin-top:10px;">
               <div class="small muted" style="margin-bottom:6px;">난이도 변경 (시작 전 언제든 변경 가능)</div>
               <div class="row" style="margin-bottom:8px;">
                 ${["easy", "medium", "hard", "expert"]
                   .map(
                     (d) =>
                       `<button class="btn btn-sm ${room.difficulty === d ? "btn-primary" : ""}" data-roomdiff="${d}">${DIFF_LABEL[d]}</button>`
                   )
                   .join("")}
               </div>
               <button class="btn btn-green btn-block" id="btnStartDuel">⚡ [${DIFF_LABEL[room.difficulty] || room.difficulty}] 지금 바로 강제 시작 (${room.participants.length}명)</button>
               <div class="small muted" style="margin-top:4px;">※ 방장은 인원이 다 모이지 않거나 준비하지 않아도 바로 시작할 수 있습니다.</div>
             </div>`
          : ""
      }
      ${
        room.status === "finished"
          ? `<div class="card theme-gold" style="margin-top:8px; text-align:center;">
               <div style="font-weight:900; font-size:17px;">🏆 우승자: ${esc(winnerObj?.nickname || "무승부")}</div>
               ${winnerObj?.elapsed_seconds ? `<div class="small stat-green" style="font-weight:800; margin-top:4px;">⏱ 우승 클리어 시간: ${formatKoreanTime(winnerObj.elapsed_seconds)} (${formatClock(winnerObj.elapsed_seconds)})</div>` : ""}
             </div>`
          : ""
      }
    </div>
    ${
      room.status === "playing"
        ? `<div class="card">
             ${render3dAngleBar(st.angle3d || "classic", getSdkSkin(st))}
             ${renderBoardZoomBar(ensureZoomState(st), "스도쿠 확대/축소")}
             ${wrapBoardZoomViewport(
               renderSudokuGrid(room.puzzle, room.my_board, st.selectedCell, st.wrongCell, duelHidden, room.special_cells || [], null, st.highlightNum, st.angle3d || "classic", st.lastPlacedCell, getSdkSkin(st), []),
               ensureZoomState(st)
             )}
             ${renderNumpad(room.my_board)}
             ${renderItemPanel(room)}
           </div>`
        : ""
    }
  `;

  body.querySelector("#btnCopyDuelLink").addEventListener("click", async () => {
    await shareOrCopyLink("SUDOKU 대결", invLink, () =>
      ctx.toast(`초대 링크 복사됨: ${invLink}`, "ok")
    );
  });
  body.querySelector("#btnLeaveDuel").addEventListener("click", async () => {
    await api.sudokuRoomLeave(room.room_code).catch(() => {});
    if (st.wsClose) st.wsClose();
    if (st.hideTimer) clearInterval(st.hideTimer);
    if (st.duelClockTimer) clearInterval(st.duelClockTimer);
    st.wsClose = null;
    st.hideTimer = null;
    st.duelClockTimer = null;
    st.room = null;
    renderSudokuView(root, ctx);
  });
  body.querySelectorAll("[data-roomdiff]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const nextDiff = btn.dataset.roomdiff;
      if (nextDiff === room.difficulty) return;
      try {
        st.room = await api.sudokuRoomDifficulty(room.room_code, nextDiff);
        sfx.playClick();
        ctx.toast(`대결방 난이도를 '${DIFF_LABEL[nextDiff]}'으로 변경했습니다!`, "ok");
        renderSudokuView(root, ctx);
      } catch (e) { ctx.toast(e.message, "err"); }
    });
  });

  const btnStart = body.querySelector("#btnStartDuel");
  if (btnStart) {
    btnStart.addEventListener("click", async () => {
      try {
        st.duelStartedAt = Date.now();
        st.room = await api.sudokuRoomStart(room.room_code);
        sfx.playDraw();
        renderSudokuView(root, ctx);
      } catch (e) { ctx.toast(e.message, "err"); }
    });
  }
  if (room.status === "playing") {
    bind3dControls(body, st);
    bindBoardZoom(body, st);
    startDuelClock(st, room);
    startHiddenPenaltyTicker(st, duelHidden, room.server_time, async () => {
      try {
        if (!st.room || st.room.room_code !== room.room_code) return;
        st.room = await api.sudokuRoomState(room.room_code);
        if (ctx.state.tab === "sudoku" && st.sub === "duel") renderSudokuView(root, ctx);
      } catch (_) {}
    });

    bindGridAndNumpad(body, room.puzzle, st, async (r, c, val) => {
      if (st.busy) return;
      st.busy = true;
      try {
        const duelSec = Math.max(1, Math.floor((Date.now() - (st.duelStartedAt || Date.now())) / 1000));
        const updated = await api.sudokuRoomMove(room.room_code, { row: r, col: c, value: val, elapsed_seconds: duelSec });
        st.room = updated;
        if (updated.status === "finished") {
          st.wrongCell = null;
          st.selectedCell = null;
          st.highlightNum = 0;
          sfx.playFanfare();
          launchConfetti();
        } else if (updated.shield_blocked) {
          st.wrongCell = null;
          sfx.playCheck();
          ctx.toast(updated.reject_reason || "🛡️ 실수 방어막 발동!", "ok");
        } else if (updated.last_move_correct === false) {
          st.wrongCell = { r, c };
          sfx.playError();
          ctx.toast(updated.reject_reason || "오답입니다!", "err");
        } else {
          st.wrongCell = null;
          if (val > 0) {
            st.selectedCell = null;
            st.highlightNum = 0;
          }
          sfx.playSudokuPop();
          announceRewards(updated, ctx);
        }
        renderSudokuView(root, ctx);
      } catch (e) {
        sfx.playError();
        ctx.toast(e.message, "err");
      } finally {
        st.busy = false;
      }
    });

    body.querySelectorAll("[data-useitem]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (st.busy) return;
        const itype = btn.dataset.useitem;
        st.busy = true;
        try {
          const duelSec = Math.max(1, Math.floor((Date.now() - (st.duelStartedAt || Date.now())) / 1000));
          const updated = await api.sudokuRoomUseItem(room.room_code, {
            item_type: itype,
            row: st.selectedCell ? st.selectedCell.r : null,
            col: st.selectedCell ? st.selectedCell.c : null,
            elapsed_seconds: duelSec,
          });
          st.room = updated;
          if (itype === "time_freeze" && (updated.freeze_remaining_sec || 0) > 0) {
            st.duelFreezeUntil = Date.now() + Number(updated.freeze_remaining_sec) * 1000;
          }
          if (updated.status === "finished") {
            sfx.playFanfare();
            launchConfetti();
          } else {
            sfx.playCheck();
            ctx.toast(updated.item_used_message || "아이템을 사용했습니다!", "ok");
          }
          renderSudokuView(root, ctx);
        } catch (e) {
          sfx.playError();
          ctx.toast(e.message, "err");
        } finally {
          st.busy = false;
        }
      });
    });
  }
}

function renderDuelParticipantsHtml(room) {
  return (room.participants || [])
    .map(
      (p) => `
        <div class="list-item">
          <div>${esc(p.avatar_emoji)} <strong>${esc(p.nickname)}</strong> ${p.is_host ? '<span class="badge b-amber">방장</span>' : ""}</div>
          <div class="row">
            ${p.hidden_count ? `<span class="badge b-red">🙈 ${p.hidden_count}칸</span>` : ""}
            <span class="badge ${(p.mistakes || 0) >= 3 ? "b-red" : "b-amber"}">실수 ${p.mistakes || 0}회</span>
            ${p.elapsed_seconds > 0 ? `<span class="badge b-purple">⏱ ${formatClock(p.elapsed_seconds)}</span>` : ""}
            <span class="badge ${p.finished ? "b-green" : "b-cyan"}">${p.progress}%</span>
          </div>
        </div>`
    )
    .join("");
}

export function enterSudokuRoom(rm, root, ctx) {
  const st = ctx.state.sudoku;
  if (st.wsClose) st.wsClose();
  st.room = rm;
  st.sub = "duel";
  st.duelStartedAt = rm.status === "playing" ? Date.now() - Number(rm.elapsed_seconds || 0) * 1000 : 0;
  st.wsClose = connectRoomWS("sudoku", rm.room_code, async (msg) => {
    if (msg?.type === "snapshot") return;
    try {
      const fresh = await api.sudokuRoomState(rm.room_code);
      if (fresh.status === "closed") {
        if (st.wsClose) st.wsClose();
        if (st.hideTimer) clearInterval(st.hideTimer);
        if (st.duelClockTimer) clearInterval(st.duelClockTimer);
        st.wsClose = null;
        st.hideTimer = null;
        st.duelClockTimer = null;
        st.room = null;
        ctx.toast("방장이 방을 닫아 목록으로 이동했습니다.");
        if (ctx.state.tab === "sudoku") renderSudokuView(root, ctx);
        return;
      }
      const prevStatus = st.room?.status;
      if (prevStatus !== "playing" && fresh.status === "playing") {
        st.duelStartedAt = Date.now() - Number(fresh.elapsed_seconds || 0) * 1000;
      }
      st.room = fresh;
      if (ctx.state.tab !== "sudoku") return;
      // 게임 진행 중에는 상대 진행률 갱신만으로 내 스도쿠 보드 선택/입력이 끊기지 않도록 참가자 영역만 부분 갱신!
      if (prevStatus === "playing" && fresh.status === "playing") {
        const pBox = root.querySelector("#duelParticipantsBox");
        if (pBox) {
          pBox.innerHTML = renderDuelParticipantsHtml(fresh);
          return;
        }
      }
      renderSudokuView(root, ctx);
    } catch (_) {}
  });
  renderSudokuView(root, ctx);
}

function renderSudokuGrid(
  puzzle,
  current,
  sel,
  wrongCell = null,
  hiddenCells = [],
  specialCells = [],
  hintedCells = null,
  highlightNum = 0,
  angle3d = "classic",
  lastPlaced = null,
  skin3d = "clay",
  waveCells = []
) {
  const hiddenMap = new Map();
  for (const h of hiddenCells || []) {
    hiddenMap.set(`${h.row}-${h.col}`, h.remaining_sec ?? 20);
  }
  const specialMap = new Map();
  for (const sp of specialCells || []) {
    specialMap.set(`${sp.row}-${sp.col}`, sp);
  }
  const waveMap = new Map();
  for (const w of waveCells || []) {
    waveMap.set(`${w.r}-${w.c}`, w.delay ?? 0);
  }
  const selVal = !sel && highlightNum > 0 ? highlightNum : 0;
  let html = `<div class="sdk-3d-scene angle-${angle3d || "classic"} skin-${skin3d || "clay"}"><div class="sudoku-board-frame sdk-3d-board"><div class="sdk-3d-light-sheen"></div><div class="sudoku-grid">`;
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const key = `${r}-${c}`;
      const isHidden = hiddenMap.has(key) || current[r][c] === -1 || puzzle[r][c] === -1;
      const fixed = puzzle[r][c] !== 0;
      const val = current[r][c];
      const sp = !fixed && val === 0 ? specialMap.get(key) : null;
      const boxAlt = (Math.floor(r / 3) + Math.floor(c / 3)) % 2 === 1;
      const isSelected = !isHidden && sel && sel.r === r && sel.c === c;
      const isPeer =
        !isHidden &&
        !isSelected &&
        sel &&
        (sel.r === r ||
          sel.c === c ||
          (Math.floor(sel.r / 3) === Math.floor(r / 3) && Math.floor(sel.c / 3) === Math.floor(c / 3)));
      const isSameNum = !isHidden && !isSelected && selVal > 0 && val === selVal;
      const isHinted = !fixed && val > 0 && hintedCells && hintedCells.has(key);
      const isPop = lastPlaced && lastPlaced.r === r && lastPlaced.c === c && val > 0;
      const hasWave = waveMap.has(key);
      const waveStyle = hasWave ? ` style="--wave-delay:${waveMap.get(key)};"` : "";
      const cls = [
        "sdk-cell",
        boxAlt ? "box-alt" : "",
        fixed ? "fixed" : val > 0 ? "editable filled-3d" : "editable empty-3d",
        isHinted ? "hinted" : "",
        isHidden ? "hidden-penalty" : "",
        sp?.kind === "chance" ? "cell-chance" : "",
        sp?.kind === "quest" ? "cell-quest" : "",
        c === 2 || c === 5 ? "b-right" : "",
        r === 2 || r === 5 ? "b-bottom" : "",
        isPeer ? "peer" : "",
        isSameNum ? "same-num" : "",
        isSelected ? "selected" : "",
        isPop ? "pop-3d" : "",
        hasWave ? "wave-3d" : "",
        wrongCell && wrongCell.r === r && wrongCell.c === c ? "wrong-flash" : "",
      ]
        .filter(Boolean)
        .join(" ");
      let inner = "";
      if (isHidden) {
        inner = `<span class="hide-ico">🙈</span><span class="hide-sec" data-hide-cell="${key}">${hiddenMap.get(key) ?? 20}s</span>`;
      } else {
        const tag =
          sp?.kind === "chance"
            ? `<span class="cell-tag tag-chance" title="찬스 칸! 맞추면 랜덤 아이템 획득">🎁</span>`
            : sp?.kind === "quest"
            ? `<span class="cell-tag tag-quest" title="미션 칸! ${sp.tries_left}회 안에 맞추면 히든 해제 획득">🎯${sp.tries_left}</span>`
            : "";
        inner = `${tag}<span class="sdk-num-face">${val > 0 ? String(val) : ""}</span>`;
      }
      html += `<div class="${cls}"${waveStyle} data-r="${r}" data-c="${c}" data-val="${isHidden ? 0 : val > 0 ? val : 0}">${inner}</div>`;
    }
  }
  return html + `</div></div></div>`;
}

function renderNumpad(current = null) {
  const counts = {};
  if (current) {
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        const v = current[r]?.[c];
        if (v >= 1 && v <= 9) counts[v] = (counts[v] || 0) + 1;
      }
    }
  }
  return `
    <div class="sdk-numpad">
      ${[1, 2, 3, 4, 5, 6, 7, 8, 9]
        .map((n) => {
          const rem = Math.max(0, 9 - (counts[n] || 0));
          return `<button class="btn sdk-num-btn ${current && rem === 0 ? "num-done" : ""}" data-num="${n}">
            <span>${n}</span>
            ${current ? `<span class="sdk-num-rem">${rem > 0 ? rem : "✓"}</span>` : ""}
          </button>`;
        })
        .join("")}
      <button class="btn btn-danger sdk-num-btn" data-num="0">지움</button>
    </div>`;
}

function bindGridAndNumpad(container, puzzle, st, onMove) {
  const cells = Array.from(container.querySelectorAll(".sdk-cell"));
  const applyHighlights = (selCell, numToHighlight) => {
    cells.forEach((el) => {
      el.classList.remove("selected", "peer", "same-num");
      if (el.classList.contains("hidden-penalty")) return;
      const r = Number(el.dataset.r);
      const c = Number(el.dataset.c);
      const v = Number(el.dataset.val || 0);
      if (selCell && selCell.r === r && selCell.c === c) {
        el.classList.add("selected");
      } else {
        if (
          selCell &&
          (selCell.r === r ||
            selCell.c === c ||
            (Math.floor(selCell.r / 3) === Math.floor(r / 3) && Math.floor(selCell.c / 3) === Math.floor(c / 3)))
        ) {
          el.classList.add("peer");
        }
        if (numToHighlight > 0 && v === numToHighlight) {
          el.classList.add("same-num");
        }
      }
    });
  };

  cells.forEach((cell) => {
    cell.addEventListener("click", () => {
      if (cell.classList.contains("hidden-penalty")) return;
      const r = Number(cell.dataset.r);
      const c = Number(cell.dataset.c);
      const v = Number(cell.dataset.val || 0);
      if (puzzle[r][c] !== 0) {
        st.selectedCell = null;
        st.highlightNum = v;
        applyHighlights(null, v);
        return;
      }
      st.selectedCell = { r, c };
      st.highlightNum = 0;
      sfx.playClick();
      applyHighlights(st.selectedCell, 0);
    });
  });
  const triggerMove = (val) => {
    if (!st.selectedCell) return;
    const targetEl = container.querySelector(`.sdk-cell[data-r="${st.selectedCell.r}"][data-c="${st.selectedCell.c}"]`);
    if (targetEl && !targetEl.classList.contains("hidden-penalty")) {
      targetEl.classList.add("pending-val");
      const tagEl = targetEl.querySelector(".cell-tag");
      const tagHtml = tagEl ? tagEl.outerHTML : "";
      targetEl.innerHTML = `${tagHtml}${val > 0 ? String(val) : ""}`;
    }
    onMove(st.selectedCell.r, st.selectedCell.c, val);
  };

  container.querySelectorAll("[data-num]").forEach((btn) => {
    btn.addEventListener("click", () => {
      triggerMove(Number(btn.dataset.num));
    });
  });

  if (st.keyHandler) {
    window.removeEventListener("keydown", st.keyHandler);
  }
  st.keyHandler = (ev) => {
    if (!st.selectedCell) return;
    if (["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) return;
    if (ev.key >= "1" && ev.key <= "9") {
      ev.preventDefault();
      triggerMove(Number(ev.key));
    } else if (ev.key === "Backspace" || ev.key === "Delete" || ev.key === "0") {
      ev.preventDefault();
      triggerMove(0);
    }
  };
  window.addEventListener("keydown", st.keyHandler);
}
