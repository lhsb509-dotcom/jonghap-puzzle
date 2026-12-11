/**
 * OMOK 탭: 15×15 표준 오목 — 귀여운 동물 캐릭터 얼굴 바둑알(3종 세트) + AI(3단계) + 친구 실시간 1:1 대결.
 * - 부분 DOM 갱신(syncOmokRoomUI)으로 착수·미리보기 시 화면 위아래 흔들림 0px!
 * - 뷰포트 높이 연동 원목 바둑판으로 바둑판과 착수 스위치가 하나의 창에 고정 표시!
 */
import { api, buildInviteLink, connectRoomWS, esc, shareOrCopyLink } from "../api.js?v=20";
import { localOmok } from "../localEngine.js?v=20";
import { launchConfetti, sfx } from "../sound.js?v=20";

const AI_META = [
  { key: "easy", ico: "🟢", name: "쉬움 AI", desc: "입문자용 · 편하게 대국" },
  { key: "medium", ico: "🔵", name: "보통 AI", desc: "균형 잡힌 공수 대결" },
  { key: "hard", ico: "🔴", name: "고수 AI", desc: "2수 앞 위협 탐색" },
];

const RULE_META = [
  { key: "renju", ico: "🛡️", name: "렌주룰", desc: "흑 3·3/4·4/장목 금수 · 정통" },
  { key: "free", ico: "✨", name: "자유룰", desc: "금수 없음 · 5목 먼저 완성" },
];

const ANIMAL_THEMES = [
  {
    key: "cat_rabbit",
    label: "🐱 고양이 vs 🐰 토끼",
    blackIco: "🐱",
    whiteIco: "🐰",
    blackName: "까만 고양이",
    whiteName: "하얀 토끼",
  },
  {
    key: "bear_chick",
    label: "🐻 곰돌이 vs 🐥 병아리",
    blackIco: "🐻",
    whiteIco: "🐥",
    blackName: "갈색 곰돌이",
    whiteName: "노란 병아리",
  },
  {
    key: "panda_fox",
    label: "🐼 판다 vs 🦊 여우",
    blackIco: "🐼",
    whiteIco: "🦊",
    blackName: "아기 판다",
    whiteName: "주황 여우",
  },
];

const COL_LABELS = "ABCDEFGHIJKLMNO";

function coordText(r, c) {
  return `${COL_LABELS[c] || ""}${15 - r}`;
}

function getAnimalTheme(st) {
  let key = st.animalTheme;
  if (!key) {
    try {
      key = localStorage.getItem("sgame_omok_animal") || "cat_rabbit";
    } catch (_) {
      key = "cat_rabbit";
    }
    st.animalTheme = key;
  }
  return ANIMAL_THEMES.find((t) => t.key === key) || ANIMAL_THEMES[0];
}

function setAnimalTheme(st, key) {
  st.animalTheme = key;
  try {
    localStorage.setItem("sgame_omok_animal", key);
  } catch (_) {}
}

export function renderOmokView(root, ctx) {
  const st = ctx.state.omok;
  if (st.room) {
    renderOmokRoom(root, ctx);
    return;
  }

  const sub = st.sub || "ai";
  const aiLevel = st.aiLevel || "medium";
  const rule = st.rule || "renju";
  const myStone = st.playerStone || 1;
  const theme = getAnimalTheme(st);

  root.innerHTML = `
    <div class="sub-pills">
      <button class="sub-pill ${sub === "ai" ? "active" : ""}" data-osub="ai">🤖 AI와 혼자 하기</button>
      <button class="sub-pill ${sub === "pvp" ? "active" : ""}" data-osub="pvp">⚔️ 친구와 1:1 대결</button>
    </div>
    <div id="omokBody"></div>
  `;

  root.querySelectorAll("[data-osub]").forEach((btn) => {
    btn.addEventListener("click", () => {
      st.sub = btn.dataset.osub;
      sfx.playClick();
      renderOmokView(root, ctx);
    });
  });

  const body = root.querySelector("#omokBody");

  const renderAnimalPicker = () => `
    <label class="label">🐾 동물 바둑알 캐릭터 선택</label>
    <div class="grid-3" style="margin-bottom:10px;">
      ${ANIMAL_THEMES.map(
        (t) => `
        <button class="lucky-tile ${theme.key === t.key ? "tile-active" : ""}" data-oanimal="${t.key}" style="padding:8px 6px; text-align:center;">
          <div style="font-size:20px; line-height:1.1;">${t.blackIco}${t.whiteIco}</div>
          <div class="t-name" style="font-size:11px; margin-top:3px;">${t.blackName.split(" ")[1]}·${t.whiteName.split(" ")[1]}</div>
        </button>`
      ).join("")}
    </div>
  `;

  if (sub === "ai") {
    body.innerHTML = `
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">${theme.blackIco}${theme.whiteIco} 15×15 동물 오목 — AI 대국</h3>
          <span class="badge b-amber">랭킹 연동</span>
        </div>
        <p class="muted small" style="margin-top:0;">귀여운 동물 캐릭터 바둑알로 AI와 대결하세요! 렌주룰에서는 선공 금수(3·3/4·4/장목) 위치가 ✕로 표시됩니다.</p>

        ${renderAnimalPicker()}

        <label class="label">AI 난이도 선택</label>
        <div class="grid-3" style="margin-bottom:10px;">
          ${AI_META.map(
            (m) => `
            <button class="lucky-tile ${aiLevel === m.key ? "tile-active" : ""}" data-ailevel="${m.key}" style="padding:9px 7px;">
              <div class="t-ico" style="font-size:19px;">${m.ico}</div>
              <div class="t-name" style="font-size:13px;">${m.name}</div>
              <div class="t-desc">${m.desc}</div>
            </button>`
          ).join("")}
        </div>

        <label class="label">오목 규칙 선택</label>
        <div class="grid-2" style="margin-bottom:10px;">
          ${RULE_META.map(
            (r) => `
            <button class="lucky-tile ${rule === r.key ? "tile-active" : ""}" data-orule="${r.key}" style="padding:9px;">
              <div class="t-ico" style="font-size:19px;">${r.ico}</div>
              <div class="t-name">${r.name}</div>
              <div class="t-desc">${r.desc}</div>
            </button>`
          ).join("")}
        </div>

        <label class="label">내 캐릭터 (선공 / 후공)</label>
        <div class="grid-2" style="margin-bottom:12px;">
          <button class="lucky-tile ${myStone === 1 ? "tile-active" : ""}" data-ostone="1" style="padding:9px;">
            <div class="t-ico" style="font-size:20px;">${theme.blackIco}</div>
            <div class="t-name">${theme.blackName} (선공)</div>
            <div class="t-desc">먼저 첫 수를 둡니다</div>
          </button>
          <button class="lucky-tile ${myStone === 2 ? "tile-active-pink" : ""}" data-ostone="2" style="padding:9px;">
            <div class="t-ico" style="font-size:20px;">${theme.whiteIco}</div>
            <div class="t-name">${theme.whiteName} (후공)</div>
            <div class="t-desc">AI가 천원에 먼저 둡니다</div>
          </button>
        </div>

        <button class="btn btn-green btn-lg btn-block" id="btnStartOmokAi">
          ▶ [${AI_META.find((x) => x.key === aiLevel)?.name || "보통 AI"}] 동물 오목 시작!
        </button>
      </div>
    `;

    body.querySelectorAll("[data-oanimal]").forEach((b) =>
      b.addEventListener("click", () => {
        setAnimalTheme(st, b.dataset.oanimal);
        sfx.playClick();
        renderOmokView(root, ctx);
      })
    );
    body.querySelectorAll("[data-ailevel]").forEach((b) =>
      b.addEventListener("click", () => {
        st.aiLevel = b.dataset.ailevel;
        sfx.playClick();
        renderOmokView(root, ctx);
      })
    );
    body.querySelectorAll("[data-orule]").forEach((b) =>
      b.addEventListener("click", () => {
        st.rule = b.dataset.orule;
        sfx.playClick();
        renderOmokView(root, ctx);
      })
    );
    body.querySelectorAll("[data-ostone]").forEach((b) =>
      b.addEventListener("click", () => {
        st.playerStone = Number(b.dataset.ostone);
        sfx.playClick();
        renderOmokView(root, ctx);
      })
    );
    body.querySelector("#btnStartOmokAi").addEventListener("click", () => {
      try {
        // 0ms 브라우저 로컬 AI 엔진으로 즉시 대국 시작 (외부 망에서도 지연 0!)
        const rm = localOmok.startAi(ctx.user, st.aiLevel || "medium", st.rule || "renju", st.playerStone || 1);
        sfx.playDraw();
        enterOmokRoom(rm, root, ctx);
      } catch (e) {
        ctx.toast(e.message, "err");
      }
    });
    return;
  }

  // --- 친구와 1:1 실시간 오목 대결 로비 ---
  body.innerHTML = `
    <div class="card">
      <div class="card-head">
        <h3 class="card-title">⚔️ 동물 오목 친구 1:1 대결</h3>
        <span class="badge b-pink">15×15 · 2인</span>
      </div>
      <p class="muted small" style="margin-top:0;">방장이 선공(${theme.blackIco}), 입장한 친구가 후공(${theme.whiteIco})으로 대결하며 재대국 시 공평하게 교대됩니다.</p>
      ${renderAnimalPicker()}
      <label class="label">대결방 규칙 선택</label>
      <div class="grid-2" style="margin-bottom:10px;">
        ${RULE_META.map(
          (r) => `
          <button class="lucky-tile ${rule === r.key ? "tile-active" : ""}" data-pvprule="${r.key}" style="padding:10px;">
            <div class="t-ico" style="font-size:20px;">${r.ico}</div>
            <div class="t-name">${r.name}</div>
            <div class="t-desc">${r.desc}</div>
          </button>`
        ).join("")}
      </div>
      <button class="btn btn-primary btn-block" id="btnCreateOmokPvp">
        ⚔️ [${RULE_META.find((x) => x.key === rule)?.name || "렌주룰"}] 오목 대결방 만들기
      </button>
    </div>

    <div class="card">
      <div class="card-head">
        <h3 class="card-title">🟢 열려 있는 오목 대결방</h3>
        <button class="btn btn-sm" id="btnRefreshOmokRooms">↻ 새로고침</button>
      </div>
      <div id="openOmokRoomsBox"><div class="muted small">열려 있는 오목 방을 불러오는 중...</div></div>
    </div>

    <div class="card">
      <h3 class="card-title">🔢 방 번호(숫자)로 참가</h3>
      <div class="row" style="margin-top:8px;">
        <input id="omokJoinCode" class="input" inputmode="numeric" style="flex:1; font-weight:800; letter-spacing:2px;" placeholder="방 번호 숫자 4자리 입력" />
        <button class="btn btn-cyan" id="btnJoinOmok">입장</button>
      </div>
    </div>
  `;

  body.querySelectorAll("[data-oanimal]").forEach((b) =>
    b.addEventListener("click", () => {
      setAnimalTheme(st, b.dataset.oanimal);
      sfx.playClick();
      renderOmokView(root, ctx);
    })
  );
  body.querySelectorAll("[data-pvprule]").forEach((b) =>
    b.addEventListener("click", () => {
      st.rule = b.dataset.pvprule;
      sfx.playClick();
      renderOmokView(root, ctx);
    })
  );

  const loadOmokRooms = async () => {
    const box = body.querySelector("#openOmokRoomsBox");
    if (!box) return;
    try {
      const res = await api.omokRooms();
      const rooms = res.rooms || [];
      if (!rooms.length) {
        box.innerHTML = `<div class="muted small">열려 있는 오목 대결방이 없습니다. 위에서 방을 만들고 친구에게 초대 링크를 보내 보세요!</div>`;
        return;
      }
      box.innerHTML = rooms
        .map(
          (rm) => `
          <div class="list-item">
            <div class="row" style="gap:10px;">
              <span class="room-num-pill">${esc(rm.room_code)}</span>
              <div>
                <strong>${theme.blackIco}${theme.whiteIco} 오목 1:1 (${rm.rule === "renju" ? "렌주룰" : "자유룰"})</strong>
                <div class="small muted">방장 ${esc(rm.host_nickname)} · ${rm.player_count}/2명</div>
              </div>
            </div>
            ${rm.can_join ? `<button class="btn btn-green btn-sm" data-quick-ojoin="${esc(rm.room_code)}">바로 입장</button>` : `<span class="badge b-amber">대국 중</span>`}
          </div>`
        )
        .join("");

      box.querySelectorAll("[data-quick-ojoin]").forEach((btn) => {
        btn.addEventListener("click", async () => {
          try {
            const joined = await api.omokJoin(btn.dataset.quickOjoin);
            enterOmokRoom(joined, root, ctx);
          } catch (e) {
            ctx.toast(e.message, "err");
          }
        });
      });
    } catch (e) {
      box.innerHTML = `<div class="muted small">${esc(e.message)}</div>`;
    }
  };
  loadOmokRooms();
  body.querySelector("#btnRefreshOmokRooms").addEventListener("click", loadOmokRooms);

  body.querySelector("#btnCreateOmokPvp").addEventListener("click", async () => {
    try {
      const rm = await api.omokCreate({ rule: st.rule || "renju" });
      sfx.playDraw();
      enterOmokRoom(rm, root, ctx);
    } catch (e) {
      ctx.toast(e.message, "err");
    }
  });
  body.querySelector("#btnJoinOmok").addEventListener("click", async () => {
    const code = body.querySelector("#omokJoinCode").value.trim();
    if (!code) return ctx.toast("방 번호를 입력하세요.", "err");
    try {
      const rm = await api.omokJoin(code);
      sfx.playDraw();
      enterOmokRoom(rm, root, ctx);
    } catch (e) {
      ctx.toast(e.message, "err");
    }
  });
}

export function enterOmokRoom(rm, root, ctx) {
  const st = ctx.state.omok;
  if (st.wsClose) st.wsClose();
  st.wsClose = null;
  st.room = rm;
  st.pending = null;
  if (st.confirmTap === undefined) st.confirmTap = true;

  if (rm.mode === "pvp") {
    st.wsClose = connectRoomWS("omok", rm.room_code, async (msg) => {
      if (msg?.type === "snapshot") return;
      try {
        const fresh = await api.omokState(rm.room_code);
        if (fresh.status === "closed") {
          if (st.wsClose) st.wsClose();
          st.wsClose = null;
          st.room = null;
          st.pending = null;
          ctx.toast("상대방이 대국방을 닫아 처음 화면으로 이동했습니다.");
          if (ctx.state.tab === "omok") renderOmokView(root, ctx);
          return;
        }
        const prevMoves = st.room?.move_count || 0;
        const prevStatus = st.room?.status;
        st.room = fresh;
        if (fresh.move_count > prevMoves) sfx.playStone();
        if (prevStatus !== "finished" && fresh.status === "finished") {
          if (fresh.winner_stone === fresh.my_stone) {
            sfx.playFanfare();
            launchConfetti();
          } else {
            sfx.playCheck();
          }
        }
        if (ctx.state.tab === "omok") syncOmokRoomUI(root, ctx);
      } catch (_) {}
    });
  }
  renderOmokRoom(root, ctx);
}

function renderOmokRoom(root, ctx) {
  const st = ctx.state.omok;
  const r = st.room;
  if (!r) {
    renderOmokView(root, ctx);
    return;
  }

  root.innerHTML = `
    <div class="card omok-stage-card" data-omok-room="${esc(r.room_code)}">
      <div class="card-head omok-head-compact">
        <div style="min-width:0;">
          <h3 class="card-title" id="omokRoomTitle"></h3>
          <div class="small muted" id="omokMoveMeta"></div>
        </div>
        <div class="row" style="gap:5px; flex-shrink:0;">
          <button class="btn btn-sm" id="btnCycleAnimal" title="동물 바둑알 캐릭터 변경">🐾</button>
          ${r.mode === "pvp" ? `<button class="btn btn-cyan btn-sm" id="btnCopyOmokInv">🔗 초대</button>` : ""}
          <button class="btn btn-sm" id="btnLeaveOmok">← 처음으로</button>
        </div>
      </div>

      <!-- 선공 동물 vs 후공 동물 플레이어 바 (1줄 고정) -->
      <div class="omok-players-bar">
        <div class="omok-player-pill" id="omokBlackPill">
          <span class="omok-animal-badge" id="omokBlackIco">🐱</span>
          <span class="omok-player-name" id="omokBlackName"></span>
          <span class="badge b-cyan hidden" id="omokBlackMe" style="padding:1px 5px;">나</span>
        </div>
        <span class="small muted" style="font-weight:900;">VS</span>
        <div class="omok-player-pill" id="omokWhitePill">
          <span class="omok-animal-badge" id="omokWhiteIco">🐰</span>
          <span class="omok-player-name" id="omokWhiteName"></span>
          <span class="badge b-cyan hidden" id="omokWhiteMe" style="padding:1px 5px;">나</span>
        </div>
      </div>

      <!-- 고정 1줄 턴 / 상태 배너 (높이 변동 0px!) -->
      <div class="turn-banner omok-turn-fixed" id="omokTurnBanner"></div>

      <!-- 15x15 원목 오목판 (뷰포트 높이 자동 맞춤) -->
      <div class="omok-board-frame">
        <canvas id="omokCanvas" class="omok-canvas"></canvas>
      </div>

      <!-- 하단 고정 컨트롤 & 착수 스위치 (바둑판과 한 화면에 함께 표시) -->
      <div class="omok-action-bar">
        <div id="omokPlayActions">
          <button class="btn btn-green btn-block omok-confirm-btn" id="btnConfirmOmokMove"></button>
          <div class="row omok-ctrl-row">
            <label class="small muted omok-confirm-toggle">
              <input type="checkbox" id="chkOmokConfirm" />
              <span>미리보기 착수</span>
            </label>
            <div class="row" style="gap:5px;">
              ${r.mode === "ai" ? `<button class="btn btn-sm" id="btnUndoOmok">↩ 무르기</button>` : ""}
              ${r.mode === "ai" ? `<button class="btn btn-cyan btn-sm" id="btnRestartOmokMid">🔄 새 판</button>` : ""}
              <button class="btn btn-danger btn-sm" id="btnResignOmok">🏳️ 기권</button>
            </div>
          </div>
        </div>

        <div id="omokFinishActions" class="hidden">
          <div class="row" style="gap:6px;">
            <button class="btn btn-green" style="flex:1;" id="btnRestartOmokWin"></button>
            <button class="btn" id="btnDoneOmokHome">← 처음으로</button>
          </div>
        </div>
      </div>
    </div>
  `;

  const canvas = root.querySelector("#omokCanvas");

  root.querySelector("#btnCycleAnimal").addEventListener("click", () => {
    const cur = getAnimalTheme(st);
    const idx = ANIMAL_THEMES.findIndex((t) => t.key === cur.key);
    const next = ANIMAL_THEMES[(idx + 1) % ANIMAL_THEMES.length];
    setAnimalTheme(st, next.key);
    sfx.playClick();
    syncOmokRoomUI(root, ctx);
    ctx.toast(`🐾 캐릭터 변경: ${next.label}`);
  });

  const syncOmokLocalFinish = (doneRm) => {
    if (!doneRm?.is_local || doneRm.status !== "finished") return;
    const won = doneRm.winner_stone === doneRm.my_stone;
    const draw = doneRm.winner_stone === 3;
    const bonus = won ? ({ easy: 10, medium: 25, hard: 50 }[doneRm.ai_level] || 20) : 0;
    api
      .recordLocalResult({
        game_category: "omok",
        sub_mode: `ai:${doneRm.ai_level}`,
        won,
        completed: true,
        score: (won ? 50 : draw ? 20 : 10) + bonus,
        activity_points: won ? 25 : draw ? 12 : 8,
        meta: { rule: doneRm.rule, ai_level: doneRm.ai_level, moves: doneRm.move_count, draw },
      })
      .catch(() => {});
  };

  const leaveOmok = async () => {
    if (st.room?.is_local) localOmok.leave(st.room.room_code);
    else await api.omokLeave(st.room.room_code).catch(() => {});
    if (st.wsClose) st.wsClose();
    st.wsClose = null;
    st.room = null;
    st.pending = null;
    sfx.playClick();
    renderOmokView(root, ctx);
  };
  root.querySelector("#btnLeaveOmok").addEventListener("click", leaveOmok);
  root.querySelector("#btnDoneOmokHome").addEventListener("click", leaveOmok);

  root.querySelector("#btnCopyOmokInv")?.addEventListener("click", async () => {
    const invLink = buildInviteLink("omok", st.room.room_code);
    await shareOrCopyLink("종합퍼즐 동물 오목 1:1 대결", invLink, () =>
      ctx.toast(`오목 방 #${st.room.room_code} 초대 링크가 복사되었습니다!`, "ok")
    );
  });

  const doRestart = async () => {
    if (st.busy) return;
    st.busy = true;
    try {
      st.room = st.room?.is_local ? localOmok.restart(st.room.room_code) : await api.omokRestart(st.room.room_code);
      st.pending = null;
      sfx.playDraw();
      syncOmokRoomUI(root, ctx);
      ctx.toast("새 동물 오목 대국을 시작합니다!", "ok");
    } catch (e) {
      ctx.toast(e.message, "err");
    } finally {
      st.busy = false;
    }
  };
  root.querySelector("#btnRestartOmokWin").addEventListener("click", doRestart);
  root.querySelector("#btnRestartOmokMid")?.addEventListener("click", doRestart);

  root.querySelector("#btnUndoOmok")?.addEventListener("click", async () => {
    if (st.busy) return;
    st.busy = true;
    try {
      st.room = st.room?.is_local ? localOmok.undo(st.room.room_code) : await api.omokUndo(st.room.room_code);
      st.pending = null;
      sfx.playUndo();
      syncOmokRoomUI(root, ctx);
      ctx.toast("이전 수를 물렀습니다.", "ok");
    } catch (e) {
      ctx.toast(e.message, "err");
    } finally {
      st.busy = false;
    }
  });

  root.querySelector("#btnResignOmok").addEventListener("click", async () => {
    if (!window.confirm("정말 기권하시겠습니까?")) return;
    try {
      st.room = st.room?.is_local ? localOmok.resign(st.room.room_code) : await api.omokResign(st.room.room_code);
      st.pending = null;
      sfx.playError();
      syncOmokLocalFinish(st.room);
      syncOmokRoomUI(root, ctx);
    } catch (e) {
      ctx.toast(e.message, "err");
    }
  });

  root.querySelector("#chkOmokConfirm").addEventListener("change", (e) => {
    st.confirmTap = e.currentTarget.checked;
    st.pending = null;
    sfx.playClick();
    syncOmokRoomUI(root, ctx);
  });

  const submitMove = async (row, col) => {
    const curRoom = st.room;
    if (!curRoom || st.busy || !curRoom.is_my_turn) return;
    st.busy = true;
    sfx.playStone();
    const prevMoveCount = curRoom.move_count || 0;
    try {
      const updated = curRoom.is_local
        ? localOmok.move(curRoom.room_code, row, col)
        : await api.omokMove(curRoom.room_code, row, col);
      st.room = updated;
      st.pending = null;
      if (updated.mode === "ai" && updated.move_count >= prevMoveCount + 2) {
        setTimeout(() => sfx.playStone(), 160);
      }
      if (updated.status === "finished") {
        syncOmokLocalFinish(updated);
        if (updated.winner_stone === updated.my_stone) {
          setTimeout(() => {
            sfx.playFanfare();
            launchConfetti();
          }, 180);
          ctx.toast("🏆 오목 승리! 5목을 완성했습니다!", "ok");
        } else if (updated.winner_stone === 3) {
          ctx.toast("무승부입니다!");
        } else {
          setTimeout(() => sfx.playError(), 220);
          ctx.toast("아쉽지만 패배했습니다! 다시 도전해 보세요.", "err");
        }
      }
      syncOmokRoomUI(root, ctx);
    } catch (e) {
      sfx.playError();
      ctx.toast(e.message, "err");
      st.pending = null;
      syncOmokRoomUI(root, ctx);
    } finally {
      st.busy = false;
    }
  };

  root.querySelector("#btnConfirmOmokMove").addEventListener("click", () => {
    if (st.pending) submitMove(st.pending.r, st.pending.c);
  });

  canvas.addEventListener("click", (ev) => {
    const curRoom = st.room;
    if (!curRoom || curRoom.status !== "playing" || !curRoom.is_my_turn || st.busy) return;
    const rect = canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;
    const size = rect.width;
    const pad = size * 0.055;
    const cell = (size - pad * 2) / 14;
    const col = Math.round((x - pad) / cell);
    const row = Math.round((y - pad) / cell);
    if (row < 0 || row >= 15 || col < 0 || col >= 15) return;
    if (curRoom.board[row][col] !== 0) return;

    const forbiddenSet = new Set((curRoom.forbidden_cells || []).map(([fr, fc]) => `${fr}-${fc}`));
    if (forbiddenSet.has(`${row}-${col}`)) {
      sfx.playError();
      ctx.toast("🚫 렌주룰 선공 금수 위치(3·3 / 4·4 / 장목)입니다!", "err");
      return;
    }

    const confirmTap = st.confirmTap !== false;
    if (!confirmTap) {
      submitMove(row, col);
      return;
    }
    if (st.pending && st.pending.r === row && st.pending.c === col) {
      submitMove(row, col);
    } else {
      st.pending = { r: row, c: col };
      sfx.playClick();
      syncOmokRoomUI(root, ctx);
    }
  });

  if (st.resizeHandler) window.removeEventListener("resize", st.resizeHandler);
  st.resizeHandler = () => {
    if (ctx.state.tab === "omok" && st.room && document.getElementById("omokCanvas")) {
      drawOmokBoard(document.getElementById("omokCanvas"), st.room, st.pending, getAnimalTheme(st).key);
    }
  };
  window.addEventListener("resize", st.resizeHandler);

  syncOmokRoomUI(root, ctx);
}

function syncOmokRoomUI(root, ctx) {
  const st = ctx.state.omok;
  const r = st.room;
  if (!r) return;
  const card = root.querySelector(".omok-stage-card");
  if (!card || card.dataset.omokRoom !== r.room_code) {
    renderOmokRoom(root, ctx);
    return;
  }

  const theme = getAnimalTheme(st);
  const bp = r.black_player;
  const wp = r.white_player;
  const isFinished = r.status === "finished";
  const isWaiting = r.status === "waiting";
  const isPlaying = r.status === "playing";
  const myStone = r.my_stone;
  const myIco = myStone === 1 ? theme.blackIco : theme.whiteIco;
  const confirmTap = st.confirmTap !== false;

  const titleEl = card.querySelector("#omokRoomTitle");
  const metaEl = card.querySelector("#omokMoveMeta");
  if (titleEl) titleEl.textContent = r.mode === "ai" ? `🤖 동물 오목 (${r.ai_label})` : `⚔️ 오목 방 #${r.room_code}`;
  if (metaEl) metaEl.textContent = `${r.rule === "renju" ? "렌주룰(선공 금수)" : "자유룰"} · ${r.move_count}수 · R${r.round_no}`;

  const bIco = card.querySelector("#omokBlackIco");
  const wIco = card.querySelector("#omokWhiteIco");
  if (bIco) bIco.textContent = theme.blackIco;
  if (wIco) wIco.textContent = theme.whiteIco;
  const cycleBtn = card.querySelector("#btnCycleAnimal");
  if (cycleBtn) cycleBtn.textContent = `${theme.blackIco}${theme.whiteIco}`;

  card.querySelector("#omokBlackPill")?.classList.toggle("turn-active", isPlaying && r.turn_stone === 1);
  card.querySelector("#omokWhitePill")?.classList.toggle("turn-active", isPlaying && r.turn_stone === 2);

  const bName = card.querySelector("#omokBlackName");
  const wName = card.querySelector("#omokWhiteName");
  if (bName) bName.textContent = bp ? bp.nickname : "대기 중";
  if (wName) wName.textContent = wp ? wp.nickname : "친구 대기 중...";
  card.querySelector("#omokBlackMe")?.classList.toggle("hidden", myStone !== 1);
  card.querySelector("#omokWhiteMe")?.classList.toggle("hidden", myStone !== 2);

  const banner = card.querySelector("#omokTurnBanner");
  if (banner) {
    banner.classList.remove("my-turn", "wait-turn", "win-turn");
    if (isWaiting) {
      banner.classList.add("wait-turn");
      banner.textContent = `⏳ 친구가 방 #${r.room_code}에 입장하면 시작됩니다`;
    } else if (isFinished) {
      banner.classList.add("win-turn");
      if (r.winner_stone === 3) {
        banner.textContent = "🤝 무승부! (225수 완국)";
      } else {
        const wNameTxt = r.winner_stone === 1 ? bp?.nickname || theme.blackName : wp?.nickname || theme.whiteName;
        const winIco = r.winner_stone === 1 ? theme.blackIco : theme.whiteIco;
        banner.textContent =
          myStone && r.winner_stone === myStone
            ? `🏆 승리! ${winIco} ${wNameTxt} 5목 완성!`
            : `${winIco} ${wNameTxt} 승리!`;
      }
    } else if (r.is_my_turn) {
      banner.classList.add("my-turn");
      banner.textContent = st.pending
        ? `${myIco} ${coordText(st.pending.r, st.pending.c)} 선택됨 — 다시 탭하거나 아래 버튼!`
        : `${myIco} 내 차례! 바둑판 교차점을 누르세요`;
    } else {
      banner.classList.add("wait-turn");
      banner.textContent = `⏳ 상대(${r.turn_stone === 1 ? theme.blackIco : theme.whiteIco}) 생각 중...`;
    }
  }

  card.querySelector("#omokPlayActions")?.classList.toggle("hidden", !isPlaying);
  card.querySelector("#omokFinishActions")?.classList.toggle("hidden", !isFinished);

  const confirmBtn = card.querySelector("#btnConfirmOmokMove");
  if (confirmBtn) {
    confirmBtn.classList.toggle("hidden", !confirmTap);
    confirmBtn.disabled = !r.is_my_turn || !st.pending;
    confirmBtn.textContent = st.pending
      ? `${myIco} ${coordText(st.pending.r, st.pending.c)} 여기 두기!`
      : "바둑판에서 둘 위치를 선택하세요";
  }

  const chk = card.querySelector("#chkOmokConfirm");
  if (chk) chk.checked = confirmTap;

  const undoBtn = card.querySelector("#btnUndoOmok");
  if (undoBtn) undoBtn.disabled = !r.can_undo;

  const winRestartBtn = card.querySelector("#btnRestartOmokWin");
  if (winRestartBtn) {
    winRestartBtn.textContent = r.mode === "pvp" ? "🔄 선공/후공 교대 재대국" : "🔄 다시 대국하기";
  }

  drawOmokBoard(card.querySelector("#omokCanvas"), r, st.pending, theme.key);
}

/**
 * 귀여운 입체 동물 캐릭터 얼굴 바둑알 벡터 드로잉!
 */
function drawAnimalStone(ctx, x, y, rad, stone, themeKey, alpha = 1) {
  ctx.save();
  ctx.globalAlpha = alpha;

  // 부드러운 바닥 그림자
  ctx.beginPath();
  ctx.arc(x + 1.2, y + 2.2, rad * 0.96, 0, Math.PI * 2);
  ctx.fillStyle = "rgba(42, 22, 6, 0.34)";
  ctx.fill();

  let animal = "cat";
  if (themeKey === "cat_rabbit") animal = stone === 1 ? "cat" : "rabbit";
  else if (themeKey === "bear_chick") animal = stone === 1 ? "bear" : "chick";
  else animal = stone === 1 ? "panda" : "fox";

  // 1) 귀 / 깃털 먼저 그리기
  if (animal === "cat") {
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(x + dir * rad * 0.25, y - rad * 0.65);
      ctx.lineTo(x + dir * rad * 0.78, y - rad * 1.06);
      ctx.lineTo(x + dir * rad * 0.85, y - rad * 0.3);
      ctx.closePath();
      ctx.fillStyle = "#1e293b";
      ctx.fill();
      // 귀 안쪽 분홍
      ctx.beginPath();
      ctx.moveTo(x + dir * rad * 0.38, y - rad * 0.62);
      ctx.lineTo(x + dir * rad * 0.7, y - rad * 0.9);
      ctx.lineTo(x + dir * rad * 0.73, y - rad * 0.42);
      ctx.closePath();
      ctx.fillStyle = "#f9a8d4";
      ctx.fill();
    }
  } else if (animal === "rabbit") {
    for (const dir of [-1, 1]) {
      ctx.save();
      ctx.translate(x + dir * rad * 0.42, y - rad * 0.9);
      ctx.rotate(dir * 0.18);
      ctx.beginPath();
      ctx.ellipse(0, 0, rad * 0.25, rad * 0.48, 0, 0, Math.PI * 2);
      ctx.fillStyle = "#ffffff";
      ctx.fill();
      ctx.strokeStyle = "#cbd5e1";
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(0, rad * 0.04, rad * 0.13, rad * 0.32, 0, 0, Math.PI * 2);
      ctx.fillStyle = "#fbcfe8";
      ctx.fill();
      ctx.restore();
    }
  } else if (animal === "bear" || animal === "panda") {
    const earCol = animal === "bear" ? "#6b3d1e" : "#111827";
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.arc(x + dir * rad * 0.66, y - rad * 0.66, rad * 0.34, 0, Math.PI * 2);
      ctx.fillStyle = earCol;
      ctx.fill();
      if (animal === "bear") {
        ctx.beginPath();
        ctx.arc(x + dir * rad * 0.66, y - rad * 0.66, rad * 0.17, 0, Math.PI * 2);
        ctx.fillStyle = "#d6a472";
        ctx.fill();
      }
    }
  } else if (animal === "chick") {
    // 앙증맞은 머리 깃털
    ctx.beginPath();
    ctx.ellipse(x - rad * 0.1, y - rad * 0.95, rad * 0.16, rad * 0.25, -0.3, 0, Math.PI * 2);
    ctx.ellipse(x + rad * 0.14, y - rad * 0.92, rad * 0.14, rad * 0.22, 0.35, 0, Math.PI * 2);
    ctx.fillStyle = "#facc15";
    ctx.fill();
  } else if (animal === "fox") {
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.moveTo(x + dir * rad * 0.2, y - rad * 0.66);
      ctx.lineTo(x + dir * rad * 0.84, y - rad * 1.08);
      ctx.lineTo(x + dir * rad * 0.88, y - rad * 0.28);
      ctx.closePath();
      ctx.fillStyle = "#ea580c";
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(x + dir * rad * 0.38, y - rad * 0.64);
      ctx.lineTo(x + dir * rad * 0.72, y - rad * 0.9);
      ctx.lineTo(x + dir * rad * 0.74, y - rad * 0.4);
      ctx.closePath();
      ctx.fillStyle = "#fef3c7";
      ctx.fill();
    }
  }

  // 2) 입체 둥근 얼굴 본체
  const g = ctx.createRadialGradient(x - rad * 0.28, y - rad * 0.3, rad * 0.1, x, y, rad);
  if (animal === "cat") {
    g.addColorStop(0, "#475569");
    g.addColorStop(0.45, "#1e293b");
    g.addColorStop(1, "#090d16");
  } else if (animal === "rabbit" || animal === "panda") {
    g.addColorStop(0, "#ffffff");
    g.addColorStop(0.75, "#f8fafc");
    g.addColorStop(1, "#d6e0ea");
  } else if (animal === "bear") {
    g.addColorStop(0, "#b87948");
    g.addColorStop(0.6, "#8a5228");
    g.addColorStop(1, "#5c3314");
  } else if (animal === "chick") {
    g.addColorStop(0, "#fef08a");
    g.addColorStop(0.65, "#facc15");
    g.addColorStop(1, "#eab308");
  } else {
    g.addColorStop(0, "#fb923c");
    g.addColorStop(0.65, "#ea580c");
    g.addColorStop(1, "#c2410c");
  }
  ctx.beginPath();
  ctx.arc(x, y, rad, 0, Math.PI * 2);
  ctx.fillStyle = g;
  ctx.fill();

  // 외곽선 (밝은 돌이 바둑판 위에서 또렷하게!)
  ctx.strokeStyle =
    animal === "rabbit" || animal === "panda"
      ? "#94a3b8"
      : animal === "chick"
      ? "#ca8a04"
      : "rgba(15, 23, 42, 0.55)";
  ctx.lineWidth = 1.1;
  ctx.stroke();

  // 3) 얼굴 세부 무늬 (곰 주둥이 / 판다 눈패치 / 여우 하얀 볼)
  if (animal === "bear") {
    ctx.beginPath();
    ctx.ellipse(x, y + rad * 0.24, rad * 0.36, rad * 0.26, 0, 0, Math.PI * 2);
    ctx.fillStyle = "#f5d7b0";
    ctx.fill();
  } else if (animal === "panda") {
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(x + dir * rad * 0.34, y - rad * 0.04, rad * 0.24, rad * 0.2, dir * 0.25, 0, Math.PI * 2);
      ctx.fillStyle = "#111827";
      ctx.fill();
    }
  } else if (animal === "fox") {
    for (const dir of [-1, 1]) {
      ctx.beginPath();
      ctx.ellipse(x + dir * rad * 0.44, y + rad * 0.32, rad * 0.38, rad * 0.26, dir * -0.2, 0, Math.PI * 2);
      ctx.fillStyle = "#fff7ed";
      ctx.fill();
    }
  }

  // 4) 반짝이는 눈
  for (const dir of [-1, 1]) {
    const ex = x + dir * rad * 0.34;
    const ey = y - rad * 0.06;
    ctx.beginPath();
    ctx.arc(ex, ey, rad * 0.145, 0, Math.PI * 2);
    ctx.fillStyle = animal === "cat" ? "#fde047" : "#111827";
    ctx.fill();
    if (animal === "cat") {
      ctx.beginPath();
      ctx.arc(ex, ey, rad * 0.08, 0, Math.PI * 2);
      ctx.fillStyle = "#090d16";
      ctx.fill();
    }
    // 눈 반짝이 하이라이트
    ctx.beginPath();
    ctx.arc(ex - rad * 0.04, ey - rad * 0.045, rad * 0.055, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
  }

  // 5) 분홍 볼터치
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.ellipse(x + dir * rad * 0.56, y + rad * 0.18, rad * 0.16, rad * 0.1, 0, 0, Math.PI * 2);
    ctx.fillStyle = animal === "cat" ? "rgba(244, 114, 182, 0.55)" : "rgba(251, 113, 133, 0.5)";
    ctx.fill();
  }

  // 6) 코 / 부리 / 귀여운 입
  if (animal === "chick") {
    ctx.beginPath();
    ctx.moveTo(x - rad * 0.16, y + rad * 0.12);
    ctx.lineTo(x + rad * 0.16, y + rad * 0.12);
    ctx.lineTo(x, y + rad * 0.34);
    ctx.closePath();
    ctx.fillStyle = "#f97316";
    ctx.fill();
  } else {
    ctx.beginPath();
    ctx.ellipse(x, y + rad * 0.14, rad * 0.12, rad * 0.085, 0, 0, Math.PI * 2);
    ctx.fillStyle = animal === "cat" || animal === "rabbit" ? "#f472b6" : "#1f2937";
    ctx.fill();

    // 귀여운 ω 입
    ctx.strokeStyle = animal === "cat" ? "#e2e8f0" : "#475569";
    ctx.lineWidth = Math.max(0.9, rad * 0.08);
    ctx.lineCap = "round";
    ctx.beginPath();
    ctx.arc(x - rad * 0.1, y + rad * 0.25, rad * 0.1, 0.1, Math.PI * 0.85);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x + rad * 0.1, y + rad * 0.25, rad * 0.1, Math.PI * 0.15, Math.PI * 0.9);
    ctx.stroke();
  }

  ctx.restore();
}

function drawOmokBoard(canvas, room, pending, themeKey = "cat_rabbit") {
  if (!canvas) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const availW = (canvas.parentElement?.clientWidth || 360) - 10;
  const availH = Math.max(248, (window.innerHeight || 800) - 348);
  const cssSize = Math.floor(Math.max(248, Math.min(388, availW, availH)));
  canvas.style.width = `${cssSize}px`;
  canvas.style.height = `${cssSize}px`;
  canvas.width = Math.round(cssSize * dpr);
  canvas.height = Math.round(cssSize * dpr);

  const ctx = canvas.getContext("2d");
  ctx.scale(dpr, dpr);

  const size = cssSize;
  const pad = size * 0.06;
  const cell = (size - pad * 2) / 14;
  const isDark = document.documentElement.getAttribute("data-theme") === "dark";

  // 1) 따뜻한 원목 보드 배경
  const bgGrad = ctx.createLinearGradient(0, 0, size, size);
  if (isDark) {
    bgGrad.addColorStop(0, "#b8844c");
    bgGrad.addColorStop(0.5, "#a67139");
    bgGrad.addColorStop(1, "#8d5c2b");
  } else {
    bgGrad.addColorStop(0, "#f5d491");
    bgGrad.addColorStop(0.5, "#e8bc6b");
    bgGrad.addColorStop(1, "#d9a54e");
  }
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, size, size);

  ctx.strokeStyle = "rgba(120, 68, 22, 0.06)";
  ctx.lineWidth = 1;
  for (let y = 6; y < size; y += 9) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(size, y + Math.sin(y * 0.1) * 2);
    ctx.stroke();
  }

  // 2) 15x15 격자선
  ctx.strokeStyle = "#5c3412";
  for (let i = 0; i < 15; i++) {
    const pos = pad + i * cell;
    ctx.lineWidth = i === 0 || i === 14 ? 1.8 : 1;
    ctx.beginPath();
    ctx.moveTo(pad, pos);
    ctx.lineTo(size - pad, pos);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(pos, pad);
    ctx.lineTo(pos, size - pad);
    ctx.stroke();
  }

  // 3) 5개 화점
  ctx.fillStyle = "#4a270b";
  for (const [hr, hc] of [[3, 3], [3, 11], [7, 7], [11, 3], [11, 11]]) {
    ctx.beginPath();
    ctx.arc(pad + hc * cell, pad + hr * cell, Math.max(2.6, cell * 0.14), 0, Math.PI * 2);
    ctx.fill();
  }

  // 4) 렌주룰 금수 ✕ 표시
  if (room.status === "playing" && room.forbidden_cells?.length) {
    ctx.strokeStyle = "rgba(220, 38, 38, 0.85)";
    ctx.lineWidth = 2;
    const rad = cell * 0.24;
    for (const [fr, fc] of room.forbidden_cells) {
      const fx = pad + fc * cell;
      const fy = pad + fr * cell;
      ctx.beginPath();
      ctx.moveTo(fx - rad, fy - rad);
      ctx.lineTo(fx + rad, fy + rad);
      ctx.moveTo(fx + rad, fy - rad);
      ctx.lineTo(fx - rad, fy + rad);
      ctx.stroke();
    }
  }

  // 5) 승리 5목 황금 연결선 (돌 아래쪽에 먼저 깔아서 얼굴을 가리지 않게!)
  const winSet = new Set((room.win_line || []).map(([wr, wc]) => `${wr}-${wc}`));
  if (room.win_line && room.win_line.length >= 5) {
    const first = room.win_line[0];
    const last = room.win_line[room.win_line.length - 1];
    ctx.save();
    ctx.strokeStyle = "#facc15";
    ctx.lineWidth = 6;
    ctx.lineCap = "round";
    ctx.shadowColor = "rgba(250, 204, 21, 0.9)";
    ctx.shadowBlur = 12;
    ctx.beginPath();
    ctx.moveTo(pad + first[1] * cell, pad + first[0] * cell);
    ctx.lineTo(pad + last[1] * cell, pad + last[0] * cell);
    ctx.stroke();
    ctx.restore();
  }

  // 6) 동물 캐릭터 얼굴 바둑알 그리기
  const board = room.board || [];
  const stoneRad = cell * 0.45;
  for (let r = 0; r < 15; r++) {
    for (let c = 0; c < 15; c++) {
      const v = board[r]?.[c] || 0;
      if (v === 1 || v === 2) {
        const sx = pad + c * cell;
        const sy = pad + r * cell;
        drawAnimalStone(ctx, sx, sy, stoneRad, v, themeKey, 1);
        if (winSet.has(`${r}-${c}`)) {
          ctx.beginPath();
          ctx.arc(sx, sy, stoneRad + 2, 0, Math.PI * 2);
          ctx.strokeStyle = "#facc15";
          ctx.lineWidth = 2.4;
          ctx.stroke();
        }
      }
    }
  }

  // 7) 마지막 착수 위치: 동물 얼굴을 가리지 않는 외곽 레드 글로우 링 + 상단 점!
  if (room.last_move) {
    const lx = pad + room.last_move.c * cell;
    const ly = pad + room.last_move.r * cell;
    ctx.save();
    ctx.beginPath();
    ctx.arc(lx, ly, stoneRad + 1.8, 0, Math.PI * 2);
    ctx.strokeStyle = "#ef4444";
    ctx.lineWidth = 2.2;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(lx + stoneRad * 0.72, ly + stoneRad * 0.72, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = "#ef4444";
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();
  }

  // 8) 미리보기 동물 돌 (고스트 스톤 + 십자 조준선)
  if (pending && room.is_my_turn && board[pending.r]?.[pending.c] === 0) {
    const px = pad + pending.c * cell;
    const py = pad + pending.r * cell;
    ctx.save();
    ctx.strokeStyle = "rgba(14, 165, 233, 0.85)";
    ctx.lineWidth = 1.4;
    ctx.setLineDash([3, 3]);
    ctx.beginPath();
    ctx.moveTo(pad, py);
    ctx.lineTo(size - pad, py);
    ctx.moveTo(px, pad);
    ctx.lineTo(px, size - pad);
    ctx.stroke();
    ctx.restore();

    drawAnimalStone(ctx, px, py, stoneRad, room.my_stone || 1, themeKey, 0.62);
    ctx.beginPath();
    ctx.arc(px, py, stoneRad + 1.5, 0, Math.PI * 2);
    ctx.strokeStyle = "#0ea5e9";
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}
