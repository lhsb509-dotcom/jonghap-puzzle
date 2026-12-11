/**
 * 5. RANKING 탭 (MODULE 6): 전체 / 친구 / 게임별(SUDOKU 실력 분리 · BINGO · LUCKY) / 주간 · 월간 랭킹.
 */
import { api, esc } from "../api.js?v=20";

export async function renderRankingView(root, ctx) {
  const st = ctx.state.ranking;
  const cat = st.category || "overall";
  const scope = st.scope || "all";
  const period = st.period || "all";

  root.innerHTML = `
    <div class="sub-pills">
      <button class="sub-pill ${cat === "overall" ? "active" : ""}" data-rc="overall">🏆 전체 통합</button>
      <button class="sub-pill ${cat === "sudoku" ? "active" : ""}" data-rc="sudoku">🧩 SUDOKU 실력</button>
      <button class="sub-pill ${cat === "omok" ? "active" : ""}" data-rc="omok">⚫ OMOK 실력</button>
      <button class="sub-pill ${cat === "bingo" ? "active" : ""}" data-rc="bingo">🎯 BINGO</button>
      <button class="sub-pill ${cat === "lucky" ? "active" : ""}" data-rc="lucky">🎲 LUCKY 기록</button>
    </div>

    <div class="card">
      <div class="row" style="justify-content:space-between;">
        <div class="row">
          <button class="btn btn-sm ${scope === "all" ? "btn-primary" : ""}" data-rs="all">전체</button>
          <button class="btn btn-sm ${scope === "friends" ? "btn-primary" : ""}" data-rs="friends">친구 랭킹</button>
        </div>
        <div class="row">
          <button class="btn btn-sm ${period === "all" ? "btn-cyan" : ""}" data-rp="all">누적</button>
          <button class="btn btn-sm ${period === "weekly" ? "btn-cyan" : ""}" data-rp="weekly">주간</button>
          <button class="btn btn-sm ${period === "monthly" ? "btn-cyan" : ""}" data-rp="monthly">월간</button>
        </div>
      </div>
      <div id="rankList" style="margin-top:12px;"><div class="muted small">랭킹 집계 중...</div></div>
    </div>
  `;

  root.querySelectorAll("[data-rc]").forEach((b) => b.addEventListener("click", () => { st.category = b.dataset.rc; renderRankingView(root, ctx); }));
  root.querySelectorAll("[data-rs]").forEach((b) => b.addEventListener("click", () => { st.scope = b.dataset.rs; renderRankingView(root, ctx); }));
  root.querySelectorAll("[data-rp]").forEach((b) => b.addEventListener("click", () => { st.period = b.dataset.rp; renderRankingView(root, ctx); }));

  try {
    const data = await api.rankings(cat, scope, period);
    const listEl = root.querySelector("#rankList");
    const rows = data.rankings || [];
    listEl.innerHTML = `
      <div class="small muted" style="margin-bottom:10px;">ℹ️ ${esc(data.note)}</div>
      ${
        rows.length
          ? rows
              .map((r) => {
                let metric = "";
                if (cat === "sudoku") {
                  metric = `점수 <strong>${r.sudoku_score}</strong> · 완료 ${r.sudoku_completed}회 · 평균 ${r.sudoku_avg_time}초 · ${r.sudoku_wins}승`;
                } else if (cat === "omok") {
                  metric = `승리 <strong>${r.omok_wins}승</strong> · 승률 ${r.omok_win_rate}% · ${r.omok_plays}전 · 점수 ${r.omok_score}`;
                } else if (cat === "bingo") {
                  metric = `1등 <strong>${r.bingo_first_places}회</strong> · 승률 ${r.bingo_win_rate}% · 완성 ${r.bingo_completed}회 (${r.bingo_plays}전)`;
                } else if (cat === "lucky") {
                  metric = `승리 <strong>${r.lucky_wins}회</strong> · 당첨 ${r.lucky_picked}회 · 참가 ${r.lucky_plays}회`;
                } else {
                  metric = `활동 점수 <strong>${r.activity_points}P</strong> · 스도쿠 ${r.sudoku_score}점 · 오목 ${r.omok_wins || 0}승 · 빙고 1등 ${r.bingo_first_places}회`;
                }
                const medal = r.rank === 1 ? "🥇" : r.rank === 2 ? "🥈" : r.rank === 3 ? "🥉" : `#${r.rank}`;
                return `
                  <div class="list-item ${r.user_id === ctx.user?.id ? "is-me-row" : ""}">
                    <div>
                      <span style="font-weight:900; margin-right:6px;">${medal}</span>
                      <span>${esc(r.avatar_emoji)}</span>
                      <strong>${esc(r.nickname)}</strong>
                      ${r.username ? `<span class="small muted">(@${esc(r.username)})</span>` : ""}
                      <div class="small muted" style="margin-top:2px;">${metric}</div>
                    </div>
                  </div>`;
              })
              .join("")
          : `<p class="muted small">아직 집계된 기록이 없습니다. 스도쿠, 빙고, 복불복을 플레이하면 자동으로 랭킹이 반영됩니다!</p>`
      }
    `;
  } catch (e) {
    root.querySelector("#rankList").innerHTML = `<div class="muted small">${esc(e.message)}</div>`;
  }
}
