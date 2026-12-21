/**
 * 공통 게임 보드 확대/축소 & 드래그 이동 컨트롤러 (스도쿠 · 오목 · 빙고 공용).
 * - 스마트폰 두 손가락 핀치 줌(Pinch-to-Zoom: 85% ~ 280%)
 * - 확대 상태에서 한 손가락 드래그로 보드 구석구석 이동(Pan) + 짧은 탭은 정확한 칸 선택 유지
 * - 드래그 직후 오클릭(실수 착수/숫자 입력) 완벽 차단
 * - 상단 미니 줌 컨트롤 바 (➖ / 100% / ➕ / ↺ 초기화) 및 PC Ctrl+마우스휠 지원
 */
import { sfx } from "./sound.js?v=26";

const MIN_SCALE = 0.85;
const MAX_SCALE = 2.8;
const STEP_SCALE = 0.25;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

export function ensureZoomState(holder) {
  if (!holder.zoom || typeof holder.zoom !== "object") {
    holder.zoom = { scale: 1, tx: 0, ty: 0 };
  }
  return holder.zoom;
}

export function resetZoomState(holder) {
  holder.zoom = { scale: 1, tx: 0, ty: 0 };
  return holder.zoom;
}

function clampPan(z, vw, vh) {
  if (z.scale <= 1.01) {
    z.tx = 0;
    z.ty = 0;
    return;
  }
  const maxX = ((z.scale - 1) * Math.max(220, vw)) * 0.58;
  const maxY = ((z.scale - 1) * Math.max(220, vh)) * 0.58;
  z.tx = clamp(z.tx, -maxX, maxX);
  z.ty = clamp(z.ty, -maxY, maxY);
}

export function renderBoardZoomBar(zoomObj, label = "화면 크기") {
  const pct = Math.round(((zoomObj?.scale || 1) + Number.EPSILON) * 100);
  const isZoomed = Math.abs(pct - 100) >= 3;
  return `
    <div class="board-zoom-bar" data-zoom-bar="1">
      <span class="zoom-bar-hint">🤏 ${label} <small>(두 손가락 확대·이동)</small></span>
      <div class="zoom-bar-btns">
        <button type="button" class="zoom-pill-btn" data-zoom-act="out" title="축소">➖</button>
        <button type="button" class="zoom-pill-pct ${isZoomed ? "active" : ""}" data-zoom-act="reset" title="100% 기본 크기로 초기화">${pct}%</button>
        <button type="button" class="zoom-pill-btn" data-zoom-act="in" title="확대">➕</button>
      </div>
    </div>
  `;
}

export function wrapBoardZoomViewport(boardHtml, zoomObj) {
  const s = Number(zoomObj?.scale || 1);
  const tx = Number(zoomObj?.tx || 0);
  const ty = Number(zoomObj?.ty || 0);
  const zoomedCls = s > 1.03 ? "is-zoomed" : s < 0.97 ? "is-shrunk" : "";
  const style = `transform: translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${s.toFixed(3)});`;
  return `
    <div class="board-zoom-viewport ${zoomedCls}" data-zoom-viewport="1">
      <div class="board-zoom-content" data-zoom-content="1" style="${style}">
        ${boardHtml}
      </div>
    </div>
  `;
}

export function bindBoardZoom(rootEl, stateHolder, onZoomChanged = null) {
  if (!rootEl || !stateHolder) return;
  const z = ensureZoomState(stateHolder);
  const viewport = rootEl.querySelector('[data-zoom-viewport="1"]');
  const content = rootEl.querySelector('[data-zoom-content="1"]');
  const pctBtn = rootEl.querySelector('[data-zoom-act="reset"]');
  if (!viewport || !content) return;

  let suppressNextClick = false;
  let suppressTimer = null;

  const markSuppressedClick = () => {
    suppressNextClick = true;
    if (suppressTimer) clearTimeout(suppressTimer);
    suppressTimer = setTimeout(() => {
      suppressNextClick = false;
    }, 320);
  };

  const applyTransform = (animate = false) => {
    const vw = viewport.clientWidth || 340;
    const vh = viewport.clientHeight || 340;
    z.scale = clamp(z.scale, MIN_SCALE, MAX_SCALE);
    if (Math.abs(z.scale - 1) < 0.025) {
      z.scale = 1;
    }
    clampPan(z, vw, vh);
    content.style.transition = animate ? "transform 0.18s cubic-bezier(.22, 1, .36, 1)" : "none";
    content.style.transform = `translate3d(${z.tx.toFixed(1)}px, ${z.ty.toFixed(1)}px, 0) scale(${z.scale.toFixed(3)})`;
    viewport.classList.toggle("is-zoomed", z.scale > 1.03);
    viewport.classList.toggle("is-shrunk", z.scale < 0.97);
    if (pctBtn) {
      const pct = Math.round(z.scale * 100);
      pctBtn.textContent = `${pct}%`;
      pctBtn.classList.toggle("active", Math.abs(pct - 100) >= 3);
    }
    if (onZoomChanged) onZoomChanged(z);
  };

  // 드래그 패닝 또는 핀치 직후 발생하는 의도치 않은 칸 클릭 방지 (Capture 단계)
  viewport.addEventListener(
    "click",
    (ev) => {
      if (suppressNextClick) {
        ev.preventDefault();
        ev.stopPropagation();
        suppressNextClick = false;
      }
    },
    true
  );

  // 상단 ➖ / 100% / ➕ 버튼 바인딩
  rootEl.querySelectorAll("[data-zoom-act]").forEach((btn) => {
    btn.addEventListener("click", (ev) => {
      ev.preventDefault();
      const act = btn.dataset.zoomAct;
      if (act === "in") {
        z.scale = clamp(Math.round((z.scale + STEP_SCALE) * 100) / 100, MIN_SCALE, MAX_SCALE);
      } else if (act === "out") {
        z.scale = clamp(Math.round((z.scale - STEP_SCALE) * 100) / 100, MIN_SCALE, MAX_SCALE);
      } else {
        z.scale = 1;
        z.tx = 0;
        z.ty = 0;
      }
      sfx.playClick();
      applyTransform(true);
    });
  });

  // --- 모바일 터치: 두 손가락 핀치 줌 & 확대 상태 한 손가락 패닝 ---
  let mode = "idle"; // idle | pinch | pan
  let pinchStartDist = 0;
  let pinchStartScale = 1;
  let pinchStartTx = 0;
  let pinchStartTy = 0;
  let pinchMidX = 0;
  let pinchMidY = 0;

  let panStartX = 0;
  let panStartY = 0;
  let panBaseTx = 0;
  let panBaseTy = 0;
  let panMoved = false;

  const getTouchDist = (t0, t1) => Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);

  viewport.addEventListener(
    "touchstart",
    (ev) => {
      if (ev.touches.length >= 2) {
        ev.preventDefault();
        mode = "pinch";
        const t0 = ev.touches[0];
        const t1 = ev.touches[1];
        pinchStartDist = Math.max(12, getTouchDist(t0, t1));
        pinchStartScale = z.scale;
        pinchStartTx = z.tx;
        pinchStartTy = z.ty;
        const rect = viewport.getBoundingClientRect();
        pinchMidX = (t0.clientX + t1.clientX) / 2 - (rect.left + rect.width / 2);
        pinchMidY = (t0.clientY + t1.clientY) / 2 - (rect.top + rect.height / 2);
        markSuppressedClick();
      } else if (ev.touches.length === 1 && z.scale > 1.03) {
        mode = "pan";
        panStartX = ev.touches[0].clientX;
        panStartY = ev.touches[0].clientY;
        panBaseTx = z.tx;
        panBaseTy = z.ty;
        panMoved = false;
      } else {
        mode = "idle";
      }
    },
    { passive: false }
  );

  viewport.addEventListener(
    "touchmove",
    (ev) => {
      if (mode === "pinch" && ev.touches.length >= 2) {
        ev.preventDefault();
        const t0 = ev.touches[0];
        const t1 = ev.touches[1];
        const dist = Math.max(12, getTouchDist(t0, t1));
        const nextScale = clamp(pinchStartScale * (dist / pinchStartDist), MIN_SCALE, MAX_SCALE);
        const ratio = nextScale / Math.max(0.1, pinchStartScale);
        const rect = viewport.getBoundingClientRect();
        const curMidX = (t0.clientX + t1.clientX) / 2 - (rect.left + rect.width / 2);
        const curMidY = (t0.clientY + t1.clientY) / 2 - (rect.top + rect.height / 2);
        z.scale = nextScale;
        z.tx = curMidX - (pinchMidX - pinchStartTx) * ratio;
        z.ty = curMidY - (pinchMidY - pinchStartTy) * ratio;
        markSuppressedClick();
        applyTransform(false);
      } else if (mode === "pan" && ev.touches.length === 1 && z.scale > 1.03) {
        const dx = ev.touches[0].clientX - panStartX;
        const dy = ev.touches[0].clientY - panStartY;
        if (!panMoved && Math.hypot(dx, dy) > 8) {
          panMoved = true;
        }
        if (panMoved) {
          ev.preventDefault();
          z.tx = panBaseTx + dx;
          z.ty = panBaseTy + dy;
          markSuppressedClick();
          applyTransform(false);
        }
      }
    },
    { passive: false }
  );

  viewport.addEventListener("touchend", (ev) => {
    if (mode === "pinch") {
      markSuppressedClick();
      if (ev.touches.length === 1 && z.scale > 1.03) {
        mode = "pan";
        panStartX = ev.touches[0].clientX;
        panStartY = ev.touches[0].clientY;
        panBaseTx = z.tx;
        panBaseTy = z.ty;
        panMoved = true;
      } else if (ev.touches.length === 0) {
        mode = "idle";
      }
    } else if (mode === "pan" && ev.touches.length === 0) {
      if (panMoved) markSuppressedClick();
      mode = "idle";
      panMoved = false;
    }
  });

  // --- PC 마우스 지원: Ctrl+휠(또는 확대 상태에서 휠/드래그 패닝) ---
  viewport.addEventListener(
    "wheel",
    (ev) => {
      if (!ev.ctrlKey && !ev.metaKey && z.scale <= 1.03) return;
      ev.preventDefault();
      const delta = ev.deltaY < 0 ? 0.14 : -0.14;
      const prevScale = z.scale;
      const nextScale = clamp(prevScale + delta, MIN_SCALE, MAX_SCALE);
      const rect = viewport.getBoundingClientRect();
      const mx = ev.clientX - (rect.left + rect.width / 2);
      const my = ev.clientY - (rect.top + rect.height / 2);
      const ratio = nextScale / Math.max(0.1, prevScale);
      z.scale = nextScale;
      z.tx = mx - (mx - z.tx) * ratio;
      z.ty = my - (my - z.ty) * ratio;
      applyTransform(false);
    },
    { passive: false }
  );

  let mouseDown = false;
  let mStartX = 0;
  let mStartY = 0;
  let mBaseTx = 0;
  let mBaseTy = 0;
  let mMoved = false;

  viewport.addEventListener("mousedown", (ev) => {
    if (ev.button !== 0 || z.scale <= 1.03) return;
    mouseDown = true;
    mStartX = ev.clientX;
    mStartY = ev.clientY;
    mBaseTx = z.tx;
    mBaseTy = z.ty;
    mMoved = false;
  });

  window.addEventListener("mousemove", (ev) => {
    if (!mouseDown) return;
    const dx = ev.clientX - mStartX;
    const dy = ev.clientY - mStartY;
    if (!mMoved && Math.hypot(dx, dy) > 7) mMoved = true;
    if (mMoved) {
      z.tx = mBaseTx + dx;
      z.ty = mBaseTy + dy;
      markSuppressedClick();
      applyTransform(false);
    }
  });

  window.addEventListener("mouseup", () => {
    if (mouseDown && mMoved) markSuppressedClick();
    mouseDown = false;
    mMoved = false;
  });

  applyTransform(false);
}
