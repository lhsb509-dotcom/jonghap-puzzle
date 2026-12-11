/**
 * 3. FRIENDS LUCKY 탭 (MODULE 2 & 3):
 *    7종 복불복 (룰렛, 제비뽑기, 사다리 타기, 폭탄 돌리기, 랜덤 순서, 랜덤 당첨자, 꽝 뽑기)
 *    + 나만의 복불복(저장/재사용) + 2~20인 실시간 멀티플레이 대기실 + Provably Fair 검증.
 */
import { api, buildInviteLink, connectRoomWS, esc } from "../api.js?v=20";
import { launchConfetti, sfx } from "../sound.js?v=20";

const LUCKY_MENU = [
  { type: "roulette", ico: "🎡", name: "룰렛", desc: "원판 회전 애니메이션 & 랜덤 선정" },
  { type: "draw_lots", ico: "🎴", name: "제비뽑기", desc: "제비 선택 & 뒤집기 공개" },
  { type: "ladder", ico: "🪜", name: "사다리 타기", desc: "랜덤 사다리 경로 이동 & 결과" },
  { type: "bomb", ico: "💣", name: "폭탄 돌리기", desc: "서버 폭발 시간 · 제한시간 전달" },
  { type: "random_order", ico: "🔢", name: "순서 정하기", desc: "참가자 무작위 순위 공개" },
  { type: "random_winner", ico: "🎁", name: "당첨자 뽑기", desc: "당첨 인원 설정 · 중복 방지" },
  { type: "dud_pick", ico: "🃏", name: "꽝 뽑기", desc: "꽝 개수·벌칙/보상 카드 선택" },
  { type: "custom_builder", ico: "🛠️", name: "나만의 복불복", desc: "직접 만들고 저장해 재사용" },
];

export async function renderLuckyView(root, ctx) {
  const st = ctx.state.lucky;
  if (st.room) {
    renderLuckyRoom(root, ctx);
    return;
  }
  if (st.showCustomBuilder) {
    await renderCustomBuilder(root, ctx);
    return;
  }

  root.innerHTML = `
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">🎲 FRIENDS LUCKY (2~20명)</h3>
        <span class="badge b-pink">서버 공정 난수</span>
      </div>
      <div class="lucky-tile-grid">
        ${LUCKY_MENU.map(
          (m) => `
          <button class="lucky-tile" data-ltype="${m.type}">
            <div class="t-ico">${m.ico}</div>
            <div class="t-name">${m.name}</div>
            <div class="t-desc">${m.desc}</div>
          </button>`
        ).join("")}
      </div>
    </div>

    <div class="card">
      <div class="card-head">
        <h3 class="card-title">🟢 열려 있는 복불복 방 (숫자 눌러 바로 입장!)</h3>
        <button class="btn btn-sm" id="btnRefreshLuckyRooms">↻ 새로고침</button>
      </div>
      <div id="openLuckyRoomsBox"><div class="muted small">열려 있는 방을 불러오는 중...</div></div>
    </div>

    <div class="card">
      <h3 class="card-title">🔢 방 번호(숫자)로 직접 참가</h3>
      <div class="row" style="margin-top:8px;">
        <input id="lJoinCode" class="input" inputmode="numeric" style="flex:1; font-weight:800; letter-spacing:2px;" placeholder="방 번호 숫자 4자리 입력" />
        <button class="btn btn-cyan" id="btnJoinLucky">입장</button>
      </div>
    </div>
  `;

  const loadLuckyRooms = async () => {
    const box = root.querySelector("#openLuckyRoomsBox");
    if (!box) return;
    try {
      const res = await api.luckyRooms();
      const rooms = res.rooms || [];
      if (!rooms.length) {
        box.innerHTML = `<div class="muted small">현재 열려 있는 복불복 방이 없습니다. 위에서 게임을 누르면 방이 생성되고 숫자 번호가 여기에 표시됩니다!</div>`;
        return;
      }
      box.innerHTML = rooms
        .map(
          (rm) => `
        <div class="list-item">
          <div class="row" style="gap:10px; flex:1; min-width:0;">
            <span class="room-num-pill">${esc(rm.room_code)}</span>
            <div style="min-width:0;">
              <div style="font-weight:800; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(rm.title)}</div>
              <div class="small muted">${esc(rm.game_label)} · 방장 ${esc(rm.host_nickname || "유저")} · ${rm.player_count}/${rm.max_players}명</div>
            </div>
          </div>
          <button class="btn btn-green btn-sm" data-quick-ljoin="${esc(rm.room_code)}">바로 입장</button>
        </div>`
        )
        .join("");

      box.querySelectorAll("[data-quick-ljoin]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            const joined = await api.luckyJoin(btn.dataset.quickLjoin);
            enterLuckyRoom(joined, root, ctx);
          } catch (e) { ctx.toast(e.message, "err"); }
        });
      });
    } catch (e) {
      box.innerHTML = `<div class="muted small">${esc(e.message)}</div>`;
    }
  };
  loadLuckyRooms();
  root.querySelector("#btnRefreshLuckyRooms").addEventListener("click", loadLuckyRooms);

  root.querySelectorAll("[data-ltype]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const t = btn.dataset.ltype;
      if (t === "custom_builder") {
        st.showCustomBuilder = true;
        renderLuckyView(root, ctx);
        return;
      }
      try {
        const rm = await api.luckyCreate({
          game_type: t,
          settings: {
            participants_names: [],
            outcomes: t === "roulette"
              ? ["커피 쏘기", "간식 당번", "통과!", "치킨 쏘기", "한 번 더"]
              : ["당첨!", "커피 쏘기", "통과", "간식 당번"],
          },
        });
        enterLuckyRoom(rm, root, ctx);
      } catch (e) { ctx.toast(e.message, "err"); }
    });
  });

  root.querySelector("#btnJoinLucky").addEventListener("click", async () => {
    const code = root.querySelector("#lJoinCode").value.trim();
    if (!code) return ctx.toast("방 코드를 입력하세요.", "err");
    try {
      const rm = await api.luckyJoin(code);
      enterLuckyRoom(rm, root, ctx);
    } catch (e) { ctx.toast(e.message, "err"); }
  });
}

export function enterLuckyRoom(rm, root, ctx) {
  const st = ctx.state.lucky;
  if (st.wsClose) st.wsClose();
  if (st.bombTimer) { clearInterval(st.bombTimer); st.bombTimer = null; }
  st.room = rm;
  st.showCustomBuilder = false;

  st.wsClose = connectRoomWS("lucky", rm.room_code, (msg) => {
    if (msg.payload?.closed || msg.payload?.status === "closed") {
      if (st.wsClose) st.wsClose();
      if (st.bombTimer) clearInterval(st.bombTimer);
      st.wsClose = null;
      st.bombTimer = null;
      st.room = null;
      ctx.toast("방장이 방을 닫아 목록으로 이동했습니다.");
      if (ctx.state.tab === "lucky") renderLuckyView(root, ctx);
      return;
    }
    if (msg.payload && msg.payload.room_code) {
      const prevStatus = st.room?.status;
      st.room = msg.payload;
      if (prevStatus !== "finished" && st.room.status === "finished") {
        if (st.room.game_type === "bomb") sfx.playBoom();
        else { sfx.playFanfare(); launchConfetti(); }
      }
      if (ctx.state.tab === "lucky") renderLuckyRoom(root, ctx);
    }
  });
  renderLuckyRoom(root, ctx);
}

function renderLuckyRoom(root, ctx) {
  const st = ctx.state.lucky;
  const r = st.room;
  const isHost = r.host_id === ctx.user?.id;
  const cfg = r.settings || {};
  const g = r.state || {};
  const invLink = buildInviteLink("lucky", r.room_code);
  const themeClass = cfg.theme && cfg.theme !== "neon" ? `theme-${cfg.theme}` : "";

  if (st.bombTimer) { clearInterval(st.bombTimer); st.bombTimer = null; }

  root.innerHTML = `
    <div class="card ${themeClass}">
      <div class="card-head">
        <div>
          <h3 class="card-title">🎲 ${esc(r.title)}</h3>
          <div class="small muted">방 #${esc(r.room_code)} · ${esc(r.game_label)} · 라운드 #${r.round_no}</div>
        </div>
        <div class="row" style="gap:5px;">
          ${isHost && r.status !== "waiting" ? `<button class="btn btn-amber btn-sm" id="btnResetLucky">⚙️ 설정창</button>` : ""}
          <button class="btn btn-sm" id="btnLeaveLucky">← 다른 게임</button>
        </div>
      </div>
      <div class="row">
        <span class="badge ${r.status === "playing" ? "b-green" : r.status === "finished" ? "b-amber" : "b-cyan"}">${r.status === "waiting" ? "설정/대기" : r.status === "playing" ? "진행 중" : "결과 공개"}</span>
        <span class="badge b-purple">접속 ${r.participants.length}명</span>
        <button class="btn btn-sm btn-cyan" id="btnCopyLuckyInv">🔗 친구 초대 링크</button>
      </div>
    </div>

    <!-- 실제 접속 참가자 목록 -->
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">👥 접속 참가자 (${r.participants.length}명)</h3>
        ${!isHost && r.status === "waiting" ? `<button class="btn btn-cyan btn-sm" id="btnReadyLucky">준비 전환</button>` : ""}
      </div>
      ${r.participants
        .map(
          (p) => `
        <div class="list-item">
          <div>${esc(p.avatar_emoji)} <strong>${esc(p.display_name)}</strong> ${p.is_host ? '<span class="badge b-amber">방장</span>' : ""}</div>
          <span class="badge ${p.is_ready ? "b-green" : "b-purple"}">${p.is_ready ? "준비 완료" : "대기 중"}</span>
        </div>`
        )
        .join("")}
    </div>

    <!-- 게임 설정 영역 (방장 수정 가능) -->
    ${
      isHost && r.status !== "playing"
        ? `
      <div class="card" id="luckySettingsCard">
        <h3 class="card-title">⚙️ 참가자 & 게임 설정 (최대 20명)</h3>
        <label class="label">참가자 이름 직접 입력 (비워두면 위 실제 접속자만 참여)</label>
        <input id="lNames" class="input" value="${esc((cfg.participants_names || []).join(", "))}" placeholder="비워두면 접속자 자동 사용 (직접 입력 시 쉼표 구분)" />
        ${
          ["roulette", "ladder", "custom"].includes(r.game_type)
            ? `<label class="label">결과 항목 (쉼표로 구분)</label>
               <input id="lOutcomes" class="input" value="${esc((cfg.outcomes || []).join(", "))}" />`
            : ""
        }
        <div class="grid-2">
          ${
            ["random_winner", "draw_lots", "custom"].includes(r.game_type)
              ? `<div><label class="label">당첨 인원</label><input id="lWinCnt" type="number" min="1" max="20" class="input" value="${cfg.winner_count ?? 1}" /></div>`
              : ""
          }
          ${
            ["dud_pick", "custom"].includes(r.game_type)
              ? `<div><label class="label">꽝 개수</label><input id="lDudCnt" type="number" min="1" max="19" class="input" value="${cfg.dud_count ?? 1}" /></div>`
              : ""
          }
          ${
            r.game_type === "dud_pick"
              ? `<div><label class="label">벌칙 문구</label><input id="lPenalty" class="input" value="${esc(cfg.penalty_text || "꽝! 커피 쏘기")}" /></div>
                 <div><label class="label">보상/통과 문구</label><input id="lReward" class="input" value="${esc(cfg.reward_text || "안전 통과")}" /></div>`
              : ""
          }
          ${
            r.game_type === "bomb"
              ? `<div><label class="label">예상 폭탄 시간(초)</label><input id="lBombSec" type="number" min="6" max="40" class="input" value="${cfg.duration_sec ?? 12}" /></div>
                 <div><label class="label">턴 전달 제한(초)</label><input id="lTurnLim" type="number" min="3" max="12" class="input" value="${cfg.turn_limit_sec ?? 5}" /></div>`
              : ""
          }
        </div>
        <div class="row" style="margin-top:10px;">
          <button class="btn btn-primary" style="flex:1;" id="btnStartLucky">
            ${r.status === "finished" ? "↻ 다시 돌리기 / 재시작" : `⚡ 지금 바로 강제 시작 (${r.participants.length}명)`}
          </button>
        </div>
        <div class="small muted" style="margin-top:4px;">※ 방장은 다른 인원이 준비하지 않거나 인원이 덜 모여도 즉시 강제 시작할 수 있습니다.</div>
      </div>`
        : ""
    }

    <!-- 게임 본체 스테이지 -->
    <div id="luckyStage"></div>

    <!-- 게임 중/완료 후 빠른 복귀 바 -->
    ${
      r.status !== "waiting"
        ? `<div class="card">
             <div class="row" style="justify-content:center;">
               ${isHost ? `<button class="btn btn-amber" style="flex:1;" id="btnBackToSettingsBottom">⚙️ 다시 설정하기</button>` : ""}
               <button class="btn" style="flex:1;" id="btnBackToMenuBottom">← 다른 복불복 선택</button>
             </div>
           </div>`
        : ""
    }

    <!-- 공정성 시드 해시 검증 박스 (MODULE 5) -->
    ${
      r.seed_hash
        ? `<div class="card">
             <div class="seed-box" style="margin-top:0;">
               🔒 <strong>서버 난수 시드 해시(SHA-256):</strong> ${esc(r.seed_hash)}
               ${r.raw_seed_revealed ? `<br/>✅ <strong>종료 후 공개 시드:</strong> ${esc(r.raw_seed_revealed)} (${r.seed_verified ? "무결성 검증 통과" : "검증 실패"})` : `<br/>⏳ 게임 종료 후 원본 시드가 공개됩니다 (조작 방지).`}
             </div>
           </div>`
        : ""
    }
  `;

  const leaveLuckyToMenu = async () => {
    await api.luckyLeave(r.room_code).catch(() => {});
    if (st.wsClose) st.wsClose();
    if (st.bombTimer) clearInterval(st.bombTimer);
    st.wsClose = null;
    st.bombTimer = null;
    st.room = null;
    sfx.playClick();
    renderLuckyView(root, ctx);
  };
  root.querySelector("#btnLeaveLucky").addEventListener("click", leaveLuckyToMenu);
  root.querySelector("#btnBackToMenuBottom")?.addEventListener("click", leaveLuckyToMenu);

  const backToSettings = async () => {
    try {
      st.room = await api.luckyReset(r.room_code);
      sfx.playClick();
      renderLuckyRoom(root, ctx);
      const cfgCard = root.querySelector("#luckySettingsCard");
      if (cfgCard) cfgCard.scrollIntoView({ behavior: "smooth", block: "start" });
      ctx.toast("⚙️ 설정창으로 돌아왔습니다. 옵션을 수정해 다시 시작하세요!", "ok");
    } catch (e) {
      ctx.toast(e.message, "err");
    }
  };
  root.querySelector("#btnResetLucky")?.addEventListener("click", backToSettings);
  root.querySelector("#btnBackToSettingsBottom")?.addEventListener("click", backToSettings);

  const btnReadyLucky = root.querySelector("#btnReadyLucky");
  if (btnReadyLucky) {
    btnReadyLucky.addEventListener("click", async () => {
      try {
        st.room = await api.luckyReady(r.room_code);
        sfx.playClick();
        renderLuckyRoom(root, ctx);
      } catch (e) { ctx.toast(e.message, "err"); }
    });
  }

  root.querySelector("#btnCopyLuckyInv").addEventListener("click", () => {
    navigator.clipboard?.writeText(invLink).catch(() => {});
    ctx.toast("복불복 방 초대 링크가 복사되었습니다!", "ok");
  });

  const btnStart = root.querySelector("#btnStartLucky");
  if (btnStart) {
    btnStart.addEventListener("click", async () => {
      try {
        const patch = {};
        const namesVal = root.querySelector("#lNames")?.value || "";
        patch.participants_names = namesVal.split(",").map((x) => x.trim()).filter(Boolean);
        const outEl = root.querySelector("#lOutcomes");
        if (outEl) patch.outcomes = outEl.value.split(",").map((x) => x.trim()).filter(Boolean);
        const wEl = root.querySelector("#lWinCnt");
        if (wEl) patch.winner_count = Number(wEl.value) || 1;
        const dEl = root.querySelector("#lDudCnt");
        if (dEl) patch.dud_count = Number(dEl.value) || 1;
        const pEl = root.querySelector("#lPenalty");
        if (pEl) patch.penalty_text = pEl.value.trim();
        const rwEl = root.querySelector("#lReward");
        if (rwEl) patch.reward_text = rwEl.value.trim();
        const bEl = root.querySelector("#lBombSec");
        if (bEl) patch.duration_sec = Number(bEl.value) || 12;
        const tEl = root.querySelector("#lTurnLim");
        if (tEl) patch.turn_limit_sec = Number(tEl.value) || 5;

        await api.luckySettings(r.room_code, patch);
        st.room = await api.luckyStart(r.room_code);
        sfx.playDraw();
        renderLuckyRoom(root, ctx);
      } catch (e) { ctx.toast(e.message, "err"); }
    });
  }

  const stage = root.querySelector("#luckyStage");
  if (r.status === "waiting") {
    stage.innerHTML = `<div class="card muted small" style="text-align:center;">게임 시작 전에는 결과가 생성·공개되지 않습니다. 설정을 확인하고 <strong>게임 시작!</strong>을 누르세요.</div>`;
    return;
  }

  // --- 각 7종 게임 전용 UI & 애니메이션 ---
  if (r.game_type === "roulette") {
    stage.innerHTML = `
      <div class="card ${themeClass}" style="text-align:center;">
        <div class="wheel-wrap">
          <div class="wheel-pointer"></div>
          <canvas id="wheelCanvas" width="290" height="290"></canvas>
        </div>
        <div id="wheelResultBox" style="margin-top:10px;">
          <span class="badge b-amber">회전 중...</span>
        </div>
      </div>`;
    animateRoulette(stage.querySelector("#wheelCanvas"), g.wheel_items || [], g.spin_angle || 1440, () => {
      sfx.playFanfare();
      launchConfetti();
      const box = stage.querySelector("#wheelResultBox");
      if (box) {
        box.innerHTML = `
          <div class="stat-amber" style="font-size:20px; font-weight:900;">🎉 당첨자: ${esc(g.winner)}</div>
          <div style="font-size:16px; font-weight:800; margin-top:4px;">결과 항목: ${esc(g.picked_outcome)}</div>`;
      }
    });
  } else if (["draw_lots", "dud_pick", "custom"].includes(r.game_type)) {
    const cards = g.cards || [];
    stage.innerHTML = `
      <div class="card ${themeClass}">
        <div class="card-head">
          <h3 class="card-title">${r.game_type === "dud_pick" ? "🃏 카드를 선택하세요" : "🎴 제비를 뽑아 뒤집으세요"}</h3>
          ${r.status === "playing" ? `<button class="btn btn-sm btn-amber" id="btnRevealAll">전체 공개</button>` : `<span class="badge b-green">공개 완료</span>`}
        </div>
        <div class="lot-grid">
          ${cards
            .map((c) => {
              const cls = c.revealed ? (c.is_dud ? "lot-card revealed dud" : c.is_win ? "lot-card revealed win" : "lot-card revealed") : "lot-card";
              return `
                <button class="${cls}" data-card="${c.index}">
                  ${
                    c.revealed
                      ? `<div class="small muted">${esc(c.picked_by || "")}</div><div style="font-size:15px; margin-top:4px;">${esc(c.label)}</div>`
                      : `<div style="font-size:24px;">❓</div><div class="small">카드 #${c.index + 1}</div>`
                  }
                </button>`;
            })
            .join("")}
        </div>
      </div>`;

    stage.querySelectorAll("[data-card]").forEach((btn) => {
      btn.addEventListener("click", async () => {
        if (r.status !== "playing") return;
        try {
          st.room = await api.luckyPick(r.room_code, Number(btn.dataset.card));
          sfx.playFlip();
          if (st.room.status === "finished") { sfx.playFanfare(); launchConfetti(); }
          renderLuckyRoom(root, ctx);
        } catch (e) { ctx.toast(e.message, "err"); }
      });
    });
    const revBtn = stage.querySelector("#btnRevealAll");
    if (revBtn) {
      revBtn.addEventListener("click", async () => {
        st.room = await api.luckyRevealAll(r.room_code);
        sfx.playFanfare();
        launchConfetti();
        renderLuckyRoom(root, ctx);
      });
    }
  } else if (r.game_type === "ladder") {
    const parts = g.participants || [];
    const outs = g.outcomes || [];
    const mappings = g.mappings || [];
    stage.innerHTML = `
      <div class="card ${themeClass}">
        <div class="card-head">
          <h3 class="card-title">🪜 사다리 타기 (이름을 누르면 이동 애니메이션!)</h3>
        </div>
        <div class="row" style="margin-bottom:8px; justify-content:center;">
          ${parts.map((nm, i) => `<button class="btn btn-sm btn-cyan" data-lad="${i}">${esc(nm)}</button>`).join("")}
        </div>
        <canvas id="ladderCanvas" width="480" height="300" class="ladder-canvas"></canvas>
        <div style="margin-top:10px;">
          ${mappings
            .map((m) => `<div class="list-item"><strong>${esc(m.participant)}</strong><span>➡️</span><span class="badge b-amber">${esc(m.outcome)}</span></div>`)
            .join("")}
        </div>
      </div>`;
    const canvas = stage.querySelector("#ladderCanvas");
    drawLadder(canvas, g.ladder, parts, outs, null, 0);
    stage.querySelectorAll("[data-lad]").forEach((b) => {
      b.addEventListener("click", () => {
        sfx.playClick();
        animateLadderPath(canvas, g.ladder, parts, outs, Number(b.dataset.lad));
      });
    });
  } else if (r.game_type === "bomb") {
    const exploded = Boolean(g.exploded);
    stage.innerHTML = `
      <div class="card bomb-stage">
        <div class="bomb-icon">${exploded ? "💥" : "💣"}</div>
        ${
          exploded
            ? `
          <div class="stat-red" style="font-size:22px; font-weight:900; margin-top:8px;">💥 쾅!! ${esc(g.loser)} 패배!</div>
          <div class="small muted">${esc(g.explode_reason || "")} (실제 폭발 시간: ${g.actual_bomb_duration}초)</div>
          <div style="margin-top:12px;">
            <span class="badge b-green">생존자: ${(g.survivors || []).map(esc).join(", ")}</span>
          </div>`
            : `
          <div style="font-size:18px; font-weight:900; margin-top:8px;">현재 폭탄 보유자: <span class="stat-amber">${esc(g.holder_name)}</span></div>
          <div class="small muted" id="bombClock">턴 제한 시간 계산 중... · 전달 횟수 ${g.pass_count || 0}회</div>
          <button class="btn btn-danger btn-block" id="btnPassBomb" style="margin-top:14px; padding:14px; font-size:16px;">🔥 다음 사람에게 폭탄 전달!</button>`
        }
      </div>`;

    if (!exploded) {
      const btnPass = stage.querySelector("#btnPassBomb");
      btnPass.addEventListener("click", async () => {
        try {
          sfx.playTick();
          st.room = await api.luckyBombPass(r.room_code, false);
          if (st.room.state?.exploded) sfx.playBoom();
          renderLuckyRoom(root, ctx);
        } catch (e) { ctx.toast(e.message, "err"); }
      });

      const clockEl = stage.querySelector("#bombClock");
      const offset = (g.turn_deadline || 0) - (r.server_time || Date.now() / 1000);
      const localDeadline = Date.now() + offset * 1000;
      st.bombTimer = setInterval(async () => {
        const rem = Math.max(0, (localDeadline - Date.now()) / 1000);
        if (clockEl) clockEl.textContent = `남은 전달 시간: ${rem.toFixed(1)}초 · 전달 ${g.pass_count || 0}회`;
        sfx.playTick();
        if (rem <= 0.1) {
          clearInterval(st.bombTimer);
          st.bombTimer = null;
          try {
            st.room = await api.luckyBombPass(r.room_code, true);
            if (st.room.state?.exploded) sfx.playBoom();
            renderLuckyRoom(root, ctx);
          } catch (_) {}
        }
      }, 450);
    }
  } else if (r.game_type === "random_order") {
    stage.innerHTML = `
      <div class="card ${themeClass}">
        <h3 class="card-title">🔢 무작위 순서 결정 완료!</h3>
        <div style="margin-top:10px;">
          ${(g.order || [])
            .map((o) => `<div class="list-item"><span class="badge ${o.rank === 1 ? "b-amber" : "b-cyan"}">${o.rank}번</span><strong>${esc(o.name)}</strong></div>`)
            .join("")}
        </div>
      </div>`;
  } else if (r.game_type === "random_winner") {
    stage.innerHTML = `
      <div class="card ${themeClass}" style="text-align:center;">
        <h3 class="card-title">🎁 최종 당첨자 (${g.winner_count}명 · 중복 방지)</h3>
        <div class="row" style="justify-content:center; margin:14px 0;">
          ${(g.winners || []).map((w) => `<span class="badge b-amber" style="font-size:16px; padding:8px 14px;">👑 ${esc(w)}</span>`).join("")}
        </div>
        ${(g.non_winners || []).length ? `<div class="small muted">아쉬운 탈락: ${g.non_winners.map(esc).join(", ")}</div>` : ""}
      </div>`;
  }
}

async function renderCustomBuilder(root, ctx) {
  const st = ctx.state.lucky;
  const saved = (await api.customList()).games || [];

  root.innerHTML = `
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">🛠️ 나만의 복불복 만들기 (저장 & 재사용)</h3>
        <button class="btn btn-sm" id="btnBackLucky">← 처음으로</button>
      </div>
      <label class="label">게임 제목</label>
      <input id="cTitle" class="input" placeholder="예: 금요일 점심 메뉴 복불복" />
      <label class="label">참가자 이름 (비워두면 접속자 자동 사용 · 직접 입력 시 쉼표 구분)</label>
      <input id="cParts" class="input" value="${esc(ctx.user?.nickname || "")}" placeholder="예: 철수, 영희" />
      <label class="label">결과 항목 (쉼표 구분)</label>
      <input id="cOuts" class="input" value="당첨! 커피 면제, 꽝! 커피 쏘기, 간식 사기, 통과" />
      <div class="grid-2">
        <div><label class="label">당첨 인원</label><input id="cWin" type="number" class="input" value="1" min="0" max="20" /></div>
        <div><label class="label">꽝 개수</label><input id="cDud" type="number" class="input" value="1" min="0" max="20" /></div>
        <div>
          <label class="label">결과 공개 방식</label>
          <select id="cReveal" class="select">
            <option value="one_by_one">하나씩 뒤집기</option>
            <option value="instant">한 번에 즉시 공개</option>
          </select>
        </div>
        <div>
          <label class="label">배경 테마</label>
          <select id="cTheme" class="select">
            <option value="neon">네온 다크</option>
            <option value="gold">골드 VIP</option>
            <option value="ocean">오션 블루</option>
            <option value="sunset">선셋 핑크</option>
          </select>
        </div>
        <div><label class="label">게임 시간(초)</label><input id="cDur" type="number" class="input" value="15" min="5" max="60" /></div>
        <div style="display:flex; align-items:end; padding-bottom:8px;">
          <label class="small"><input type="checkbox" id="cSound" checked /> 효과음 사용</label>
        </div>
      </div>
      <button class="btn btn-primary btn-block" id="btnSaveCustom" style="margin-top:12px;">💾 저장하기</button>
    </div>

    <div class="card">
      <h3 class="card-title">📂 저장된 나만의 복불복 (${saved.length})</h3>
      <div style="margin-top:10px;">
        ${
          saved.length
            ? saved
                .map(
                  (g) => `
              <div class="list-item">
                <div>
                  <strong>${esc(g.title)}</strong> <span class="badge b-purple">${esc(g.theme)}</span>
                  <div class="small muted">참가자 ${g.participants.length}명 · 당첨 ${g.winner_count} / 꽝 ${g.dud_count}</div>
                </div>
                <div class="row">
                  <button class="btn btn-green btn-sm" data-run-custom="${g.id}">▶ 실행</button>
                  <button class="btn btn-danger btn-sm" data-del-custom="${g.id}">삭제</button>
                </div>
              </div>`
                )
                .join("")
            : `<p class="muted small">저장된 커스텀 게임이 없습니다.</p>`
        }
      </div>
    </div>
  `;

  root.querySelector("#btnBackLucky").addEventListener("click", () => {
    st.showCustomBuilder = false;
    renderLuckyView(root, ctx);
  });

  root.querySelector("#btnSaveCustom").addEventListener("click", async () => {
    const title = root.querySelector("#cTitle").value.trim();
    if (!title) return ctx.toast("게임 제목을 입력하세요.", "err");
    try {
      await api.customSave({
        title,
        base_game_type: "custom",
        participants: root.querySelector("#cParts").value.split(",").map((x) => x.trim()).filter(Boolean),
        outcomes: root.querySelector("#cOuts").value.split(",").map((x) => x.trim()).filter(Boolean),
        winner_count: Number(root.querySelector("#cWin").value) || 0,
        dud_count: Number(root.querySelector("#cDud").value) || 0,
        reveal_mode: root.querySelector("#cReveal").value,
        duration_sec: Number(root.querySelector("#cDur").value) || 15,
        theme: root.querySelector("#cTheme").value,
        sound_enabled: root.querySelector("#cSound").checked,
      });
      sfx.playCheck();
      ctx.toast("나만의 복불복을 저장했습니다!", "ok");
      renderCustomBuilder(root, ctx);
    } catch (e) { ctx.toast(e.message, "err"); }
  });

  root.querySelectorAll("[data-run-custom]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const target = saved.find((x) => x.id === btn.dataset.runCustom);
      if (!target) return;
      try {
        const rm = await api.luckyCreate({
          game_type: "custom",
          title: target.title,
          settings: {
            participants_names: target.participants,
            outcomes: target.outcomes,
            winner_count: target.winner_count,
            dud_count: target.dud_count,
            reveal_mode: target.reveal_mode,
            duration_sec: target.duration_sec,
            theme: target.theme,
            sound_enabled: target.sound_enabled,
          },
        });
        enterLuckyRoom(rm, root, ctx);
      } catch (e) { ctx.toast(e.message, "err"); }
    });
  });

  root.querySelectorAll("[data-del-custom]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      await api.customDelete(btn.dataset.delCustom);
      renderCustomBuilder(root, ctx);
    });
  });
}

// --- Canvas 애니메이션 유틸리티 (룰렛 / 사다리) ---

function drawWheel(canvas, items, angleDeg) {
  const ctx = canvas.getContext("2d");
  const cx = canvas.width / 2;
  const cy = canvas.height / 2;
  const r = cx - 8;
  const colors = ["#6366f1", "#ec4899", "#0ea5e9", "#f59e0b", "#22c55e", "#a855f7", "#ef4444", "#14b8a6"];
  const n = Math.max(1, items.length);
  const seg = (Math.PI * 2) / n;

  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(((angleDeg - 90) * Math.PI) / 180);

  for (let i = 0; i < n; i++) {
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.arc(0, 0, r, i * seg, (i + 1) * seg);
    ctx.closePath();
    ctx.fillStyle = colors[i % colors.length];
    ctx.fill();
    ctx.strokeStyle = document.documentElement.getAttribute("data-theme") === "dark" ? "#0b1020" : "#ffffff";
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.save();
    ctx.rotate(i * seg + seg / 2);
    ctx.fillStyle = "#fff";
    ctx.font = "bold 13px sans-serif";
    ctx.textAlign = "right";
    ctx.fillText(String(items[i]).slice(0, 9), r - 14, 5);
    ctx.restore();
  }
  ctx.restore();
}

function animateRoulette(canvas, items, targetDeg, onDone) {
  const start = performance.now();
  const dur = 2600;
  const segDeg = 360 / Math.max(1, items.length);
  let lastSector = -1;
  function frame(now) {
    const t = Math.min(1, (now - start) / dur);
    const ease = 1 - Math.pow(1 - t, 3);
    const curDeg = targetDeg * ease;
    const curSector = Math.floor(curDeg / segDeg);
    if (curSector !== lastSector) {
      lastSector = curSector;
      sfx.playTick();
    }
    drawWheel(canvas, items, curDeg);
    if (t < 1) requestAnimationFrame(frame);
    else if (onDone) onDone();
  }
  requestAnimationFrame(frame);
}

function drawLadder(canvas, ladder, parts, outs, activeIdx, progress) {
  if (!ladder) return;
  const ctx = canvas.getContext("2d");
  const w = canvas.width;
  const h = canvas.height;
  ctx.clearRect(0, 0, w, h);

  const cols = ladder.cols;
  const rows = ladder.rows;
  const padX = 42;
  const padTop = 36;
  const padBot = 40;
  const colStep = cols > 1 ? (w - padX * 2) / (cols - 1) : 0;
  const rowStep = (h - padTop - padBot) / (rows + 1);

  const xOf = (c) => padX + c * colStep;
  const yOf = (r) => (r < 0 ? padTop : r >= rows ? h - padBot : padTop + (r + 1) * rowStep);

  const isDark = document.documentElement.getAttribute("data-theme") === "dark";
  // 세로줄 + 이름/결과
  ctx.strokeStyle = isDark ? "#475569" : "#b08968";
  ctx.lineWidth = 3;
  for (let c = 0; c < cols; c++) {
    ctx.beginPath();
    ctx.moveTo(xOf(c), padTop);
    ctx.lineTo(xOf(c), h - padBot);
    ctx.stroke();
    ctx.fillStyle = isDark ? "#e2e8f0" : "#3b2410";
    ctx.font = "bold 12px sans-serif";
    ctx.textAlign = "center";
    ctx.fillText((parts[c] || "").slice(0, 6), xOf(c), 22);
    ctx.fillStyle = isDark ? "#facc15" : "#b45309";
    ctx.fillText((outs[c] || "").slice(0, 6), xOf(c), h - 14);
  }
  // 가로다리
  ctx.strokeStyle = isDark ? "#38bdf8" : "#0284c7";
  for (const rg of ladder.rungs || []) {
    ctx.beginPath();
    ctx.moveTo(xOf(rg.col), yOf(rg.row));
    ctx.lineTo(xOf(rg.col + 1), yOf(rg.row));
    ctx.stroke();
  }
  // 선택 경로 하이라이트
  if (activeIdx !== null && ladder.paths && ladder.paths[activeIdx]) {
    const pts = ladder.paths[activeIdx].map((p) => ({ x: xOf(p.col), y: yOf(p.row) }));
    const maxSeg = Math.max(1, Math.floor((pts.length - 1) * progress));
    ctx.strokeStyle = "#f43f5e";
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i <= maxSeg; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.stroke();
    const head = pts[Math.min(pts.length - 1, maxSeg)];
    ctx.fillStyle = "#facc15";
    ctx.beginPath();
    ctx.arc(head.x, head.y, 7, 0, Math.PI * 2);
    ctx.fill();
  }
}

function animateLadderPath(canvas, ladder, parts, outs, idx) {
  const start = performance.now();
  const dur = 1100;
  function step(now) {
    const t = Math.min(1, (now - start) / dur);
    drawLadder(canvas, ladder, parts, outs, idx, t);
    if (t < 1) requestAnimationFrame(step);
    else sfx.playCheck();
  }
  requestAnimationFrame(step);
}
