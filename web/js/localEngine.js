/**
 * 종합퍼즐 — 브라우저 내장 0ms 로컬 게임 엔진 (스도쿠 혼자하기/데일리 + 15×15 동물 오목 AI).
 * - 서버 왕복(네트워크 지연) 없이 모든 수·힌트·아이템·AI 응수를 0~10ms 만에 즉시 처리!
 * - 터널 끊김이나 약한 외부 모바일 망(오프라인 포함)에서도 끊김 없이 플레이 가능!
 */

// ============================================================================
// 1. 공통 시드 난수 & 유틸
// ============================================================================
function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hashSeed(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function shuffleWith(arr, rng) {
  const out = arr.slice();
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// ============================================================================
// 2. 0ms 스도쿠 로컬 엔진 (유일해 검증 + 20단계 개인 미션 + 4실수 20초 가림 + 4종 아이템)
// ============================================================================
const SDK_BLANKS = { easy: 32, medium: 42, hard: 48, expert: 53 };
const SDK_FREE_LIMIT = 3;
const SDK_MAX_HINTS = 3;
const SDK_HIDE_SEC = 20;
const SDK_FREEZE_SEC = 20;
const SDK_ITEMS = {
  reveal_hidden: { ico: "👁️", name: "히든 해제" },
  auto_fill: { ico: "⚡", name: "찬스 원샷" },
  shield: { ico: "🛡️", name: "실수 방어막" },
  time_freeze: { ico: "❄️", name: "시간 동결" },
};
const SDK_ITEM_KEYS = Object.keys(SDK_ITEMS);

const SDK_CHAPTER_THEMES = [
  { grade: "초급", tier: "easy",   ico: "🌱", name: "새싹 산책로",    bossIco: "🎁", bossTitle: "새싹 선물 관문" },
  { grade: "초급", tier: "easy",   ico: "🍬", name: "캔디 언덕",      bossIco: "🍭", bossTitle: "캔디 언덕 수호자" },
  { grade: "초급", tier: "easy",   ico: "🍀", name: "클로버 마을",    bossIco: "💠", bossTitle: "초급 졸업 관문" },
  { grade: "중급", tier: "medium", ico: "🧭", name: "슈가 협곡",      bossIco: "⚡", bossTitle: "슈가 협곡 돌파" },
  { grade: "중급", tier: "medium", ico: "🧁", name: "크림 타워",      bossIco: "🏅", bossTitle: "크림 타워 마스터" },
  { grade: "중급", tier: "medium", ico: "✨", name: "별사탕 다리",    bossIco: "🌟", bossTitle: "별사탕 수호자" },
  { grade: "중급", tier: "medium", ico: "🎯", name: "초콜릿 성벽",    bossIco: "🎖️", bossTitle: "중급 졸업 관문" },
  { grade: "상급", tier: "hard",   ico: "🔥", name: "루비 왕국",      bossIco: "🧊", bossTitle: "루비 왕국 챔피언" },
  { grade: "상급", tier: "expert", ico: "💎", name: "크리스탈 궁전",  bossIco: "👑", bossTitle: "크리스탈 제왕" },
  { grade: "상급", tier: "expert", ico: "🏆", name: "천공의 정상",    bossIco: "🐉", bossTitle: "그랜드마스터 관문" },
];

export const SUDOKU_CHARACTERS = [
  { id: "candy_kid",  emoji: "😄", badge: "⭐", name: "캔디 스마일",     title: "명랑 모험가" },
  { id: "sweet_girl", emoji: "👧", badge: "🎀", name: "슈가 소녀",       title: "달콤 퍼즐러" },
  { id: "cat",        emoji: "🐱", badge: "🐾", name: "초코 냥이",       title: "날쌘 추론가" },
  { id: "rabbit",     emoji: "🐰", badge: "🥕", name: "크림 토끼",       title: "점프 대장" },
  { id: "fox",        emoji: "🦊", badge: "✨", name: "카라멜 여우",     title: "천재 전략가" },
  { id: "panda",      emoji: "🐼", badge: "🎋", name: "밀크 판다",       title: "느긋한 고수" },
  { id: "bear",       emoji: "🐻", badge: "🍯", name: "허니 곰돌이",     title: "든든한 수호자" },
  { id: "chick",      emoji: "🐥", badge: "🌼", name: "레몬 병아리",     title: "행운의 요정" },
  { id: "unicorn",    emoji: "🦄", badge: "🌈", name: "유니콘 스타",     title: "환상의 마스터" },
  { id: "wizard",     emoji: "🧙", badge: "🔮", name: "별빛 마법사",     title: "숫자 연금술사" },
  { id: "royal",      emoji: "👸", badge: "👑", name: "로열 프린세스",   title: "왕국 챔피언" },
  { id: "dragon",     emoji: "🐉", badge: "🔥", name: "젤리 드래곤",     title: "전설의 정복자" },
];

export const SUDOKU_FRAMES = [
  { id: "mint_candy",  name: "민트 캔디",     cls: "frame-mint-candy" },
  { id: "pink_sugar",  name: "핑크 슈가",     cls: "frame-pink-sugar" },
  { id: "gold_crown",  name: "골드 크라운",   cls: "frame-gold-crown" },
  { id: "ice_crystal", name: "크리스탈 블루", cls: "frame-ice-crystal" },
  { id: "neon_violet", name: "네온 퍼플",     cls: "frame-neon-violet" },
  { id: "rainbow_pop", name: "레인보우 팝",   cls: "frame-rainbow-pop" },
];

const SDK_CHAR_KEY = "sgame_sudoku_char_v1";

export const sudokuCharacterStore = {
  load() {
    try {
      const raw = JSON.parse(localStorage.getItem(SDK_CHAR_KEY) || "{}");
      const charObj = SUDOKU_CHARACTERS.find((c) => c.id === raw.charId) || SUDOKU_CHARACTERS[0];
      const frameObj = SUDOKU_FRAMES.find((f) => f.id === raw.frameId) || SUDOKU_FRAMES[0];
      const customName = typeof raw.customName === "string" ? raw.customName.slice(0, 14) : "";
      return {
        charId: charObj.id,
        frameId: frameObj.id,
        customName,
        char: charObj,
        frame: frameObj,
      };
    } catch (_) {
      return {
        charId: SUDOKU_CHARACTERS[0].id,
        frameId: SUDOKU_FRAMES[0].id,
        customName: "",
        char: SUDOKU_CHARACTERS[0],
        frame: SUDOKU_FRAMES[0],
      };
    }
  },
  save(patch = {}) {
    const cur = this.load();
    const next = {
      charId: patch.charId || cur.charId,
      frameId: patch.frameId || cur.frameId,
      customName: patch.customName !== undefined ? String(patch.customName || "").trim().slice(0, 14) : cur.customName,
    };
    try {
      localStorage.setItem(SDK_CHAR_KEY, JSON.stringify(next));
    } catch (_) {}
    return this.load();
  },
};

export function getSudokuStageMeta(stageNo = 1) {
  const stage = Math.max(1, Math.floor(Number(stageNo) || 1));
  const idx = stage - 1;
  const chapter = Math.floor(idx / 10) + 1;
  const subNo = (idx % 10) + 1;
  const ch = SDK_CHAPTER_THEMES[(chapter - 1) % SDK_CHAPTER_THEMES.length];
  const worldCycle = Math.floor((chapter - 1) / SDK_CHAPTER_THEMES.length);
  const isBoss = subNo === 10;
  const isHard = subNo === 5 || subNo === 8;
  const nodeKind = isBoss ? "boss" : isHard ? "hard" : "normal";

  let blanks;
  let grade;
  let tier;
  if (stage <= 30) {
    grade = "초급";
    tier = "easy";
    blanks = Math.round(20 + ((stage - 1) / 29) * 16);
  } else if (stage <= 70) {
    grade = "중급";
    tier = "medium";
    blanks = Math.round(37 + ((stage - 31) / 39) * 12);
  } else if (stage <= 100) {
    grade = "상급";
    tier = stage <= 85 ? "hard" : "expert";
    blanks = Math.round(50 + ((stage - 71) / 29) * 7);
  } else {
    // 101레벨 이후 무한 확장 월드: 캔디크러쉬형 웨이브 리듬 (일반 48~52 -> 하드 54~55 -> 보스 57)
    grade = `마스터 W${worldCycle + 1}`;
    tier = isBoss || isHard ? "expert" : "hard";
    const waveOffsets = [48, 49, 50, 51, 54, 49, 51, 55, 53, 57];
    blanks = waveOffsets[subNo - 1];
  }
  if (isHard && stage <= 90) blanks = Math.min(56, blanks + 2);
  if (isBoss && stage <= 95) blanks = Math.min(57, blanks + 3);

  const maxMistakes = stage <= 20 ? 3 : stage <= 65 ? 2 : isBoss && stage >= 90 ? 0 : 1;
  const maxHints = stage <= 15 ? 3 : stage <= 50 ? 2 : stage <= 85 ? 1 : isBoss ? 0 : 1;
  const targetSec = Math.min(960, Math.round(210 + Math.min(stage, 110) * 6.5));
  const cycleSuffix = worldCycle > 0 ? ` +${worldCycle}` : "";
  const title = isBoss
    ? `${ch.bossTitle}${cycleSuffix}`
    : isHard
    ? `해골 하드 챌린지 #${stage}`
    : `${ch.name}${cycleSuffix} · Step ${subNo}`;
  const ico = isBoss ? ch.bossIco : isHard ? "😈" : ch.ico;
  const coinReward = isBoss ? 120 : isHard ? 75 : 40;
  const hintTxt = maxHints === 0 ? "노힌트" : `힌트 ${maxHints}회 이하`;
  const mistTxt = maxMistakes === 0 ? "무실수" : `실수 ${maxMistakes}회 이하`;

  return {
    stage,
    chapter,
    grade,
    tier,
    tierLabel: grade,
    isBoss,
    isHard,
    nodeKind,
    coinReward,
    title,
    ico,
    blanks,
    targetSec,
    maxMistakes,
    maxHints,
    goal: `빈칸 ${blanks}개 · ${mistTxt} · ${hintTxt}`,
  };
}

export const SUDOKU_MISSION_STAGES = Array.from({ length: 100 }, (_, idx) => getSudokuStageMeta(idx + 1));

const SDK_MISSION_KEY = "sgame_sudoku_mission_v1";

export const sudokuMissionStore = {
  load() {
    try {
      const raw = JSON.parse(localStorage.getItem(SDK_MISSION_KEY) || "{}");
      // 레벨 상한 없이 클리어할수록 무한 확장!
      const unlocked = Math.max(1, Math.floor(Number(raw.unlocked || 1)));
      const stars = raw.stars && typeof raw.stars === "object" ? raw.stars : {};
      const bestTimes = raw.bestTimes && typeof raw.bestTimes === "object" ? raw.bestTimes : {};
      const coins = Math.max(0, Math.floor(Number(raw.coins ?? 150)));
      const winStreak = Math.max(0, Math.floor(Number(raw.winStreak || 0)));
      return { unlocked, stars, bestTimes, coins, hearts: 5, winStreak };
    } catch (_) {
      return { unlocked: 1, stars: {}, bestTimes: {}, coins: 150, hearts: 5, winStreak: 0 };
    }
  },
  recordClear(stageNo, starsEarned, elapsedSec) {
    const data = this.load();
    const meta = getSudokuStageMeta(stageNo);
    const k = String(stageNo);
    const prevStars = Number(data.stars[k] || 0);
    data.stars[k] = Math.max(prevStars, starsEarned);
    const prevTime = Number(data.bestTimes[k] || 0);
    if (!prevTime || elapsedSec < prevTime) data.bestTimes[k] = elapsedSec;
    const nextUnlock = stageNo + 1;
    const newlyUnlocked = nextUnlock > data.unlocked;
    if (newlyUnlocked) data.unlocked = nextUnlock;
    const coinsEarned = newlyUnlocked
      ? meta.coinReward + starsEarned * 15
      : Math.max(10, Math.round(meta.coinReward * 0.35));
    data.coins = (data.coins || 0) + coinsEarned;
    data.winStreak = (data.winStreak || 0) + 1;
    try {
      localStorage.setItem(SDK_MISSION_KEY, JSON.stringify(data));
    } catch (_) {}
    return {
      ...data,
      newlyUnlocked,
      coinsEarned,
      nextStage: stageNo + 1,
    };
  },
};

function sdkCountSolutions(board, limit = 2) {
  const rows = new Int32Array(9);
  const cols = new Int32Array(9);
  const boxes = new Int32Array(9);
  const empties = [];
  for (let r = 0; r < 9; r++) {
    for (let c = 0; c < 9; c++) {
      const v = board[r][c];
      if (v === 0) empties.push([r, c]);
      else {
        const bit = 1 << v;
        const b = Math.floor(r / 3) * 3 + Math.floor(c / 3);
        if ((rows[r] & bit) || (cols[c] & bit) || (boxes[b] & bit)) return 0;
        rows[r] |= bit;
        cols[c] |= bit;
        boxes[b] |= bit;
      }
    }
  }
  let found = 0;
  function dfs(idx) {
    if (found >= limit) return;
    if (idx === empties.length) {
      found++;
      return;
    }
    // MRV 선택
    let bestI = idx;
    let bestMask = 0;
    let bestCnt = 10;
    for (let i = idx; i < empties.length; i++) {
      const [r, c] = empties[i];
      const b = Math.floor(r / 3) * 3 + Math.floor(c / 3);
      const mask = (~(rows[r] | cols[c] | boxes[b])) & 0x3fe;
      if (mask === 0) return;
      let cnt = 0;
      for (let m = mask; m; m &= m - 1) cnt++;
      if (cnt < bestCnt) {
        bestCnt = cnt;
        bestMask = mask;
        bestI = i;
        if (cnt === 1) break;
      }
    }
    const tmp = empties[idx];
    empties[idx] = empties[bestI];
    empties[bestI] = tmp;
    const [r, c] = empties[idx];
    const b = Math.floor(r / 3) * 3 + Math.floor(c / 3);
    for (let v = 1; v <= 9; v++) {
      const bit = 1 << v;
      if (bestMask & bit) {
        rows[r] |= bit;
        cols[c] |= bit;
        boxes[b] |= bit;
        dfs(idx + 1);
        rows[r] ^= bit;
        cols[c] ^= bit;
        boxes[b] ^= bit;
        if (found >= limit) break;
      }
    }
    empties[bestI] = empties[idx];
    empties[idx] = tmp;
  }
  dfs(0);
  return found;
}

function generateLocalSudoku(difficulty = "medium", seedStr = null, customBlanks = null) {
  const rng = seedStr ? mulberry32(hashSeed(seedStr)) : Math.random;
  const pat = (r, c) => (3 * (r % 3) + Math.floor(r / 3) + c) % 9;
  const rGroups = shuffleWith([0, 1, 2], rng);
  const cGroups = shuffleWith([0, 1, 2], rng);
  const rows = rGroups.flatMap((g) => shuffleWith([0, 1, 2], rng).map((r) => g * 3 + r));
  const cols = cGroups.flatMap((g) => shuffleWith([0, 1, 2], rng).map((c) => g * 3 + c));
  const nums = shuffleWith([1, 2, 3, 4, 5, 6, 7, 8, 9], rng);
  const solution = rows.map((r) => cols.map((c) => nums[pat(r, c)]));
  const puzzle = solution.map((r) => r.slice());
  const targetBlanks = customBlanks != null ? Math.max(18, Math.min(60, Number(customBlanks))) : (SDK_BLANKS[difficulty] || 42);
  const coords = shuffleWith(
    Array.from({ length: 81 }, (_, k) => [Math.floor(k / 9), k % 9]),
    rng
  );
  let removed = 0;
  for (const [r, c] of coords) {
    if (removed >= targetBlanks) break;
    const backup = puzzle[r][c];
    puzzle[r][c] = 0;
    if (sdkCountSolutions(puzzle, 2) === 1) {
      removed++;
    } else {
      puzzle[r][c] = backup;
    }
  }
  return { puzzle, solution };
}

function sdkEvaluateMissionStars(stageMeta, elapsed, mistakes, hints) {
  if (!stageMeta) return null;
  let stars = 1;
  if (mistakes <= stageMeta.maxMistakes) stars = 2;
  if (mistakes <= stageMeta.maxMistakes && hints <= stageMeta.maxHints && elapsed <= stageMeta.targetSec) {
    stars = 3;
  }
  return stars;
}

function sdkScore(diff, elapsed, mistakes, hints) {
  const base = { easy: 150, medium: 260, hard: 400, expert: 600 }[diff] || 250;
  const speed = Math.max(0, 180 - Math.floor(elapsed / 3));
  return Math.max(50, base + speed - mistakes * 15 - hints * 25);
}

function sdkPruneHidden(list, nowSec) {
  return (list || []).filter((h) => Number(h.until) > nowSec);
}

function sdkBuildClientView(sess, extra = {}) {
  const nowSec = Date.now() / 1000;
  sess._hidden = sdkPruneHidden(sess._hidden, nowSec);
  const maskedPuzzle = sess._puzzle.map((r) => r.slice());
  const maskedCurrent = sess._current.map((r) => r.slice());
  const hiddenOut = [];
  for (const h of sess._hidden) {
    const rem = Math.min(SDK_HIDE_SEC, Math.max(1, Math.ceil(h.until - nowSec)));
    if (maskedPuzzle[h.row][h.col] !== 0) maskedPuzzle[h.row][h.col] = -1;
    maskedCurrent[h.row][h.col] = -1;
    hiddenOut.push({ row: h.row, col: h.col, until: h.until, remaining_sec: rem });
  }
  const claimed = new Set(sess._itemState.claimed);
  const qFails = sess._itemState.quest_fails;
  const specialsOut = [];
  for (const sp of sess._specials) {
    const key = `${sp.row}-${sp.col}`;
    if (claimed.has(key) || sess._current[sp.row][sp.col] > 0) continue;
    const fails = qFails[key] || 0;
    if (sp.kind === "quest" && fails >= 2) continue;
    specialsOut.push({
      row: sp.row,
      col: sp.col,
      kind: sp.kind,
      tries_left: Math.max(1, (sp.kind === "quest" ? 2 : 1) - fails),
    });
  }
  const freezeRem =
    sess._itemState.freeze_until > nowSec
      ? Math.max(0, Math.ceil(sess._itemState.freeze_until - nowSec))
      : 0;
  return {
    id: sess.id,
    is_local: true,
    mode: sess.mode,
    difficulty: sess.difficulty,
    mission_stage: sess.mission_stage || null,
    mission_result: sess.mission_result || null,
    daily_date: sess.daily_date,
    puzzle: maskedPuzzle,
    current: maskedCurrent,
    hidden_cells: hiddenOut,
    special_cells: specialsOut,
    items: { ...sess._itemState.items },
    shield_active: Boolean(sess._itemState.shield_active),
    streak: sess._itemState.streak,
    freeze_remaining_sec: freezeRem,
    frozen_bonus_sec: sess._itemState.frozen_bonus_sec,
    free_mistakes_limit: SDK_FREE_LIMIT,
    hide_penalty_seconds: SDK_HIDE_SEC,
    server_time: Math.round(nowSec * 100) / 100,
    mistakes: sess.mistakes,
    hints_used: sess.hints_used,
    max_hints: SDK_MAX_HINTS,
    hints_remaining: Math.max(0, SDK_MAX_HINTS - sess.hints_used),
    completed: sess.completed,
    failed: false,
    elapsed_seconds: sess.elapsed_seconds,
    score: sess.score,
    ...extra,
  };
}

function _finalizeLocalSudoku(sess, elapsedSec) {
  sess.completed = true;
  sess._hidden = [];
  sess.elapsed_seconds = Math.max(1, elapsedSec);
  const stageBonus = sess.mission_stage ? Math.min(2500, sess.mission_stage.stage * 20) : 0;
  sess.score = sdkScore(sess.difficulty, sess.elapsed_seconds, sess.mistakes, sess.hints_used) + stageBonus;
  if (sess.mission_stage && !sess.mission_result) {
    const stars = sdkEvaluateMissionStars(sess.mission_stage, sess.elapsed_seconds, sess.mistakes, sess.hints_used);
    const saved = sudokuMissionStore.recordClear(sess.mission_stage.stage, stars, sess.elapsed_seconds);
    sess.mission_result = {
      stage: sess.mission_stage.stage,
      stars,
      coinsEarned: saved.coinsEarned || 0,
      totalCoins: saved.coins || 0,
      newlyUnlocked: saved.newlyUnlocked,
      nextStage: saved.nextStage,
      unlocked: saved.unlocked,
    };
  }
}

export const localSudoku = {
  _sessions: new Map(),

  start(mode = "solo", difficulty = "medium", missionStageNo = null) {
    const stageMeta = missionStageNo != null ? getSudokuStageMeta(Number(missionStageNo)) : null;
    const diff = stageMeta
      ? stageMeta.tier
      : mode === "daily"
      ? "medium"
      : SDK_BLANKS[difficulty]
      ? difficulty
      : "medium";
    const today = new Date().toISOString().slice(0, 10);
    const seedStr = mode === "daily" ? `SUDOKU_DAILY_${today}` : null;
    const { puzzle, solution } = generateLocalSudoku(diff, seedStr, stageMeta ? stageMeta.blanks : null);
    const rng = seedStr ? mulberry32(hashSeed(seedStr + "_sp")) : Math.random;
    const empties = [];
    for (let r = 0; r < 9; r++) for (let c = 0; c < 9; c++) if (puzzle[r][c] === 0) empties.push([r, c]);
    const pickSp = shuffleWith(empties, rng);
    const specials = [
      ...pickSp.slice(0, 2).map(([row, col]) => ({ row, col, kind: "quest" })),
      ...pickSp.slice(2, 5).map(([row, col]) => ({ row, col, kind: "chance" })),
    ];
    const id = "loc_sdk_" + Math.random().toString(36).slice(2, 10);
    const sess = {
      id,
      mode,
      difficulty: diff,
      mission_stage: stageMeta,
      mission_result: null,
      daily_date: mode === "daily" ? today : "",
      _puzzle: puzzle,
      _solution: solution,
      _current: puzzle.map((r) => r.slice()),
      _hidden: [],
      _specials: specials,
      _itemState: {
        items: { reveal_hidden: 0, auto_fill: 0, shield: 0, time_freeze: 0 },
        shield_active: false,
        streak: 0,
        freeze_until: 0,
        frozen_bonus_sec: 0,
        claimed: [],
        quest_fails: {},
      },
      mistakes: 0,
      hints_used: 0,
      completed: false,
      elapsed_seconds: 0,
      score: 0,
    };
    this._sessions.set(id, sess);
    return sdkBuildClientView(sess);
  },

  startMission(stageNo = 1) {
    return this.start("solo", "easy", stageNo);
  },

  get(id) {
    const sess = this._sessions.get(id);
    if (!sess) throw new Error("스도쿠 세션을 찾을 수 없습니다.");
    return sdkBuildClientView(sess);
  },

  move(id, row, col, value, elapsed_seconds = 0) {
    const sess = this._sessions.get(id);
    if (!sess) throw new Error("스도쿠 세션을 찾을 수 없습니다.");
    if (sess.completed) return sdkBuildClientView(sess);
    const nowSec = Date.now() / 1000;
    sess._hidden = sdkPruneHidden(sess._hidden, nowSec);
    if (sess._puzzle[row][col] !== 0) throw new Error("초기 고정 칸은 변경할 수 없습니다.");
    if (sess._hidden.some((h) => h.row === row && h.col === col)) {
      throw new Error("20초간 가려진 숫자 칸은 잠시 후 다시 나타납니다.");
    }

    let isCorrect = true;
    let rejectReason = "";
    let shieldBlocked = false;
    const rewardEvents = [];

    if (value === 0) {
      sess._current[row][col] = 0;
    } else if (sess._solution[row][col] !== value) {
      isCorrect = false;
      if (sess._itemState.shield_active) {
        sess._itemState.shield_active = false;
        shieldBlocked = true;
        rejectReason = "🛡️ 실수 방어막 발동! 이번 오답과 페널티가 무효화되었습니다!";
      } else {
        sess._itemState.streak = 0;
        const key = `${row}-${col}`;
        const q = sess._specials.find((s) => s.row === row && s.col === col && s.kind === "quest");
        let qNote = "";
        if (q && !sess._itemState.claimed.includes(key)) {
          const fails = (sess._itemState.quest_fails[key] || 0) + 1;
          sess._itemState.quest_fails[key] = fails;
          qNote = fails >= 2 ? " (🎯 미션 종료)" : ` (🎯 미션 남은 기회 ${2 - fails}회)`;
        }
        sess.mistakes += 1;
        if (sess.mistakes > SDK_FREE_LIMIT) {
          const already = new Set(sess._hidden.map((h) => `${h.row}-${h.col}`));
          const cands = [];
          for (let r = 0; r < 9; r++) {
            for (let c = 0; c < 9; c++) {
              if (sess._current[r][c] > 0 && !already.has(`${r}-${c}`)) cands.push([r, c]);
            }
          }
          if (cands.length) {
            const [hr, hc] = cands[Math.floor(Math.random() * cands.length)];
            sess._hidden.push({ row: hr, col: hc, until: nowSec + SDK_HIDE_SEC });
          }
          rejectReason = `오답입니다(실수 ${sess.mistakes}회)! 기존 숫자 1개가 ${SDK_HIDE_SEC}초간 가려집니다.${qNote}`;
        } else {
          const rem = SDK_FREE_LIMIT - sess.mistakes;
          rejectReason = `오답입니다! (실수 ${sess.mistakes}/${SDK_FREE_LIMIT}${rem === 0 ? " · 다음부터 20초 가림!" : ""})${qNote}`;
        }
      }
    } else {
      const wasEmpty = sess._current[row][col] !== value;
      sess._current[row][col] = value;
      if (wasEmpty) {
        sess._itemState.streak += 1;
        const key = `${row}-${col}`;
        const sp = sess._specials.find((s) => s.row === row && s.col === col);
        if (sp && !sess._itemState.claimed.includes(key)) {
          if (sp.kind === "quest" && (sess._itemState.quest_fails[key] || 0) < 2) {
            sess._itemState.claimed.push(key);
            sess._itemState.items.reveal_hidden += 1;
            rewardEvents.push({ item: "reveal_hidden", label: "👁️ 히든 해제", source: "🎯 미션 칸 클리어!" });
          } else if (sp.kind === "chance") {
            sess._itemState.claimed.push(key);
            const pk = SDK_ITEM_KEYS[Math.floor(Math.random() * SDK_ITEM_KEYS.length)];
            sess._itemState.items[pk] += 1;
            rewardEvents.push({ item: pk, label: `${SDK_ITEMS[pk].ico} ${SDK_ITEMS[pk].name}`, source: "🎁 찬스 칸 대성공!" });
          }
        }
        if (sess._itemState.streak > 0 && sess._itemState.streak % 5 === 0) {
          const pk = SDK_ITEM_KEYS[Math.floor(Math.random() * SDK_ITEM_KEYS.length)];
          sess._itemState.items[pk] += 1;
          rewardEvents.push({
            item: pk,
            label: `${SDK_ITEMS[pk].ico} ${SDK_ITEMS[pk].name}`,
            source: `🔥 ${sess._itemState.streak}연속 정답 보너스!`,
          });
        }
      }
    }

    const waveCells = [];
    if (isCorrect && value > 0) {
      // 행·열·3×3 블록 중 방금 완성된 구역을 감지해 3D 도미노 웨이브 블룸 발동!
      const waveMap = new Map();
      const addWave = (wr, wc, dist) => {
        const k = `${wr}-${wc}`;
        if (!waveMap.has(k) || dist < waveMap.get(k)) waveMap.set(k, dist);
      };
      if (sess._current[row].every((v, c) => v === sess._solution[row][c])) {
        for (let c = 0; c < 9; c++) addWave(row, c, Math.abs(c - col));
      }
      if (sess._current.every((rArr, r) => rArr[col] === sess._solution[r][col])) {
        for (let r = 0; r < 9; r++) addWave(r, col, Math.abs(r - row));
      }
      const br = Math.floor(row / 3) * 3;
      const bc = Math.floor(col / 3) * 3;
      let boxDone = true;
      for (let r = br; r < br + 3; r++) {
        for (let c = bc; c < bc + 3; c++) {
          if (sess._current[r][c] !== sess._solution[r][c]) boxDone = false;
        }
      }
      if (boxDone) {
        for (let r = br; r < br + 3; r++) {
          for (let c = bc; c < bc + 3; c++) {
            addWave(r, c, Math.abs(r - row) + Math.abs(c - col));
          }
        }
      }
      for (const [k, dist] of waveMap.entries()) {
        const [wr, wc] = k.split("-").map(Number);
        waveCells.push({ r: wr, c: wc, delay: dist });
      }
    }

    const done = sess._current.every((rArr, r) => rArr.every((v, c) => v === sess._solution[r][c]));
    const eff = Math.max(1, elapsed_seconds - sess._itemState.frozen_bonus_sec);
    sess.elapsed_seconds = done ? eff : Math.max(0, elapsed_seconds);
    if (done) {
      _finalizeLocalSudoku(sess, eff);
    }

    return sdkBuildClientView(sess, {
      last_move_correct: isCorrect,
      reject_reason: rejectReason,
      shield_blocked: shieldBlocked,
      reward_events: rewardEvents,
      wave_cells: waveCells,
    });
  },

  hint(id, row = null, col = null) {
    const sess = this._sessions.get(id);
    if (!sess) throw new Error("스도쿠 세션을 찾을 수 없습니다.");
    if (sess.completed) return sdkBuildClientView(sess);
    if (sess.hints_used >= SDK_MAX_HINTS) {
      throw new Error(`힌트는 한 판에 최대 ${SDK_MAX_HINTS}회까지만 사용할 수 있습니다.`);
    }
    const empties = [];
    for (let r = 0; r < 9; r++) {
      for (let c = 0; c < 9; c++) {
        if (sess._current[r][c] !== sess._solution[r][c]) empties.push([r, c]);
      }
    }
    if (!empties.length) return sdkBuildClientView(sess);
    let tr = empties[0][0];
    let tc = empties[0][1];
    if (row != null && col != null && empties.some(([r, c]) => r === row && c === col)) {
      tr = row;
      tc = col;
    }
    sess._current[tr][tc] = sess._solution[tr][tc];
    sess.hints_used += 1;
    const done = sess._current.every((rArr, r) => rArr.every((v, c) => v === sess._solution[r][c]));
    if (done) {
      _finalizeLocalSudoku(sess, Math.max(1, sess.elapsed_seconds));
    }
    return sdkBuildClientView(sess, { hint_cell: { row: tr, col: tc, value: sess._solution[tr][tc] } });
  },

  useItem(id, item_type, row = null, col = null, elapsed_seconds = 0) {
    const sess = this._sessions.get(id);
    if (!sess) throw new Error("스도쿠 세션을 찾을 수 없습니다.");
    const nowSec = Date.now() / 1000;
    sess._hidden = sdkPruneHidden(sess._hidden, nowSec);
    if ((sess._itemState.items[item_type] || 0) < 1) {
      throw new Error("보유 중인 아이템이 없습니다.");
    }
    let msg = "";
    if (item_type === "reveal_hidden") {
      if (!sess._hidden.length) throw new Error("현재 20초 가려진 숫자 칸이 없습니다.");
      sess._hidden = [];
      sess._itemState.items[item_type] -= 1;
      msg = "👁️ 히든 해제 발동! 가려졌던 숫자가 즉시 복구되었습니다!";
    } else if (item_type === "auto_fill") {
      const empties = [];
      for (let r = 0; r < 9; r++) {
        for (let c = 0; c < 9; c++) {
          if (sess._puzzle[r][c] === 0 && sess._current[r][c] !== sess._solution[r][c]) empties.push([r, c]);
        }
      }
      if (!empties.length) throw new Error("채울 빈칸이 남아 있지 않습니다.");
      let [tr, tc] = empties[Math.floor(Math.random() * empties.length)];
      if (row != null && col != null && empties.some(([r, c]) => r === row && c === col)) {
        tr = row;
        tc = col;
      }
      sess._current[tr][tc] = sess._solution[tr][tc];
      sess._itemState.items[item_type] -= 1;
      msg = "⚡ 찬스 원샷 발동! 정답 숫자 1칸이 채워졌습니다!";
    } else if (item_type === "shield") {
      if (sess._itemState.shield_active) throw new Error("이미 실수 방어막이 활성화되어 있습니다.");
      sess._itemState.shield_active = true;
      sess._itemState.items[item_type] -= 1;
      msg = "🛡️ 실수 방어막 활성화! 다음 오답 1회를 막아줍니다!";
    } else if (item_type === "time_freeze") {
      sess._itemState.freeze_until = Math.max(nowSec, sess._itemState.freeze_until) + SDK_FREEZE_SEC;
      sess._itemState.frozen_bonus_sec += SDK_FREEZE_SEC;
      sess._itemState.items[item_type] -= 1;
      msg = `❄️ 시간 동결 발동! ${SDK_FREEZE_SEC}초간 타이머가 정지됩니다!`;
    }
    const done = sess._current.every((rArr, r) => rArr.every((v, c) => v === sess._solution[r][c]));
    if (done) {
      _finalizeLocalSudoku(sess, Math.max(1, elapsed_seconds - sess._itemState.frozen_bonus_sec));
    }
    return sdkBuildClientView(sess, { item_used_message: msg });
  },
};

// ============================================================================
// 3. 0ms 15×15 오목 AI 로컬 엔진 (10단계 개인 미션 AI + 자유룰/렌주룰)
// ============================================================================
const OMOK_SIZE = 15;
const DIRS = [
  [0, 1],
  [1, 0],
  [1, 1],
  [1, -1],
];
const OMOK_AI_LABELS = { easy: "쉬움 AI", medium: "보통 AI", hard: "고수 AI" };

const OMOK_CHAPTER_THEMES = [
  { grade: "초급", tier: "easy",   ico: "🐣", name: "병아리 도장",   bossIco: "🐥", bossTitle: "병아리 대장" },
  { grade: "초급", tier: "easy",   ico: "🐰", name: "토끼 수련장",   bossIco: "🐇", bossTitle: "토끼 수련관장" },
  { grade: "초급", tier: "easy",   ico: "🐱", name: "고양이 입문",   bossIco: "🐈", bossTitle: "초급 고양이 사범" },
  { grade: "중급", tier: "medium", ico: "🐶", name: "강아지 정석",   bossIco: "🦮", bossTitle: "중급 정석 수호자" },
  { grade: "중급", tier: "medium", ico: "🦊", name: "여우 전략가",   bossIco: "🦊", bossTitle: "50단계 여우 책사" },
  { grade: "중급", tier: "medium", ico: "🐻", name: "곰돌이 기사",   bossIco: "🐻‍❄️", bossTitle: "중급 기사단장" },
  { grade: "중급", tier: "medium", ico: "🐼", name: "판다 사범",     bossIco: "🥋", bossTitle: "중급 졸업 사범" },
  { grade: "상급", tier: "hard",   ico: "🐺", name: "늑대 고수",     bossIco: "🌙", bossTitle: "상급 늑대 군주" },
  { grade: "상급", tier: "hard",   ico: "🦁", name: "사자 달인",     bossIco: "👑", bossTitle: "상급 사자 제왕" },
  { grade: "상급", tier: "hard",   ico: "🐉", name: "천년용 전설",   bossIco: "🐉", bossTitle: "100단계 오목의 신" },
];

export const OMOK_MISSION_STAGES = Array.from({ length: 100 }, (_, idx) => {
  const stage = idx + 1;
  const chIdx = Math.floor(idx / 10);
  const subNo = (idx % 10) + 1;
  const ch = OMOK_CHAPTER_THEMES[chIdx];
  const isBoss = subNo === 10;

  // 1~15단계: 자유룰 / 16~100단계: 렌주룰 정통
  const rule = stage <= 15 ? "free" : "renju";
  // 초반 선공 위주 -> 중/상급 선공·후공 교대 도전
  const playerStone = stage <= 10 ? 1 : stage % 3 === 0 ? 2 : 1;

  let aiCfg;
  if (stage <= 30) {
    const t = (stage - 1) / 29;
    aiCfg = {
      radius: stage <= 8 ? 1 : 2,
      defW: +(0.45 + t * 0.47).toFixed(2),
      blockChance: +(0.55 + t * 0.43).toFixed(2),
      topK: stage <= 6 ? 6 : stage <= 14 ? 4 : stage <= 22 ? 3 : 2,
      noise: Math.round(200 - t * 175),
      depth2: false,
    };
  } else if (stage <= 70) {
    const t = (stage - 31) / 39;
    const useD2 = stage >= 45;
    aiCfg = {
      radius: 2,
      defW: +(0.93 + t * 0.19).toFixed(2),
      blockChance: 1.0,
      topK: 1,
      noise: Math.round(22 - t * 15),
      depth2: useD2,
      depth2Top: useD2 ? Math.round(3 + ((stage - 45) / 25) * 4) : 0,
      oppLimit: useD2 ? Math.round(8 + ((stage - 45) / 25) * 5) : 0,
      counterW: useD2 ? +(0.35 + ((stage - 45) / 25) * 0.16).toFixed(2) : 0,
    };
  } else {
    const t = (stage - 71) / 29;
    aiCfg = {
      radius: 2,
      defW: +(1.13 + t * 0.14).toFixed(2),
      blockChance: 1.0,
      topK: 1,
      noise: Math.max(1, Math.round(6 - t * 5)),
      depth2: true,
      depth2Top: Math.round(8 + t * 6),
      oppLimit: Math.round(14 + t * 8),
      counterW: +(0.52 + t * 0.23).toFixed(2),
    };
  }

  const title = isBoss ? ch.bossTitle : `${ch.name} #${subNo}`;
  const ico = isBoss ? ch.bossIco : ch.ico;
  const ruleTxt = rule === "renju" ? "렌주룰" : "자유룰";
  const turnTxt = playerStone === 1 ? "내 선공(흑)" : "내 후공(백)";
  const aiDesc = aiCfg.depth2 ? `2수 앞 탐색 AI (Lv.${stage})` : `전략 AI (Lv.${stage})`;

  return {
    stage,
    chapter: chIdx + 1,
    grade: ch.grade, // 초급 | 중급 | 상급
    tier: ch.tier,
    tierLabel: ch.grade,
    isBoss,
    title,
    ico,
    rule,
    playerStone,
    goal: `${ruleTxt} · ${turnTxt} · ${aiDesc}`,
    aiCfg,
  };
});

const OMOK_MISSION_KEY = "sgame_omok_mission_v1";

export const omokMissionStore = {
  load() {
    try {
      const raw = JSON.parse(localStorage.getItem(OMOK_MISSION_KEY) || "{}");
      const unlocked = Math.max(1, Math.min(OMOK_MISSION_STAGES.length, Number(raw.unlocked || 1)));
      const stars = raw.stars && typeof raw.stars === "object" ? raw.stars : {};
      return { unlocked, stars };
    } catch (_) {
      return { unlocked: 1, stars: {} };
    }
  },
  recordWin(stageNo, starsEarned) {
    const data = this.load();
    const k = String(stageNo);
    data.stars[k] = Math.max(Number(data.stars[k] || 0), starsEarned);
    const nextUnlock = Math.min(OMOK_MISSION_STAGES.length, stageNo + 1);
    const newlyUnlocked = nextUnlock > data.unlocked;
    if (newlyUnlocked) data.unlocked = nextUnlock;
    try {
      localStorage.setItem(OMOK_MISSION_KEY, JSON.stringify(data));
    } catch (_) {}
    return { ...data, newlyUnlocked, nextStage: stageNo < OMOK_MISSION_STAGES.length ? stageNo + 1 : null };
  },
};

function omokIn(r, c) {
  return r >= 0 && r < OMOK_SIZE && c >= 0 && c < OMOK_SIZE;
}

function omokLineStones(board, r, c, dr, dc, stone) {
  const pts = [[r, c]];
  let nr = r + dr,
    nc = c + dc;
  while (omokIn(nr, nc) && board[nr][nc] === stone) {
    pts.push([nr, nc]);
    nr += dr;
    nc += dc;
  }
  nr = r - dr;
  nc = c - dc;
  while (omokIn(nr, nc) && board[nr][nc] === stone) {
    pts.unshift([nr, nc]);
    nr -= dr;
    nc -= dc;
  }
  return pts;
}

function omokFindWin(board, r, c, stone, rule) {
  for (const [dr, dc] of DIRS) {
    const pts = omokLineStones(board, r, c, dr, dc, stone);
    if (rule === "renju" && stone === 1) {
      if (pts.length === 5) return pts;
    } else if (pts.length >= 5) {
      return pts.slice(0, 5);
    }
  }
  return [];
}

function omokDirMakesFour(board, r, c, dr, dc) {
  const winSpots = [];
  for (let k = -4; k <= 4; k++) {
    if (k === 0) continue;
    const nr = r + dr * k,
      nc = c + dc * k;
    if (!omokIn(nr, nc) || board[nr][nc] !== 0) continue;
    board[nr][nc] = 1;
    if (omokLineStones(board, nr, nc, dr, dc, 1).length === 5) winSpots.push([nr, nc]);
    board[nr][nc] = 0;
  }
  if (!winSpots.length) return 0;
  if (winSpots.length >= 2) {
    if (omokLineStones(board, r, c, dr, dc, 1).length === 4) return 1;
    const d = Math.max(
      Math.abs(winSpots[0][0] - winSpots[winSpots.length - 1][0]),
      Math.abs(winSpots[0][1] - winSpots[winSpots.length - 1][1])
    );
    return d >= 5 ? 2 : 1;
  }
  return 1;
}

function omokDirMakesOpenThree(board, r, c, dr, dc) {
  if (omokDirMakesFour(board, r, c, dr, dc) > 0) return false;
  for (let k = -4; k <= 4; k++) {
    if (k === 0) continue;
    const nr = r + dr * k,
      nc = c + dc * k;
    if (!omokIn(nr, nc) || board[nr][nc] !== 0) continue;
    board[nr][nc] = 1;
    const pts = omokLineStones(board, nr, nc, dr, dc, 1);
    if (pts.length === 4) {
      const r1 = pts[0][0] - dr,
        c1 = pts[0][1] - dc;
      const r2 = pts[3][0] + dr,
        c2 = pts[3][1] + dc;
      if (omokIn(r1, c1) && omokIn(r2, c2) && board[r1][c1] === 0 && board[r2][c2] === 0) {
        const over1 = omokIn(r1 - dr, c1 - dc) && board[r1 - dr][c1 - dc] === 1;
        const over2 = omokIn(r2 + dr, c2 + dc) && board[r2 + dr][c2 + dc] === 1;
        if (!over1 && !over2) {
          board[nr][nc] = 0;
          return true;
        }
      }
    }
    board[nr][nc] = 0;
  }
  return false;
}

function omokCheckBlackForbidden(board, r, c) {
  if (!omokIn(r, c) || board[r][c] !== 0) return null;
  board[r][c] = 1;
  try {
    for (const [dr, dc] of DIRS) if (omokLineStones(board, r, c, dr, dc, 1).length === 5) return null;
    for (const [dr, dc] of DIRS) if (omokLineStones(board, r, c, dr, dc, 1).length >= 6) return "장목(6목 이상)은 선공 금수입니다.";
    let fours = 0,
      threes = 0;
    for (const [dr, dc] of DIRS) {
      const f = omokDirMakesFour(board, r, c, dr, dc);
      fours += f;
      if (f === 0 && omokDirMakesOpenThree(board, r, c, dr, dc)) threes += 1;
    }
    if (fours >= 2) return "4·4(쌍사)는 선공 금수입니다.";
    if (threes >= 2) return "3·3(쌍삼)은 선공 금수입니다.";
    return null;
  } finally {
    board[r][c] = 0;
  }
}

function omokListForbidden(board, rule, turnStone) {
  if (rule !== "renju" || turnStone !== 1) return [];
  let cnt = 0;
  const set = new Set();
  for (let r = 0; r < OMOK_SIZE; r++) {
    for (let c = 0; c < OMOK_SIZE; c++) {
      if (board[r][c] === 1) {
        cnt++;
        for (let dr = -2; dr <= 2; dr++) {
          for (let dc = -2; dc <= 2; dc++) {
            const nr = r + dr,
              nc = c + dc;
            if (omokIn(nr, nc) && board[nr][nc] === 0) set.add(nr * 15 + nc);
          }
        }
      }
    }
  }
  if (cnt < 4) return [];
  const out = [];
  for (const code of set) {
    const r = Math.floor(code / 15),
      c = code % 15;
    if (omokCheckBlackForbidden(board, r, c)) out.push([r, c]);
  }
  return out;
}

function omokCandidates(board, radius = 2) {
  let has = false;
  const set = new Set();
  for (let r = 0; r < OMOK_SIZE; r++) {
    for (let c = 0; c < OMOK_SIZE; c++) {
      if (board[r][c] !== 0) {
        has = true;
        for (let dr = -radius; dr <= radius; dr++) {
          for (let dc = -radius; dc <= radius; dc++) {
            const nr = r + dr,
              nc = c + dc;
            if (omokIn(nr, nc) && board[nr][nc] === 0) set.add(nr * 15 + nc);
          }
        }
      }
    }
  }
  if (!has) return [[7, 7]];
  return Array.from(set, (k) => [Math.floor(k / 15), k % 15]);
}

function omokLineStr(board, r, c, dr, dc, stone) {
  let s = "";
  for (let k = -4; k <= 4; k++) {
    const nr = r + dr * k,
      nc = c + dc * k;
    if (!omokIn(nr, nc)) s += "2";
    else s += board[nr][nc] === stone ? "1" : board[nr][nc] === 0 ? "0" : "2";
  }
  return s;
}

function omokEvalPoint(board, r, c, stone, rule) {
  board[r][c] = stone;
  try {
    let total = 0,
      fours = 0,
      open3 = 0;
    for (const [dr, dc] of DIRS) {
      const cnt = omokLineStones(board, r, c, dr, dc, stone).length;
      if (rule === "renju" && stone === 1) {
        if (cnt === 5) return 1_000_000;
        if (cnt >= 6) return -1_000_000;
      } else if (cnt >= 5) return 1_000_000;

      const s = omokLineStr(board, r, c, dr, dc, stone);
      if (s.includes("011110")) {
        total += 120000;
        fours++;
      } else if (
        s.includes("01111") ||
        s.includes("11110") ||
        s.includes("10111") ||
        s.includes("11011") ||
        s.includes("11101")
      ) {
        total += 18000;
        fours++;
      } else if (s.includes("001110") || s.includes("011100")) {
        total += 14000;
        open3++;
      } else if (s.includes("010110") || s.includes("011010")) {
        total += 11000;
        open3++;
      } else if (s.includes("01110")) {
        total += 3000;
      } else if (s.includes("01112") || s.includes("21110")) {
        total += 1500;
      } else if (s.includes("001100") || s.includes("01100") || s.includes("00110")) {
        total += 800;
      } else if (s.includes("01010")) {
        total += 550;
      } else if (cnt === 2) {
        total += 180;
      } else {
        total += 25;
      }
    }
    if (fours >= 2) total += 90000;
    else if (fours >= 1 && open3 >= 1) total += 85000;
    else if (open3 >= 2) total += 45000;
    total += Math.max(0, 14 - (Math.abs(r - 7) + Math.abs(c - 7))) * 6;
    return total;
  } finally {
    board[r][c] = 0;
  }
}

function omokChooseAiMove(board, aiStone, level, rule, aiCfg = null) {
  const opp = aiStone === 1 ? 2 : 1;
  const radius = aiCfg?.radius || 2;
  const cands = omokCandidates(board, radius).filter(
    ([r, c]) => !(rule === "renju" && aiStone === 1 && omokCheckBlackForbidden(board, r, c))
  );
  if (!cands.length) return [7, 7];
  if (cands.length === 1) return cands[0];

  for (const [r, c] of cands) {
    board[r][c] = aiStone;
    const w = omokFindWin(board, r, c, aiStone, rule).length > 0;
    board[r][c] = 0;
    if (w) return [r, c];
  }
  const blocks = [];
  for (const [r, c] of cands) {
    if (rule === "renju" && opp === 1 && omokCheckBlackForbidden(board, r, c)) continue;
    board[r][c] = opp;
    const w = omokFindWin(board, r, c, opp, rule).length > 0;
    board[r][c] = 0;
    if (w) blocks.push([r, c]);
  }
  const blockChance = aiCfg?.blockChance ?? (level === "easy" ? 0.85 : 1.0);
  if (blocks.length && (blockChance >= 1 || Math.random() < blockChance)) return blocks[0];

  const defW = aiCfg?.defW ?? (level === "easy" ? 0.88 : level === "medium" ? 1.02 : 1.12);
  const noise = aiCfg?.noise ?? 12;
  const scored = cands.map(([r, c]) => {
    const atk = omokEvalPoint(board, r, c, aiStone, rule);
    const dfn = rule === "renju" && opp === 1 && omokCheckBlackForbidden(board, r, c) ? 0 : omokEvalPoint(board, r, c, opp, rule);
    return [atk * 1.05 + dfn * defW + Math.random() * noise, r, c];
  });
  scored.sort((a, b) => b[0] - a[0]);

  const useDepth2 = aiCfg ? Boolean(aiCfg.depth2) : level === "hard";
  if (useDepth2 && scored.length > 1 && scored[0][0] < 110000) {
    const topN = aiCfg?.depth2Top || 8;
    const oppLim = aiCfg?.oppLimit || 14;
    const counterW = aiCfg?.counterW || 0.55;
    let bestV = -1e18;
    let bestM = [scored[0][1], scored[0][2]];
    for (const [baseS, r, c] of scored.slice(0, topN)) {
      board[r][c] = aiStone;
      let worst = 0;
      for (const [or, oc] of omokCandidates(board, 1).slice(0, oppLim)) {
        if (rule === "renju" && opp === 1 && omokCheckBlackForbidden(board, or, oc)) continue;
        const os = omokEvalPoint(board, or, oc, opp, rule);
        if (os > worst) worst = os;
      }
      board[r][c] = 0;
      const v = baseS - worst * counterW;
      if (v > bestV) {
        bestV = v;
        bestM = [r, c];
      }
    }
    return bestM;
  }
  const topK = aiCfg?.topK ?? (level === "easy" ? 4 : 1);
  if (topK > 1) {
    const p = scored[Math.floor(Math.random() * Math.min(topK, scored.length))];
    return [p[1], p[2]];
  }
  return [scored[0][1], scored[0][2]];
}

function omokSerialize(rm) {
  const isMyTurn = rm.status === "playing" && rm.my_stone === rm.turn_stone;
  return {
    id: rm.room_code,
    room_code: rm.room_code,
    is_local: true,
    mode: "ai",
    ai_level: rm.ai_level,
    ai_label: rm.mission_stage ? `${rm.mission_stage.stage}단계 ${rm.mission_stage.title}` : (OMOK_AI_LABELS[rm.ai_level] || "보통 AI"),
    mission_stage: rm.mission_stage || null,
    mission_result: rm.mission_result || null,
    undo_count: rm.undo_count || 0,
    rule: rm.rule,
    status: rm.status,
    board_size: OMOK_SIZE,
    board: rm.board.map((r) => r.slice()),
    moves: rm.moves.slice(),
    move_count: rm.moves.length,
    last_move: rm.moves.length ? rm.moves[rm.moves.length - 1] : null,
    turn_stone: rm.turn_stone,
    winner_stone: rm.winner_stone,
    win_line: rm.win_line.slice(),
    round_no: rm.round_no,
    black_player: rm.black_player,
    white_player: rm.white_player,
    my_stone: rm.my_stone,
    is_my_turn: isMyTurn,
    can_undo: rm.status === "playing" && rm.moves.length >= 2 && isMyTurn,
    forbidden_cells: rm.status === "playing" ? omokListForbidden(rm.board, rm.rule, rm.turn_stone) : [],
  };
}

export const localOmok = {
  _rooms: new Map(),

  startAi(user, ai_level = "medium", rule = "renju", player_stone = 1, missionStageNo = null) {
    const stageMeta =
      missionStageNo != null
        ? OMOK_MISSION_STAGES.find((s) => s.stage === Number(missionStageNo)) || OMOK_MISSION_STAGES[0]
        : null;
    const lvl = stageMeta ? stageMeta.tier : (OMOK_AI_LABELS[ai_level] ? ai_level : "medium");
    const rl = stageMeta ? stageMeta.rule : (rule === "free" ? "free" : "renju");
    const pStone = stageMeta ? stageMeta.playerStone : (Number(player_stone) === 2 ? 2 : 1);
    const code = "LOC" + Math.floor(1000 + Math.random() * 9000);
    const board = Array.from({ length: OMOK_SIZE }, () => Array(OMOK_SIZE).fill(0));
    const moves = [];
    let turn = 1;
    if (pStone === 2) {
      board[7][7] = 1;
      moves.push({ r: 7, c: 7, stone: 1, turn: 1 });
      turn = 2;
    }
    const me = { nickname: user?.nickname || "나", avatar_emoji: user?.avatar_emoji || "🎯", is_ai: false };
    const ai = stageMeta
      ? { nickname: `${stageMeta.stage}단계 ${stageMeta.title}`, avatar_emoji: stageMeta.ico, is_ai: true }
      : { nickname: OMOK_AI_LABELS[lvl], avatar_emoji: "🤖", is_ai: true };
    const rm = {
      room_code: code,
      ai_level: lvl,
      mission_stage: stageMeta,
      mission_result: null,
      undo_count: 0,
      rule: rl,
      status: "playing",
      board,
      moves,
      turn_stone: turn,
      winner_stone: 0,
      win_line: [],
      round_no: 1,
      my_stone: pStone,
      black_player: pStone === 1 ? me : ai,
      white_player: pStone === 2 ? me : ai,
    };
    this._rooms.set(code, rm);
    return omokSerialize(rm);
  },

  startMission(user, stageNo = 1) {
    return this.startAi(user, "easy", "renju", 1, stageNo);
  },

  move(code, row, col) {
    const rm = this._rooms.get(code);
    if (!rm || rm.status !== "playing") throw new Error("진행 중인 대국이 아닙니다.");
    if (rm.board[row][col] !== 0) throw new Error("이미 돌이 놓인 자리입니다.");
    if (rm.rule === "renju" && rm.turn_stone === 1) {
      const err = omokCheckBlackForbidden(rm.board, row, col);
      if (err) throw new Error(err);
    }
    const st = rm.turn_stone;
    rm.board[row][col] = st;
    rm.moves.push({ r: row, c: col, stone: st, turn: rm.moves.length + 1 });
    const win = omokFindWin(rm.board, row, col, st, rm.rule);
    if (win.length) {
      rm.status = "finished";
      rm.winner_stone = st;
      rm.win_line = win;
      if (rm.mission_stage && st === rm.my_stone && !rm.mission_result) {
        const stars = rm.undo_count === 0 ? 3 : rm.undo_count === 1 ? 2 : 1;
        const saved = omokMissionStore.recordWin(rm.mission_stage.stage, stars);
        rm.mission_result = {
          stage: rm.mission_stage.stage,
          stars,
          newlyUnlocked: saved.newlyUnlocked,
          nextStage: saved.nextStage,
          unlocked: saved.unlocked,
        };
      }
    } else if (rm.moves.length >= OMOK_SIZE * OMOK_SIZE) {
      rm.status = "finished";
      rm.winner_stone = 3;
    } else {
      const aiSt = st === 1 ? 2 : 1;
      const [ar, ac] = omokChooseAiMove(rm.board, aiSt, rm.ai_level, rm.rule, rm.mission_stage?.aiCfg || null);
      if (omokIn(ar, ac) && rm.board[ar][ac] === 0) {
        rm.board[ar][ac] = aiSt;
        rm.moves.push({ r: ar, c: ac, stone: aiSt, turn: rm.moves.length + 1 });
        const aiWin = omokFindWin(rm.board, ar, ac, aiSt, rm.rule);
        if (aiWin.length) {
          rm.status = "finished";
          rm.winner_stone = aiSt;
          rm.win_line = aiWin;
        } else if (rm.moves.length >= OMOK_SIZE * OMOK_SIZE) {
          rm.status = "finished";
          rm.winner_stone = 3;
        }
      }
      rm.turn_stone = st;
    }
    return omokSerialize(rm);
  },

  undo(code) {
    const rm = this._rooms.get(code);
    if (!rm || rm.status !== "playing" || rm.moves.length < 2) throw new Error("되돌릴 수가 없습니다.");
    for (let i = 0; i < 2; i++) {
      const m = rm.moves.pop();
      rm.board[m.r][m.c] = 0;
    }
    rm.undo_count = (rm.undo_count || 0) + 1;
    return omokSerialize(rm);
  },

  resign(code) {
    const rm = this._rooms.get(code);
    if (!rm) throw new Error("대국을 찾을 수 없습니다.");
    rm.status = "finished";
    rm.winner_stone = rm.my_stone === 1 ? 2 : 1;
    return omokSerialize(rm);
  },

  restart(code) {
    const rm = this._rooms.get(code);
    if (!rm) throw new Error("대국을 찾을 수 없습니다.");
    rm.board = Array.from({ length: OMOK_SIZE }, () => Array(OMOK_SIZE).fill(0));
    rm.moves = [];
    rm.status = "playing";
    rm.winner_stone = 0;
    rm.win_line = [];
    rm.mission_result = null;
    rm.undo_count = 0;
    rm.round_no += 1;
    rm.turn_stone = 1;
    if (rm.my_stone === 2) {
      rm.board[7][7] = 1;
      rm.moves.push({ r: 7, c: 7, stone: 1, turn: 1 });
      rm.turn_stone = 2;
    }
    return omokSerialize(rm);
  },

  leave(code) {
    this._rooms.delete(code);
  },
};

// ============================================================================
// 4. 0ms 빙고 혼자 하기 로컬 AI 엔진 (5×5: 1~25 / 7×7: 1~49 · AI 1~3명 대결)
// ============================================================================
const BINGO_MODE_META = {
  "1line": { label: "1줄 빙고", target: 1 },
  "2line": { label: "2줄 빙고", target: 2 },
  "3line": { label: "3줄 빙고", target: 3 },
  normal: { label: "5줄 빙고", target: 5 },
  full: { label: "풀빙고", target: 0 },
};

const BINGO_AI_PROFILES = [
  { id: "ai_bot_1", nickname: "알파봇", avatar_emoji: "🤖" },
  { id: "ai_bot_2", nickname: "냥이봇", avatar_emoji: "🐱" },
  { id: "ai_bot_3", nickname: "판다봇", avatar_emoji: "🐼" },
];

function bingoTargetLines(mode, size) {
  if (mode === "full") return size * 2 + 2;
  const meta = BINGO_MODE_META[mode] || BINGO_MODE_META["3line"];
  return Math.min(size * 2 + 2, meta.target);
}

function bingoMakeGrid(size) {
  const nums = shuffleWith(Array.from({ length: size * size }, (_, i) => i + 1), Math.random);
  const grid = [];
  for (let r = 0; r < size; r++) grid.push(nums.slice(r * size, (r + 1) * size));
  return grid;
}

function bingoEvalGrid(grid, drawnSet) {
  const n = grid.length;
  const lines = [];
  const winNums = new Set();
  for (let r = 0; r < n; r++) {
    if (grid[r].every((v) => drawnSet.has(v))) {
      lines.push(`row:${r}`);
      grid[r].forEach((v) => winNums.add(v));
    }
  }
  for (let c = 0; c < n; c++) {
    let ok = true;
    for (let r = 0; r < n; r++) if (!drawnSet.has(grid[r][c])) { ok = false; break; }
    if (ok) {
      lines.push(`col:${c}`);
      for (let r = 0; r < n; r++) winNums.add(grid[r][c]);
    }
  }
  let d1 = true, d2 = true;
  for (let i = 0; i < n; i++) {
    if (!drawnSet.has(grid[i][i])) d1 = false;
    if (!drawnSet.has(grid[i][n - 1 - i])) d2 = false;
  }
  if (d1) {
    lines.push("diag:main");
    for (let i = 0; i < n; i++) winNums.add(grid[i][i]);
  }
  if (d2) {
    lines.push("diag:anti");
    for (let i = 0; i < n; i++) winNums.add(grid[i][n - 1 - i]);
  }
  return { count: lines.length, lines, winNums: Array.from(winNums) };
}

function bingoChooseAiNumber(grid, drawnSet, aiLevel = "medium") {
  const n = grid.length;
  const unmarked = [];
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (!drawnSet.has(grid[r][c])) unmarked.push([r, c, grid[r][c]]);
    }
  }
  if (!unmarked.length) return 1;
  if (aiLevel === "easy" && Math.random() < 0.55) {
    return unmarked[Math.floor(Math.random() * unmarked.length)][2];
  }
  const scored = unmarked.map(([r, c, num]) => {
    let score = 0;
    const scoreLine = (cells) => {
      let rem = 0;
      for (const [lr, lc] of cells) if (!drawnSet.has(grid[lr][lc])) rem++;
      if (rem === 1) score += 1200;
      else if (rem === 2) score += 160;
      else if (rem === 3) score += 45;
      else score += 12;
    };
    scoreLine(Array.from({ length: n }, (_, cc) => [r, cc]));
    scoreLine(Array.from({ length: n }, (_, rr) => [rr, c]));
    if (r === c) scoreLine(Array.from({ length: n }, (_, i) => [i, i]));
    if (r + c === n - 1) scoreLine(Array.from({ length: n }, (_, i) => [i, n - 1 - i]));
    if (r === Math.floor(n / 2) && c === Math.floor(n / 2)) score += 35;
    score += Math.random() * (aiLevel === "hard" ? 4 : aiLevel === "medium" ? 24 : 80);
    return [score, num];
  });
  scored.sort((a, b) => b[0] - a[0]);
  return scored[0][1];
}

function bingoSerializeLocal(rm) {
  const drawnSet = new Set(rm.drawn_numbers);
  const me = rm.players[0];
  const myEval = bingoEvalGrid(me.grid, drawnSet);
  const curPlayer = rm.status === "playing" ? rm.players[rm.turn_idx % rm.players.length] : null;
  const modeMeta = BINGO_MODE_META[rm.mode] || BINGO_MODE_META["3line"];
  const targetLines = bingoTargetLines(rm.mode, rm.board_size);
  const latest = rm.recent_calls.length ? rm.recent_calls[0] : null;

  return {
    id: rm.room_code,
    room_code: rm.room_code,
    is_local: true,
    title: `🤖 혼자 하기 AI 빙고 (${rm.board_size}×${rm.board_size})`,
    host_id: me.user_id,
    mode: rm.mode,
    ai_level: rm.ai_level,
    bot_count: rm.players.length - 1,
    mode_label: `${rm.board_size}×${rm.board_size} · ${modeMeta.label}`,
    board_size: rm.board_size,
    max_number: rm.board_size * rm.board_size,
    target_lines: targetLines,
    max_players: rm.players.length,
    status: rm.status,
    round_no: rm.round_no,
    current_turn_user_id: curPlayer ? curPlayer.user_id : "",
    current_turn_nickname: curPlayer ? curPlayer.nickname : "",
    is_my_turn: Boolean(curPlayer && curPlayer.user_id === me.user_id),
    is_ai_turn: Boolean(curPlayer && curPlayer.is_ai),
    drawn_numbers: rm.drawn_numbers.slice(),
    latest_number: latest ? latest.number : null,
    latest_caller: latest ? latest.caller_name : "",
    recent_calls: rm.recent_calls.slice(0, 8),
    participants: rm.players.map((p) => {
      const ev = bingoEvalGrid(p.grid, drawnSet);
      return {
        user_id: p.user_id,
        nickname: p.nickname,
        avatar_emoji: p.avatar_emoji,
        is_host: !p.is_ai,
        is_ai: p.is_ai,
        is_ready: true,
        bingo_lines: ev.count,
        finish_rank: p.finish_rank,
        is_turn: Boolean(curPlayer && curPlayer.user_id === p.user_id),
      };
    }),
    my_board: me.grid.map((r) => r.slice()),
    my_marked: rm.drawn_numbers.slice(),
    my_completed_lines: myEval.lines,
    my_win_numbers: myEval.winNums,
    results: rm.results.slice(),
  };
}

function bingoApplyPick(rm, picker, chosenNum) {
  const maxNum = rm.board_size * rm.board_size;
  if (rm.status !== "playing") throw new Error("진행 중인 빙고 게임이 아닙니다.");
  if (chosenNum < 1 || chosenNum > maxNum) throw new Error(`1~${maxNum} 사이의 숫자를 선택하세요.`);
  if (rm.drawn_numbers.includes(chosenNum)) throw new Error(`숫자 ${chosenNum}은(는) 이미 선택되었습니다.`);

  rm.drawn_numbers.push(chosenNum);
  rm.recent_calls.unshift({ number: chosenNum, caller_name: picker.nickname });
  const drawnSet = new Set(rm.drawn_numbers);
  const targetLines = bingoTargetLines(rm.mode, rm.board_size);

  const winners = [];
  for (const p of rm.players) {
    const ev = bingoEvalGrid(p.grid, drawnSet);
    p.bingo_lines = ev.count;
    if (ev.count >= targetLines) winners.push(p);
  }

  if (winners.length || rm.drawn_numbers.length >= maxNum) {
    rm.status = "finished";
    const sorted = rm.players.slice().sort((a, b) => {
      const aWin = a.bingo_lines >= targetLines ? 0 : 1;
      const bWin = b.bingo_lines >= targetLines ? 0 : 1;
      if (aWin !== bWin) return aWin - bWin;
      if (b.bingo_lines !== a.bingo_lines) return b.bingo_lines - a.bingo_lines;
      const aCaller = a.user_id === picker.user_id ? 0 : 1;
      const bCaller = b.user_id === picker.user_id ? 0 : 1;
      return aCaller - bCaller;
    });
    rm.results = sorted.map((p, idx) => {
      p.finish_rank = idx + 1;
      return {
        user_id: p.user_id,
        nickname: p.nickname,
        avatar_emoji: p.avatar_emoji,
        rank_no: idx + 1,
        bingo_lines: p.bingo_lines,
        won: idx === 0,
      };
    });
  } else {
    rm.turn_idx = (rm.turn_idx + 1) % rm.players.length;
  }
}

export const localBingo = {
  _rooms: new Map(),

  startSolo(user, { board_size = 5, mode = "3line", bot_count = 1, ai_level = "medium" } = {}) {
    const size = Number(board_size) === 7 ? 7 : 5;
    const m = BINGO_MODE_META[mode] ? mode : "3line";
    const bots = Math.max(1, Math.min(3, Number(bot_count) || 1));
    const lvl = ["easy", "medium", "hard"].includes(ai_level) ? ai_level : "medium";
    const code = "SOLO" + Math.floor(1000 + Math.random() * 9000);
    const me = {
      user_id: user?.id || "local_me",
      nickname: user?.nickname || "나",
      avatar_emoji: user?.avatar_emoji || "🎯",
      is_ai: false,
      grid: bingoMakeGrid(size),
      bingo_lines: 0,
      finish_rank: null,
    };
    const players = [me];
    for (let i = 0; i < bots; i++) {
      const bp = BINGO_AI_PROFILES[i];
      players.push({
        user_id: bp.id,
        nickname: bp.nickname,
        avatar_emoji: bp.avatar_emoji,
        is_ai: true,
        grid: bingoMakeGrid(size),
        bingo_lines: 0,
        finish_rank: null,
      });
    }
    const rm = {
      room_code: code,
      board_size: size,
      mode: m,
      ai_level: lvl,
      round_no: 1,
      status: "playing",
      players,
      turn_idx: 0, // 혼자 하기에서는 내가 먼저 첫 숫자를 선택!
      drawn_numbers: [],
      recent_calls: [],
      results: [],
    };
    this._rooms.set(code, rm);
    return bingoSerializeLocal(rm);
  },

  selectMyNumber(code, num) {
    const rm = this._rooms.get(code);
    if (!rm) throw new Error("빙고 게임을 찾을 수 없습니다.");
    const cur = rm.players[rm.turn_idx % rm.players.length];
    if (cur.is_ai) throw new Error(`${cur.nickname}의 차례를 기다리는 중입니다.`);
    bingoApplyPick(rm, cur, Number(num));
    return bingoSerializeLocal(rm);
  },

  stepAiTurn(code) {
    const rm = this._rooms.get(code);
    if (!rm || rm.status !== "playing") return rm ? bingoSerializeLocal(rm) : null;
    const cur = rm.players[rm.turn_idx % rm.players.length];
    if (!cur.is_ai) return bingoSerializeLocal(rm);
    const drawnSet = new Set(rm.drawn_numbers);
    const chosen = bingoChooseAiNumber(cur.grid, drawnSet, rm.ai_level);
    bingoApplyPick(rm, cur, chosen);
    return bingoSerializeLocal(rm);
  },

  restart(code, nextSize = null, nextMode = null) {
    const rm = this._rooms.get(code);
    if (!rm) throw new Error("빙고 게임을 찾을 수 없습니다.");
    if (nextSize === 5 || nextSize === 7) rm.board_size = nextSize;
    if (nextMode && BINGO_MODE_META[nextMode]) rm.mode = nextMode;
    rm.round_no += 1;
    rm.status = "playing";
    rm.turn_idx = 0;
    rm.drawn_numbers = [];
    rm.recent_calls = [];
    rm.results = [];
    for (const p of rm.players) {
      p.grid = bingoMakeGrid(rm.board_size);
      p.bingo_lines = 0;
      p.finish_rank = null;
    }
    return bingoSerializeLocal(rm);
  },

  leave(code) {
    this._rooms.delete(code);
  },
};
