const CACHE_NAME = "workout-pwa-v21";
const STATIC_CACHE_NAME = "workout-static-v2";
const PRECACHE_URLS = [
  "/",
  "/manifest.json",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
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
          const response = await fetch(url, { cache: "no-store" });
          if (response.ok) await cache.put(new URL(url, self.location.origin), response);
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

  event.respondWith(
    fetch(request)
      .then(async (response) => {
        if (response.ok && response.headers.get("content-type")?.includes("text/html")) {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(new URL(url.pathname, self.location.origin), response.clone());
        }
        return response;
      })
      .catch(async () => {
        const cache = await caches.open(CACHE_NAME);
        const cached = await cache.match(new URL(url.pathname, self.location.origin));
        if (cached) return cached;
        const shell = await cache.match("/");
        if (shell) return shell;
        return new Response("離線狀態", {
          status: 503,
          statusText: "Offline",
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      })
  );
});
