const CACHE_NAME = "workout-pwa-v24";
const STATIC_CACHE_NAME = "workout-static-v3";
// 健身房訊號弱時，頁面導覽最多等網路 3 秒，逾時改用離線快取
const NAVIGATION_TIMEOUT_MS = 3000;

// 快取頁面 HTML，並一併快取它引用的 /_next/static 檔案，
// 讓從未在線上開過的頁面離線時也能完整啟動（不會卡在載入畫面）
async function cachePageWithAssets(pathname) {
  const response = await fetch(pathname, { cache: "no-store", credentials: "include" });
  if (!response.ok || !response.headers.get("content-type")?.includes("text/html")) return;
  const html = await response.clone().text();
  const pageCache = await caches.open(CACHE_NAME);
  await pageCache.put(new URL(pathname, self.location.origin), response);
  const assets = Array.from(new Set(html.match(/\/_next\/static\/[^"'\s)\\]+/g) || []));
  const staticCache = await caches.open(STATIC_CACHE_NAME);
  await Promise.allSettled(
    assets.map(async (asset) => {
      if (await staticCache.match(asset)) return;
      const res = await fetch(asset);
      if (res.ok) await staticCache.put(asset, res);
    })
  );
}
const PRECACHE_URLS = [
  "/",
  "/manifest.json",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-512-maskable.png",
  "/icons/apple-touch-icon.png",
  "/icons/favicon-32.png",
  "/exercises",
  "/workout/new",
  "/history",
  "/analytics",
  "/settings",
];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(async (cache) => {
      // Cache each shell entry independently so one unavailable route cannot
      // cancel the entire precache operation.
      await Promise.allSettled(
        PRECACHE_URLS.map(async (url) => {
          if (url.startsWith("/icons/") || url === "/manifest.json") {
            const response = await fetch(url, { cache: "no-store" });
            if (response.ok) await cache.put(new URL(url, self.location.origin), response);
            return;
          }
          await cachePageWithAssets(url);
        })
      );
      await self.skipWaiting();
    })
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((names) =>
        Promise.all(
          names
            .filter(
              (name) =>
                (name.startsWith("workout-pwa-") && name !== CACHE_NAME) ||
                (name.startsWith("workout-static-") && name !== STATIC_CACHE_NAME)
            )
            .map((name) => caches.delete(name))
        )
      )
      .then(() => self.clients.claim())
  );
});

// 頁面主動要求快取目前網址（例如以 router.push 進入的訓練頁，從未以整頁載入取得過 HTML）
self.addEventListener("message", (event) => {
  const data = event.data;
  if (!data || data.type !== "CACHE_PAGE" || typeof data.pathname !== "string") return;
  if (!data.pathname.startsWith("/") || data.pathname.startsWith("/api/")) return;
  event.waitUntil(cachePageWithAssets(data.pathname).catch(() => {}));
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  const url = new URL(request.url);

  if (
    request.method !== "GET" ||
    url.origin !== self.location.origin ||
    url.pathname.startsWith("/api/")
  ) {
    return;
  }

  const isStaticAsset =
    url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/");

  if (isStaticAsset) {
    const cacheName = url.pathname.startsWith("/_next/static/")
      ? STATIC_CACHE_NAME
      : CACHE_NAME;
    event.respondWith(
      caches.open(cacheName).then(async (cache) => {
        const cached = await cache.match(request);
        if (cached) return cached;

        try {
          const response = await fetch(request);
          if (response.ok) await cache.put(request, response.clone());
          return response;
        } catch {
          return new Response("", { status: 503, statusText: "Offline" });
        }
      })
    );
    return;
  }

  // Leave RSC, API, and other data requests to Next.js and the browser. Only
  // document navigations are cached as an offline app shell.
  if (request.mode !== "navigate") return;

  const cacheKey = new URL(url.pathname, self.location.origin);
  const networkFetch = fetch(request).then(async (response) => {
    if (response.ok && response.headers.get("content-type")?.includes("text/html")) {
      const cache = await caches.open(CACHE_NAME);
      await cache.put(cacheKey, response.clone());
    }
    return response;
  });
  // 即使逾時改用快取，網路回應仍在背景寫回快取
  event.waitUntil(networkFetch.catch(() => {}));

  event.respondWith(
    (async () => {
      const timeout = new Promise((_, reject) =>
        setTimeout(() => reject(new Error("navigation timeout")), NAVIGATION_TIMEOUT_MS)
      );
      try {
        return await Promise.race([networkFetch, timeout]);
      } catch {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(cacheKey);
        if (cached) return cached;
        // 逾時但網路其實還在跑：沒有快取時繼續等網路，避免誤顯示首頁
        try {
          return await networkFetch;
        } catch {}
        const shell = await cache.match("/");
        if (shell) return shell;
        return new Response("離線狀態", {
          status: 503,
          statusText: "Offline",
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      }
    })()
  );
});
