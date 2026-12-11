/**
 * 4. FRIENDS 탭 (MODULE 4): 친구 목록, 친구 전적, 친구 요청, 초대 코드 공유.
 */
import { api, esc, shareOrCopyLink } from "../api.js?v=20";
import { sfx } from "../sound.js?v=20";

export async function renderFriendsView(root, ctx) {
  root.innerHTML = `<div class="card muted">친구 목록을 불러오는 중...</div>`;
  try {
    const data = await api.friendsOverview();
    root.innerHTML = `
      <div class="card">
        <div class="card-head">
          <h3 class="card-title">🪪 내 친구 초대 코드</h3>
          <span class="badge b-cyan">${esc(data.my_invite_code)}</span>
        </div>
        <div class="row" style="margin-bottom:8px;">
          <button class="btn btn-cyan btn-sm" id="btnCopyFriendLink">🔗 친구 추가 초대 링크 복사/공유</button>
        </div>
        <div class="row">
          <input id="friendAddInput" class="input" style="flex:1;" placeholder="친구 초대 코드 또는 아이디 입력" />
          <button class="btn btn-primary" id="btnSendFriendReq">친구 요청</button>
        </div>
      </div>

      ${
        (data.incoming_requests || []).length
          ? `
        <div class="card">
          <h3 class="card-title">📩 받은 친구 요청 (${data.incoming_requests.length})</h3>
          <div style="margin-top:8px;">
            ${data.incoming_requests
              .map(
                (req) => `
              <div class="list-item">
                <div>${esc(req.avatar_emoji)} <strong>${esc(req.nickname)}</strong> <span class="small muted">(@${esc(req.username)})</span></div>
                <div class="row">
                  <button class="btn btn-green btn-sm" data-acc="${req.id}">수락</button>
                  <button class="btn btn-danger btn-sm" data-rej="${req.id}">거절</button>
                </div>
              </div>`
              )
              .join("")}
          </div>
        </div>`
          : ""
      }

      <div class="card">
        <div class="card-head">
          <h3 class="card-title">👥 내 친구 목록 (${(data.friends || []).length}명)</h3>
          <span class="small muted">스도쿠 · 빙고 · 복불복 공통</span>
        </div>
        ${
          (data.friends || []).length
            ? data.friends
                .map(
                  (f) => `
              <div class="list-item">
                <div>
                  <span style="font-size:18px;">${esc(f.avatar_emoji)}</span>
                  <strong>${esc(f.nickname)}</strong>
                  <div class="small muted">함께한 게임 ${f.shared_matches}회 · 내 승리 ${f.my_wins}승 / 친구 ${f.friend_wins}승</div>
                </div>
                <button class="btn btn-sm" data-delf="${f.id}">삭제</button>
              </div>`
                )
                .join("")
            : `<p class="muted small">아직 친구가 없습니다. 위에서 친구의 초대 코드를 입력하거나, 빙고/복불복 초대 링크로 함께 플레이해 보세요!</p>`
        }
      </div>
    `;

    root.querySelector("#btnCopyFriendLink").addEventListener("click", async () => {
      try {
        const info = await api.mobileInfo();
        const isLocal = ["127.0.0.1", "localhost"].includes(location.hostname);
        const base = (isLocal && info.primary_url) ? info.primary_url : location.origin;
        const url = `${base}/?addfriend=${encodeURIComponent(data.my_invite_code)}`;
        await shareOrCopyLink("SUDOKU DAILY 친구 추가", url, () => ctx.toast(`친구 초대 링크 복사됨: ${url}`, "ok"));
      } catch (e) { ctx.toast(e.message, "err"); }
    });

    root.querySelector("#btnSendFriendReq").addEventListener("click", async () => {
      const target = root.querySelector("#friendAddInput").value.trim();
      if (!target) return ctx.toast("초대 코드 또는 아이디를 입력하세요.", "err");
      try {
        const res = await api.friendRequest(target);
        sfx.playCheck();
        ctx.toast(res.status === "accepted" ? `${res.nickname}님과 친구가 되었습니다!` : `${res.nickname}님에게 친구 요청을 보냈습니다.`, "ok");
        renderFriendsView(root, ctx);
      } catch (e) { ctx.toast(e.message, "err"); }
    });

    root.querySelectorAll("[data-acc]").forEach((b) => {
      b.addEventListener("click", async () => {
        await api.friendRespond(b.dataset.acc, true);
        sfx.playCheck();
        ctx.toast("친구 요청을 수락했습니다!", "ok");
        renderFriendsView(root, ctx);
      });
    });
    root.querySelectorAll("[data-rej]").forEach((b) => {
      b.addEventListener("click", async () => {
        await api.friendRespond(b.dataset.rej, false);
        renderFriendsView(root, ctx);
      });
    });
    root.querySelectorAll("[data-delf]").forEach((b) => {
      b.addEventListener("click", async () => {
        await api.friendDelete(b.dataset.delf);
        ctx.toast("친구를 목록에서 삭제했습니다.", "ok");
        renderFriendsView(root, ctx);
      });
    });
  } catch (e) {
    root.innerHTML = `<div class="card muted">${esc(e.message)}</div>`;
  }
}
