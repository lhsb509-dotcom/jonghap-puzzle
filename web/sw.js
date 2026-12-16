/**
 * 종합퍼즐 Service Worker (완전 오프라인 캐시 우선 0ms 로딩 + PWA 지원).
 * - 한 번 접속하면 모든 JS/CSS/이미지를 기기에 저장해 재방문 시 0.1초 즉시 실행!
 * - 터널 끊김/오프라인 상태에서도 스도쿠(혼자/데일리)와 15×15 동물 오목 AI가 정상 작동!
 */
const CACHE_NAME = "sudoku-bingo-lucky-v25";
const SHELL_ASSETS = [
  "/",
  "/manifest.json",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(SHELL_ASSETS).catch(() => {})).then(() => self.skipWaiting())
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/ws/")) {
    return;
  }

  // 정적 파일(/static/*)은 캐시 즉시 반환(0ms)
  if (url.pathname.startsWith("/static/")) {
    event.respondWith(
      caches.match(event.request).then((cached) => {
        if (cached) return cached;
        return fetch(event.request).then((res) => {
          if (res && res.status === 200) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(event.request, clone));
          }
          return res;
        });
      })
    );
    return;
  }

  // 메인 HTML(/)은 캐시가 있으면 즉시 반환하고 백그라운드에서 조용히 최신화 (외부 느린 터널에서도 0.1초 오픈!)
  event.respondWith(
    caches.match(event.request).then((cached) => {
      const net = fetch(event.request)
        .then((res) => {
          if (res && res.status === 200) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((c) => c.put(event.request, clone));
          }
          return res;
        })
        .catch(() => cached);
      return cached || net;
    })
  );
});
