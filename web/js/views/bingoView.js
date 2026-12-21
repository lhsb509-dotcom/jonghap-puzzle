/**
 * 2. BINGO 탭:
 *    - 🤖 혼자 하기 (0ms 로컬 AI 1~3명 대결 · 5×5(1~25) & 7×7(1~49) · 3D 입체 플립 빙고판)
 *    - 👥 친구와 대결 (2~4명 실시간 턴제 멀티플레이)
 *    - 📋 빙고 기록
 */
import { api, buildInviteLink, connectRoomWS, esc, shareOrCopyLink } from "../api.js?v=26";
import { bindBoardZoom, ensureZoomState, renderBoardZoomBar, resetZoomState, wrapBoardZoomViewport } from "../boardZoom.js?v=26";
import { localBingo } from "../localEngine.js?v=26";
import { launchConfetti, sfx } from "../sound.js?v=26";

function clearBingoAiTimer(st) {
  if (st.aiTurnTimer) {
    clearTimeout(st.aiTurnTimer);
    st.aiTurnTimer = null;
  }
}

function computeCompletedWinNumbers(board, completedLines) {
  const out = new Set();
  if (!board || !board.length || !completedLines || !completedLines.length) return out;
  const n = board.length;
  for (const tag of completedLines) {
    if (tag.startsWith("row:")) {
      const r = Number(tag.slice(4));
      if (board[r]) board[r].forEach((v) => out.add(v));
    } else if (tag.startsWith("col:")) {
      const c = Number(tag.slice(4));
      for (let r = 0; r < n; r++) if (board[r]?.[c] != null) out.add(board[r][c]);
    } else if (tag === "diag:main") {
      for (let i = 0; i < n; i++) if (board[i]?.[i] != null) out.add(board[i][i]);
    } else if (tag === "diag:anti") {
      for (let i = 0; i < n; i++) if (board[i]?.[n - 1 - i] != null) out.add(board[i][n - 1 - i]);
    }
  }
  return out;
}

function syncBingoLocalFinish(rm, ctx) {
  if (!rm?.is_local || rm.status !== "finished") return;
  const meId = ctx.user?.id || "local_me";
  const myRes = (rm.results || []).find((x) => x.user_id === meId) || (rm.results || [])[0];
  const won = Boolean(myRes?.won);
  const rankNo = Number(myRes?.rank_no || 2);
  const lines = Number(myRes?.bingo_lines || 0);
  api
    .recordLocalResult({
      game_category: "bingo",
      sub_mode: `solo_ai:${rm.board_size}x${rm.board_size}:${rm.mode}`,
      won,
      completed: true,
      score: Math.max(20, 110 - (rankNo - 1) * 20 + lines * 12),
      activity_points: won ? 30 : 15,
      meta: {
        board_size: rm.board_size,
        mode: rm.mode,
        ai_level: rm.ai_level,
        bot_count: rm.bot_count,
        rank: rankNo,
        bingo_lines: lines,
        total_draws: (rm.drawn_numbers || []).length,
      },
    })
    .catch(() => {});
}

function scheduleLocalBingoAiTurn(root, ctx) {
  const st = ctx.state.bingo;
  clearBingoAiTimer(st);
  const rm = st.room;
  if (!rm || !rm.is_local || rm.status !== "playing" || !rm.is_ai_turn) return;

  st.aiTurnTimer = setTimeout(() => {
    st.aiTurnTimer = null;
    const cur = st.room;
    if (!cur || !cur.is_local || cur.status !== "playing" || !cur.is_ai_turn) return;
    try {
      const updated = localBingo.stepAiTurn(cur.room_code);
      if (!updated) return;
      st.room = updated;
      st.lastPickedNum = updated.latest_number;
      sfx.playDraw();
      if (updated.status === "finished") {
        const meId = ctx.user?.id || "local_me";
        const myRes = (updated.results || []).find((x) => x.user_id === meId);
        syncBingoLocalFinish(updated, ctx);
        if (myRes?.won) {
          sfx.playFanfare();
          launchConfetti();
          ctx.toast("🏆 축하합니다! AI를 이기고 빙고 우승!", "ok");
        } else {
          sfx.playError();
          ctx.toast(`아쉽지만 ${updated.results?.[0]?.nickname || "AI"}의 우승입니다!`, "err");
        }
      }
      if (ctx.state.tab === "bingo") renderBingoRoom(root, ctx);
    } catch (e) {
      ctx.toast(e.message, "err");
    }
  }, 440);
}

export async function renderBingoView(root, ctx) {
  const st = ctx.state.bingo;
  const sub = st.sub || "solo";

  if (st.room) {
    renderBingoRoom(root, ctx);
    return;
  }

  root.innerHTML = `
    <div class="sub-pills">
      <button class="sub-pill ${sub === "solo" ? "active" : ""}" data-bs="solo">🤖 혼자 하기 (AI)</button>
      <button class="sub-pill ${sub === "lobby" ? "active" : ""}" data-bs="lobby">👥 친구와 대결</button>
      <button class="sub-pill ${sub === "history" ? "active" : ""}" data-bs="history">📋 빙고 기록</button>
    </div>
    <div id="bingoBody"></div>
  `;

  root.querySelectorAll("[data-bs]").forEach((b) => {
    b.addEventListener("click", () => {
      st.sub = b.dataset.bs;
      sfx.playClick();
      renderBingoView(root, ctx);
    });
  });

  const body = root.querySelector("#bingoBody");
  const selSize = st.selectedBoardSize || 5;

  // --- 🤖 혼자 하기 (0ms 로컬 AI 대결) ---
  if (sub === "solo") {
    const soloMode = st.soloMode || "3line";
    const botCount = st.soloBotCount || 1;
    const aiLevel = st.soloAiLevel || "medium";

    body.innerHTML = `
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">🤖 3D 빙고 — AI와 혼자 하기</h3>
          <span class="badge b-green">0ms 즉시 시작</span>
        </div>
        <p class="small muted" style="margin-top:0;">
          혼자서도 바로 즐길 수 있는 턴제 AI 빙고입니다! 내 차례에 빙고판 숫자를 누르면 AI 상대가 번갈아 숫자를 선택합니다.
        </p>

        <label class="label">빙고판 크기 선택</label>
        <div class="grid-2" style="margin-bottom:10px;">
          <button class="lucky-tile ${selSize === 5 ? "tile-active" : ""}" id="soloPick5">
            <div class="t-ico">5️⃣</div>
            <div class="t-name">5×5 숫자 빙고</div>
            <div class="t-desc">숫자 1 ~ 25 (빠른 대결)</div>
          </button>
          <button class="lucky-tile ${selSize === 7 ? "tile-active-pink" : ""}" id="soloPick7">
            <div class="t-ico">7️⃣</div>
            <div class="t-name">7×7 숫자 빙고</div>
            <div class="t-desc">숫자 1 ~ 49 (전략 대결)</div>
          </button>
        </div>

        <div class="grid-2" style="margin-bottom:10px;">
          <div>
            <label class="label">승리 목표 줄 수</label>
            <select id="soloBingoMode" class="select">
              <option value="1line" ${soloMode === "1line" ? "selected" : ""}>1줄 먼저 완성</option>
              <option value="2line" ${soloMode === "2line" ? "selected" : ""}>2줄 먼저 완성</option>
              <option value="3line" ${soloMode === "3line" ? "selected" : ""}>3줄 먼저 완성 (추천)</option>
              <option value="normal" ${soloMode === "normal" ? "selected" : ""}>5줄 먼저 완성</option>
              <option value="full" ${soloMode === "full" ? "selected" : ""}>풀빙고 (전체 완성)</option>
            </select>
          </div>
          <div>
            <label class="label">AI 상대 인원</label>
            <select id="soloBingoBots" class="select">
              <option value="1" ${botCount === 1 ? "selected" : ""}>AI 1명 (1:1 대결)</option>
              <option value="2" ${botCount === 2 ? "selected" : ""}>AI 2명 (3인전)</option>
              <option value="3" ${botCount === 3 ? "selected" : ""}>AI 3명 (4인전)</option>
            </select>
          </div>
        </div>

        <label class="label">AI 난이도</label>
        <div class="grid-3" style="margin-bottom:12px;">
          ${[
            { key: "easy", ico: "🟢", name: "쉬움", desc: "편하게 플레이" },
            { key: "medium", ico: "🔵", name: "보통", desc: "균형 잡힌 전략" },
            { key: "hard", ico: "🔴", name: "고수", desc: "최적 줄 탐색" },
          ]
            .map(
              (lvl) => `
            <button class="lucky-tile ${aiLevel === lvl.key ? "tile-active" : ""}" data-bai="${lvl.key}" style="padding:8px 6px;">
              <div class="t-ico" style="font-size:18px;">${lvl.ico}</div>
              <div class="t-name" style="font-size:13px;">${lvl.name}</div>
              <div class="t-desc">${lvl.desc}</div>
            </button>`
            )
            .join("")}
        </div>

        <button class="btn btn-green btn-lg btn-block" id="btnStartBingoSolo">
          🧊 ${selSize}×${selSize} 혼자 하기 3D 빙고 시작!
        </button>
      </div>
    `;

    body.querySelector("#soloPick5").addEventListener("click", () => {
      st.selectedBoardSize = 5;
      sfx.playClick();
      renderBingoView(root, ctx);
    });
    body.querySelector("#soloPick7").addEventListener("click", () => {
      st.selectedBoardSize = 7;
      sfx.playClick();
      renderBingoView(root, ctx);
    });
    body.querySelector("#soloBingoMode").addEventListener("change", (e) => {
      st.soloMode = e.target.value;
    });
    body.querySelector("#soloBingoBots").addEventListener("change", (e) => {
      st.soloBotCount = Number(e.target.value);
    });
    body.querySelectorAll("[data-bai]").forEach((btn) => {
      btn.addEventListener("click", () => {
        st.soloAiLevel = btn.dataset.bai;
        sfx.playClick();
        renderBingoView(root, ctx);
      });
    });
    body.querySelector("#btnStartBingoSolo").addEventListener("click", () => {
      try {
        const rm = localBingo.startSolo(ctx.user, {
          board_size: st.selectedBoardSize || 5,
          mode: body.querySelector("#soloBingoMode").value,
          bot_count: Number(body.querySelector("#soloBingoBots").value),
          ai_level: st.soloAiLevel || "medium",
        });
        st.lastPickedNum = null;
        sfx.playDraw();
        enterBingoRoom(rm, root, ctx);
      } catch (e) {
        ctx.toast(e.message, "err");
      }
    });
    return;
  }

  // --- 📋 빙고 기록 ---
  if (sub === "history") {
    try {
      const res = await api.bingoHistory();
      const hist = res.history || [];
      body.innerHTML = `
        <div class="card">
          <h3 class="card-title">📋 내 빙고 플레이 기록</h3>
          <div style="margin-top:10px;">
            ${
              hist.length
                ? hist
                    .map(
                      (h) => `
                  <div class="list-item">
                    <div>
                      <strong>${esc(h.title)}</strong>
                      <span class="badge b-cyan">${h.board_size || 5}×${h.board_size || 5}</span>
                      <div class="small muted">방 #${esc(h.room_code)} · ${h.bingo_lines}줄 완성 · 총 ${h.total_draws}턴</div>
                    </div>
                    <span class="badge ${h.rank_no === 1 ? "b-amber" : "b-purple"}">${h.rank_no}등</span>
                  </div>`
                    )
                    .join("")
                : `<p class="muted small">아직 완료된 멀티플레이 빙고 기록이 없습니다.</p>`
            }
          </div>
        </div>`;
    } catch (e) {
      body.innerHTML = `<div class="card muted">${esc(e.message)}</div>`;
    }
    return;
  }

  // --- 👥 친구와 대결 로비 ---
  body.innerHTML = `
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">🎯 FRIENDS BINGO 방 만들기</h3>
        <span class="badge b-pink">최대 4명 · 턴제</span>
      </div>
      <p class="small muted" style="margin-top:0;">
        참가자(2~4명)가 번갈아 가며 자신의 빙고판에서 숫자를 하나씩 누르는 턴제 빙고입니다. (혼자 하기는 상단 <strong>🤖 혼자 하기 (AI)</strong> 탭을 이용하세요!)
      </p>

      <label class="label">빙고판 버전 선택 (2가지)</label>
      <div class="grid-2" style="margin-bottom:8px;">
        <button class="lucky-tile ${selSize === 5 ? "tile-active" : ""}" id="pickSize5">
          <div class="t-ico">5️⃣</div>
          <div class="t-name">5×5 숫자 빙고</div>
          <div class="t-desc">숫자 1 ~ 25 (빠른 대결)</div>
        </button>
        <button class="lucky-tile ${selSize === 7 ? "tile-active-pink" : ""}" id="pickSize7">
          <div class="t-ico">7️⃣</div>
          <div class="t-name">7×7 숫자 빙고</div>
          <div class="t-desc">숫자 1 ~ 49 (전략 대결)</div>
        </button>
      </div>

      <label class="label">방 제목</label>
      <input id="bTitle" class="input" value="${selSize}×${selSize} 친구 빙고 한 판!" />

      <div class="grid-2">
        <div>
          <label class="label">승리 목표 줄 수</label>
          <select id="bMode" class="select">
            <option value="1line">1줄 먼저 완성</option>
            <option value="2line">2줄 먼저 완성</option>
            <option value="3line" selected>3줄 먼저 완성 (추천)</option>
            <option value="normal">5줄 먼저 완성</option>
            <option value="full">풀빙고 (전체 완성)</option>
          </select>
        </div>
        <div>
          <label class="label">최대 참가 인원 (최대 4명)</label>
          <select id="bMax" class="select">
            <option value="2">2명 (1:1 대결)</option>
            <option value="3">3명</option>
            <option value="4" selected>4명 (최대 인원)</option>
          </select>
        </div>
      </div>

      <button class="btn btn-primary btn-block" id="btnCreateBingo" style="margin-top:12px;">
        🎯 ${selSize}×${selSize} 빙고방 만들기
      </button>
    </div>

    <div class="card">
      <div class="card-head">
        <h3 class="card-title">🟢 열려 있는 빙고방 (숫자 눌러 바로 입장!)</h3>
        <button class="btn btn-sm" id="btnRefreshBingoRooms">↻ 새로고침</button>
      </div>
      <div id="openBingoRoomsBox"><div class="muted small">열려 있는 방을 불러오는 중...</div></div>
    </div>

    <div class="card">
      <h3 class="card-title">🔢 방 번호(숫자)로 직접 참가</h3>
      <div class="row" style="margin-top:8px;">
        <input id="bJoinCode" class="input" inputmode="numeric" style="flex:1; font-weight:800; letter-spacing:2px;" placeholder="방 번호 숫자 4자리 입력 (예: 4829)" />
        <button class="btn btn-cyan" id="btnJoinBingo">입장</button>
      </div>
    </div>
  `;

  const loadOpenRooms = async () => {
    const box = body.querySelector("#openBingoRoomsBox");
    if (!box) return;
    try {
      const res = await api.bingoRooms();
      const rooms = res.rooms || [];
      if (!rooms.length) {
        box.innerHTML = `<div class="muted small">현재 열려 있는 빙고방이 없습니다. 위에서 방을 만들면 여기에 숫자 방 번호가 바로 표시됩니다!</div>`;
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
              <div class="small muted">${esc(rm.mode_label)} · 방장 ${esc(rm.host_nickname || "유저")} · ${rm.player_count}/${rm.max_players}명</div>
            </div>
          </div>
          ${
            rm.can_join
              ? `<button class="btn btn-green btn-sm" data-quick-join="${esc(rm.room_code)}">바로 입장</button>`
              : `<span class="badge b-amber">${rm.status === "playing" ? "진행 중" : "만원"}</span>`
          }
        </div>`
        )
        .join("");

      box.querySelectorAll("[data-quick-join]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            const joined = await api.bingoJoin(btn.dataset.quickJoin);
            enterBingoRoom(joined, root, ctx);
          } catch (e) { ctx.toast(e.message, "err"); }
        });
      });
    } catch (e) {
      box.innerHTML = `<div class="muted small">${esc(e.message)}</div>`;
    }
  };
  loadOpenRooms();
  body.querySelector("#btnRefreshBingoRooms").addEventListener("click", loadOpenRooms);
  if (st.lobbyTimer) clearInterval(st.lobbyTimer);
  st.lobbyTimer = setInterval(() => {
    if (ctx.state.tab === "bingo" && !st.room && (st.sub || "solo") === "lobby") loadOpenRooms();
  }, 5000);

  body.querySelector("#pickSize5").addEventListener("click", () => {
    st.selectedBoardSize = 5;
    sfx.playClick();
    renderBingoView(root, ctx);
  });
  body.querySelector("#pickSize7").addEventListener("click", () => {
    st.selectedBoardSize = 7;
    sfx.playClick();
    renderBingoView(root, ctx);
  });

  body.querySelector("#btnCreateBingo").addEventListener("click", async () => {
    try {
      const rm = await api.bingoCreate({
        title: body.querySelector("#bTitle").value.trim(),
        mode: body.querySelector("#bMode").value,
        board_size: selSize,
        max_players: Number(body.querySelector("#bMax").value),
      });
      enterBingoRoom(rm, root, ctx);
    } catch (e) { ctx.toast(e.message, "err"); }
  });

  body.querySelector("#btnJoinBingo").addEventListener("click", async () => {
    const code = body.querySelector("#bJoinCode").value.trim();
    if (!code) return ctx.toast("방 번호를 입력하세요.", "err");
    try {
      const rm = await api.bingoJoin(code);
      enterBingoRoom(rm, root, ctx);
    } catch (e) { ctx.toast(e.message, "err"); }
  });
}

export function enterBingoRoom(rm, root, ctx) {
  const st = ctx.state.bingo;
  if (st.wsClose) st.wsClose();
  st.wsClose = null;
  clearBingoAiTimer(st);
  resetZoomState(st);
  st.room = rm;
  st.lastDrawn = rm.latest_number;

  if (!rm.is_local) {
    st.wsClose = connectRoomWS("bingo", rm.room_code, async () => {
      try {
        const fresh = await api.bingoState(rm.room_code);
        if (fresh.status === "closed") {
          if (st.wsClose) st.wsClose();
          st.wsClose = null;
          st.room = null;
          ctx.toast("방장이 방을 닫아 로비로 이동했습니다.");
          if (ctx.state.tab === "bingo") renderBingoView(root, ctx);
          return;
        }
        const prevStatus = st.room?.status;
        const prevLatest = st.room?.latest_number;
        st.room = fresh;
        if (fresh.latest_number && fresh.latest_number !== prevLatest) {
          st.lastPickedNum = fresh.latest_number;
          sfx.playDraw();
        }
        if (prevStatus !== "finished" && fresh.status === "finished") {
          sfx.playFanfare();
          launchConfetti();
        }
        if (ctx.state.tab === "bingo") renderBingoRoom(root, ctx);
      } catch (_) {}
    });
  }
  renderBingoRoom(root, ctx);
}

function renderBingoRoom(root, ctx) {
  const st = ctx.state.bingo;
  const r = st.room;
  const meId = ctx.user?.id || "local_me";
  const isHost = r.is_local || r.host_id === meId;
  const invLink = !r.is_local ? buildInviteLink("bingo", r.room_code) : "";
  const markedSet = new Set(r.my_marked || []);
  const winNumSet = r.my_win_numbers
    ? new Set(r.my_win_numbers)
    : computeCompletedWinNumbers(r.my_board, r.my_completed_lines);
  const size = r.board_size || 5;
  const maxNum = r.max_number || size * size;
  const isMyTurn = Boolean(r.is_my_turn && r.status === "playing");
  const is3d = st.view3d !== false;

  root.innerHTML = `
    <div class="card">
      <div class="card-head">
        <div class="row" style="gap:10px; min-width:0;">
          ${
            r.is_local
              ? `<span class="badge b-green" style="font-size:12px;">AI 솔로</span>`
              : `<span class="room-num-pill" title="친구에게 이 숫자 방 번호를 알려주세요">${esc(r.room_code)}</span>`
          }
          <div style="min-width:0;">
            <h3 class="card-title">${esc(r.title)}</h3>
            <div class="small muted">${r.is_local ? "혼자 하기 턴제 AI" : `방 번호 <strong>${esc(r.room_code)}</strong>`} · ${esc(r.mode_label)} (1~${maxNum}) · 라운드 #${r.round_no}</div>
          </div>
        </div>
        <div class="row" style="gap:5px; flex-shrink:0;">
          <button class="btn btn-sm ${is3d ? "btn-cyan" : ""}" id="btnBingo3dToggle">${is3d ? "🧊 3D" : "📐 2D"}</button>
          <button class="btn btn-sm" id="btnLeaveBingo">← 처음으로</button>
        </div>
      </div>
      <div class="row">
        <span class="badge ${r.status === "playing" ? "b-green" : r.status === "finished" ? "b-amber" : "b-cyan"}">${r.status === "waiting" ? "대기실" : r.status === "playing" ? "턴제 진행 중" : "경기 종료"}</span>
        <span class="badge b-purple">${r.participants.length} / ${r.max_players}명</span>
        ${!r.is_local ? `<button class="btn btn-sm btn-cyan" id="btnCopyBingoInv">🔗 친구 초대 링크</button>` : ""}
      </div>
    </div>

    ${
      r.status === "playing" || r.status === "finished"
        ? `
      <!-- 현재 턴 안내 & 최근 선택 숫자 -->
      ${
        r.status === "playing"
          ? `<div class="turn-banner ${isMyTurn ? "my-turn" : "wait-turn"}">
               ${
                 isMyTurn
                   ? `🔥 지금 내 차례입니다! 아래 3D 빙고판에서 숫자를 1개 누르세요!`
                   : `⏳ <strong>${esc(r.current_turn_nickname)}</strong>${r.is_local ? "가 숫자를 고르는 중..." : "님의 차례입니다. 선택을 기다리는 중..."}`
               }
             </div>`
          : ""
      }

      <div class="card" style="text-align:center;">
        <div class="small muted" style="margin-bottom:6px;">
          최근 선택된 숫자 (${r.drawn_numbers.length}/${maxNum})
          ${r.latest_caller ? ` · 선택: <strong>${esc(r.latest_caller)}</strong>` : ""}
        </div>
        <div class="bingo-ball">${r.latest_number ?? "-"}</div>
        <div class="row" style="justify-content:center; margin-top:10px;">
          ${(r.recent_calls || [])
            .map((c, i) => `<span class="badge ${i === 0 ? "b-amber" : "b-cyan"}">${c.number}${c.caller_name ? ` (${esc(c.caller_name)})` : ""}</span>`)
            .join("")}
        </div>
      </div>

      <!-- 1등 축하 / 결과 화면 -->
      ${
        r.status === "finished"
          ? `
        <div class="card theme-gold" style="text-align:center;">
          <div style="font-size:24px; font-weight:900;">🏆 빙고 우승자 결정!</div>
          <div style="margin:10px 0;">
            ${(r.results || [])
              .map(
                (res) => `
              <div class="list-item">
                <div><strong>${res.rank_no}등</strong> ${res.rank_no === 1 ? "👑" : ""} ${esc(res.nickname)}</div>
                <span class="badge ${res.rank_no === 1 ? "b-amber" : "b-cyan"}">${res.bingo_lines}줄 완성</span>
              </div>`
              )
              .join("")}
          </div>
          ${
            isHost
              ? `<div class="grid-2" style="margin-top:8px;">
                   <button class="btn btn-primary" id="btnRestart5">↻ 5×5로 재시작</button>
                   <button class="btn btn-pink" id="btnRestart7">↻ 7×7로 재시작</button>
                 </div>`
              : `<div class="small muted">방장이 새 라운드를 시작할 수 있습니다.</div>`
          }
        </div>`
          : ""
      }

      <!-- 내 N×N 3D 입체 빙고판 (두 손가락 핀치 확대·축소 + 터치 숫자 선택!) -->
      ${
        r.my_board
          ? `
        <div class="card">
          <div class="card-head">
            <h3 class="card-title">🧊 내 ${size}×${size} 빙고판 (1~${maxNum})</h3>
            <span class="badge b-green">${(r.my_completed_lines || []).length} / ${r.target_lines}줄</span>
          </div>
          ${renderBoardZoomBar(ensureZoomState(st), "빙고판 확대/축소")}
          ${wrapBoardZoomViewport(
            `<div class="bingo-3d-scene ${is3d ? "is-3d" : ""}" id="bingo3dScene">
               <div class="bingo-board-slab">
                 <div class="bingo-grid size-${size}">
                   ${r.my_board
                     .flat()
                     .map((num) => {
                       const isMarked = markedSet.has(num);
                       const isWinLine = winNumSet.has(num);
                       const isFresh = st.lastPickedNum === num && isMarked;
                       const clickable = isMyTurn && !isMarked;
                       return `<button class="bingo-cell ${isMarked ? "marked" : ""} ${isWinLine ? "bingo-line-win" : ""} ${isFresh ? "bingo-flip-pop" : ""} ${clickable ? "clickable-turn" : ""}" data-bnum="${num}" ${isMarked ? "disabled" : ""}>${num}</button>`;
                     })
                     .join("")}
                 </div>
               </div>
             </div>`,
            ensureZoomState(st)
          )}
        </div>`
          : ""
      }
    `
        : ""
    }

    <!-- 참가자 목록 & 턴 순서 -->
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">참가자 현황</h3>
        ${
          r.status === "waiting"
            ? isHost
              ? `<button class="btn btn-green btn-sm" id="btnStartBingo">${
                  r.participants.every((p) => p.is_ready) && r.participants.length >= 2
                    ? `▶ 게임 시작 (${r.participants.length}명)`
                    : `⚡ 강제 시작 (${r.participants.length}명)`
                }</button>`
              : `<button class="btn btn-cyan btn-sm" id="btnReadyBingo">준비 전환</button>`
            : ""
        }
      </div>
      ${
        r.status === "waiting" && isHost
          ? `<div class="small muted" style="margin-bottom:8px;">※ 방장은 인원이 덜 모여도 바로 시작할 수 있으며, AI와 혼자 대결하려면 상단 <strong>🤖 혼자 하기 (AI)</strong> 탭을 이용하세요.</div>`
          : ""
      }
      ${r.participants
        .map(
          (p) => `
        <div class="list-item ${p.is_turn ? "is-turn-row" : ""}">
          <div>
            <span>${esc(p.avatar_emoji)}</span>
            <strong>${esc(p.nickname)}</strong>
            ${p.is_host && !r.is_local ? `<span class="badge b-amber">방장</span>` : ""}
            ${p.is_ai ? `<span class="badge b-purple">AI</span>` : ""}
            ${p.is_turn ? `<span class="badge b-green">👈 현재 차례</span>` : ""}
          </div>
          <div class="row">
            ${
              r.status === "waiting"
                ? `<span class="badge ${p.is_ready ? "b-green" : "b-purple"}">${p.is_ready ? "준비 완료" : "대기 중"}</span>`
                : `<span class="badge b-cyan">${p.bingo_lines}줄</span>${p.finish_rank ? `<span class="badge b-amber">${p.finish_rank}등</span>` : ""}`
            }
          </div>
        </div>`
        )
        .join("")}
      ${
        r.seed_hash
          ? `<div class="seed-box">
               🔒 <strong>공정성 시드 해시(SHA-256):</strong> ${esc(r.seed_hash)}
               ${r.raw_seed_revealed ? `<br/>✅ <strong>공개 원본 시드:</strong> ${esc(r.raw_seed_revealed)} (${r.seed_verified ? "무결성 검증 통과" : "불일치"})` : ""}
             </div>`
          : ""
      }
    </div>
  `;

  root.querySelector("#btnBingo3dToggle")?.addEventListener("click", () => {
    st.view3d = st.view3d === false ? true : false;
    sfx.playClick();
    const sc = root.querySelector("#bingo3dScene");
    const btn = root.querySelector("#btnBingo3dToggle");
    if (sc) sc.classList.toggle("is-3d", st.view3d);
    if (btn) {
      btn.textContent = st.view3d ? "🧊 3D" : "📐 2D";
      btn.classList.toggle("btn-cyan", st.view3d);
    }
  });

  root.querySelector("#btnCopyBingoInv")?.addEventListener("click", async () => {
    await shareOrCopyLink(`FRIENDS BINGO ${size}×${size}`, invLink, () =>
      ctx.toast(`초대 링크가 복사되었습니다! 친구에게 공유하세요.`, "ok")
    );
  });

  root.querySelector("#btnLeaveBingo").addEventListener("click", async () => {
    clearBingoAiTimer(st);
    if (r.is_local) {
      localBingo.leave(r.room_code);
    } else {
      await api.bingoLeave(r.room_code).catch(() => {});
    }
    if (st.wsClose) st.wsClose();
    st.wsClose = null;
    st.room = null;
    st.lastPickedNum = null;
    renderBingoView(root, ctx);
  });

  const btnStart = root.querySelector("#btnStartBingo");
  if (btnStart) {
    btnStart.addEventListener("click", async () => {
      try {
        st.room = await api.bingoStart(r.room_code);
        sfx.playDraw();
        renderBingoRoom(root, ctx);
      } catch (e) { ctx.toast(e.message, "err"); }
    });
  }

  const btnReady = root.querySelector("#btnReadyBingo");
  if (btnReady) {
    btnReady.addEventListener("click", async () => {
      try {
        st.room = await api.bingoReady(r.room_code);
        sfx.playClick();
        renderBingoRoom(root, ctx);
      } catch (e) { ctx.toast(e.message, "err"); }
    });
  }

  const doRestartBingo = async (nextSize) => {
    clearBingoAiTimer(st);
    st.lastPickedNum = null;
    try {
      st.room = r.is_local
        ? localBingo.restart(r.room_code, nextSize, null)
        : await api.bingoRestart(r.room_code, null, nextSize);
      sfx.playDraw();
      renderBingoRoom(root, ctx);
    } catch (e) { ctx.toast(e.message, "err"); }
  };

  root.querySelector("#btnRestart5")?.addEventListener("click", () => doRestartBingo(5));
  root.querySelector("#btnRestart7")?.addEventListener("click", () => doRestartBingo(7));

  // 내 차례에 빙고판 숫자 칸 클릭 → 로컬 AI 또는 서버로 선택 전송!
  root.querySelectorAll("[data-bnum]").forEach((btn) => {
    btn.addEventListener("click", async () => {
      const n = Number(btn.dataset.bnum);
      if (!n || r.status !== "playing") return;
      if (!r.is_my_turn) {
        sfx.playError();
        return ctx.toast(`지금은 ${r.current_turn_nickname}의 차례입니다!`, "err");
      }
      try {
        const updated = r.is_local
          ? localBingo.selectMyNumber(r.room_code, n)
          : await api.bingoSelect(r.room_code, n);
        st.room = updated;
        st.lastPickedNum = n;
        sfx.playCheck();
        if (updated.status === "finished") {
          if (r.is_local) syncBingoLocalFinish(updated, ctx);
          const myRes = (updated.results || []).find((x) => x.user_id === meId);
          if (!r.is_local || myRes?.won) {
            sfx.playFanfare();
            launchConfetti();
            if (r.is_local) ctx.toast("🏆 축하합니다! AI를 이기고 빙고 우승!", "ok");
          } else {
            sfx.playError();
            ctx.toast(`아쉽지만 ${updated.results?.[0]?.nickname || "AI"}의 우승입니다!`, "err");
          }
        }
        renderBingoRoom(root, ctx);
      } catch (e) {
        sfx.playError();
        ctx.toast(e.message, "err");
      }
    });
  });

  if (r.my_board) {
    bindBoardZoom(root, st);
  }

  if (r.is_local && r.status === "playing" && r.is_ai_turn) {
    scheduleLocalBingoAiTurn(root, ctx);
  }
}
