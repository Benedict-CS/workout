const CACHE_NAME = "workout-pwa-v25";
const STATIC_CACHE_NAME = "workout-static-v3";
// 健身房訊號弱時，頁面導覽最多等網路 3 秒，逾時改用離線快取
const NAVIGATION_TIMEOUT_MS = 3000;

// 頁面內切換（RSC）逾時就中止，讓 Next.js 改走整頁導覽，再由離線快取接手
const RSC_TIMEOUT_MS = 5000;
// 已不被任何快取頁面引用的舊版靜態檔，最多保留這麼多（給還開著舊版的分頁使用）
const MAX_UNREFERENCED_ASSETS = 80;
// 換版時一併重新快取最近開過的訓練頁，避免訓練到一半更新後離線打不開
const MAX_MIGRATED_WORKOUT_PAGES = 3;

function pageKey(pathname) {
  return new URL(pathname, self.location.origin).href;
}

function extractStaticAssets(html) {
  return Array.from(new Set(html.match(/\/_next\/static\/[^"'\s)\\]+/g) || []));
}

function isHtmlPage(response) {
  return (
    response.ok &&
    !response.redirected &&
    Boolean(response.headers.get("content-type")?.includes("text/html"))
  );
}

// 快取頁面 HTML，並一併快取它引用的 /_next/static 檔案，
// 讓從未在線上開過的頁面離線時也能完整啟動（不會卡在載入畫面）。
// 靜態檔全部就緒才寫入 HTML：絕不讓新 HTML 配上缺檔的靜態資源。
async function storePageWithAssets(pathname, response) {
  if (!isHtmlPage(response)) return false;
  const html = await response.clone().text();
  const staticCache = await caches.open(STATIC_CACHE_NAME);
  const results = await Promise.all(
    extractStaticAssets(html).map(async (asset) => {
      try {
        if (await staticCache.match(asset)) return true;
        const res = await fetch(asset);
        if (!res.ok) return false;
        await staticCache.put(asset, res);
        return true;
      } catch {
        return false;
      }
    })
  );
  if (!results.every(Boolean)) return false;
  const pageCache = await caches.open(CACHE_NAME);
  await pageCache.put(pageKey(pathname), response);
  return true;
}

async function cachePageWithAssets(pathname) {
  const response = await fetch(pathname, { cache: "no-store", credentials: "include" });
  return storePageWithAssets(pathname, response);
}

async function getOldPageCacheNames() {
  const names = await caches.keys();
  return names.filter((name) => name.startsWith("workout-pwa-") && name !== CACHE_NAME);
}

// 單一項目：先抓新版，失敗就沿用舊版快取（舊版靜態檔仍在），避免弱訊號時更新反而弄丟離線頁
async function precacheUrl(url, oldNames) {
  try {
    if (url.startsWith("/icons/") || url === "/manifest.json") {
      const response = await fetch(url, { cache: "no-store" });
      if (response.ok) {
        const cache = await caches.open(CACHE_NAME);
        await cache.put(pageKey(url), response);
        return true;
      }
    } else if (await cachePageWithAssets(url)) {
      return true;
    }
  } catch {}
  for (const name of oldNames) {
    const old = await (await caches.open(name)).match(pageKey(url));
    if (old) {
      await (await caches.open(CACHE_NAME)).put(pageKey(url), old);
      return true;
    }
  }
  return false;
}

async function recentWorkoutPaths(oldNames) {
  const paths = [];
  for (const name of oldNames) {
    for (const request of await (await caches.open(name)).keys()) {
      const { pathname } = new URL(request.url);
      if (pathname.startsWith("/workout/") && pathname !== "/workout/new") paths.push(pathname);
    }
  }
  return Array.from(new Set(paths)).slice(-MAX_MIGRATED_WORKOUT_PAGES);
}

// 靜態檔快取跨版本共用，會隨每次部署變大：清掉較舊且已沒有頁面引用的檔案
async function pruneStaticCache() {
  const referenced = new Set();
  const pageCache = await caches.open(CACHE_NAME);
  for (const request of await pageCache.keys()) {
    const response = await pageCache.match(request);
    if (!response?.headers.get("content-type")?.includes("text/html")) continue;
    for (const asset of extractStaticAssets(await response.text())) {
      referenced.add(new URL(asset, self.location.origin).href);
    }
  }
  const staticCache = await caches.open(STATIC_CACHE_NAME);
  const unreferenced = (await staticCache.keys()).filter((r) => !referenced.has(r.url));
  const stale = unreferenced.slice(0, Math.max(0, unreferenced.length - MAX_UNREFERENCED_ASSETS));
  await Promise.all(stale.map((request) => staticCache.delete(request)));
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
    (async () => {
      const oldNames = await getOldPageCacheNames();
      const workoutPaths = await recentWorkoutPaths(oldNames);
      // 逐項處理：單一路徑失敗不拖垮整批
      const [homeReady] = await Promise.all(
        [...PRECACHE_URLS, ...workoutPaths].map((url) => precacheUrl(url, oldNames))
      );
      // 連首頁都沒有就不啟用新版，繼續用舊版，下次開啟再試
      if (!homeReady) throw new Error("App shell could not be cached");
      await self.skipWaiting();
    })()
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter(
            (name) =>
              (name.startsWith("workout-pwa-") && name !== CACHE_NAME) ||
              (name.startsWith("workout-static-") && name !== STATIC_CACHE_NAME)
          )
          .map((name) => caches.delete(name))
      );
      await self.clients.claim();
      await pruneStaticCache().catch(() => {});
    })()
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

  // 頁面內切換：資料不快取，只加上逾時，弱訊號時點了不會一直沒反應
  if (request.headers.get("RSC") === "1" && !request.headers.get("Next-Router-Prefetch")) {
    event.respondWith(fetchRscWithTimeout(request, url.pathname));
    return;
  }

  // Leave prefetch, API, and other data requests to Next.js and the browser. Only
  // document navigations are cached as an offline app shell.
  if (request.mode !== "navigate") return;

  const networkFetch = fetch(request);
  // 即使逾時改用快取，網路回應仍在背景寫回快取
  event.waitUntil(
    networkFetch
      .then((response) => storePageWithAssets(url.pathname, response.clone()))
      .catch(() => {})
  );
  event.respondWith(respondToNavigation(networkFetch, url));
});

function rejectAfter(ms) {
  return new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms));
}

async function fetchRscWithTimeout(request, pathname) {
  const networkFetch = fetch(request);
  try {
    return await Promise.race([networkFetch, rejectAfter(RSC_TIMEOUT_MS)]);
  } catch {
    const cached = await (await caches.open(CACHE_NAME)).match(pageKey(pathname));
    // 沒有離線頁可接手時，繼續等網路
    if (!cached) return networkFetch.catch(() => Response.error());
    return Response.error();
  }
}

async function respondToNavigation(networkFetch, url) {
  const cache = await caches.open(CACHE_NAME);
  try {
    const response = await Promise.race([networkFetch, rejectAfter(NAVIGATION_TIMEOUT_MS)]);
    if (response.status < 500) return response;
    // 伺服器暫時故障：有離線頁就用離線頁
    return (await cache.match(pageKey(url.pathname))) || response;
  } catch {
    const cached = await cache.match(pageKey(url.pathname));
    if (cached) return cached;
    // 逾時但網路其實還在跑：沒有快取時繼續等網路，避免誤顯示首頁
    try {
      return await networkFetch;
    } catch {}
    // 沒快取過的頁面改到首頁；用轉址而不是直接回首頁內容，網址才會與畫面一致
    if (url.pathname !== "/" && (await cache.match(pageKey("/")))) {
      return Response.redirect("/", 302);
    }
    return new Response("目前離線，請連上網路後再開啟。", {
      status: 503,
      statusText: "Offline",
      headers: { "Content-Type": "text/plain; charset=utf-8" },
    });
  }
}
