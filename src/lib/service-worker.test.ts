import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";

const ORIGIN = "https://workout.test";
const source = readFileSync(path.join(process.cwd(), "public/sw.js"), "utf8");
const CACHE_NAME = /const CACHE_NAME = "([^"]+)"/.exec(source)![1];
const STATIC_CACHE_NAME = /const STATIC_CACHE_NAME = "([^"]+)"/.exec(source)![1];
const OLD_CACHE_NAME = "workout-pwa-v1";

type FetchImpl = (pathname: string) => Promise<Response>;
const toUrl = (r: string | { url: string }) => new URL(typeof r === "string" ? r : r.url, ORIGIN).href;

class FakeCache {
  store = new Map<string, Response>();
  async match(r: string | { url: string }) {
    return this.store.get(toUrl(r))?.clone();
  }
  async put(r: string | { url: string }, res: Response) {
    this.store.set(toUrl(r), res);
  }
  async delete(r: string | { url: string }) {
    return this.store.delete(toUrl(r));
  }
  async keys() {
    return Array.from(this.store.keys()).map((url) => ({ url }));
  }
}

function html(chunk: string) {
  return new Response(`<html><script src="/_next/static/chunks/${chunk}.js"></script></html>`, {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function boot(fetchImpl: FetchImpl) {
  const all = new Map<string, FakeCache>();
  const caches = {
    async open(name: string) {
      if (!all.has(name)) all.set(name, new FakeCache());
      return all.get(name)!;
    },
    keys: async () => Array.from(all.keys()),
    delete: async (name: string) => all.delete(name),
  };
  const listeners: Record<string, (event: any) => void> = {};
  const state = { skipped: false };
  const context = vm.createContext({
    self: {
      location: { origin: ORIGIN },
      addEventListener: (type: string, fn: (event: any) => void) => (listeners[type] = fn),
      skipWaiting: async () => void (state.skipped = true),
      clients: { claim: async () => {} },
    },
    caches,
    fetch: (r: string | { url: string }) => fetchImpl(new URL(toUrl(r)).pathname),
    // 測試用：把逾時縮短
    setTimeout: (fn: () => void) => setTimeout(fn, 5),
    URL,
    Response: Object.assign(
      function (...args: ConstructorParameters<typeof Response>) {
        return new Response(...args);
      },
      {
        error: () => Response.error(),
        redirect: (to: string, status: number) => Response.redirect(new URL(to, ORIGIN), status),
      }
    ),
  });
  vm.runInContext(source, context);

  async function lifecycle(type: "install" | "activate") {
    let work: Promise<unknown> = Promise.resolve();
    listeners[type]({ waitUntil: (p: Promise<unknown>) => (work = p) });
    await work;
  }
  async function request(pathname: string, init: { mode?: string; headers?: Record<string, string> } = {}) {
    let answer: Promise<Response> | undefined;
    const pending: Promise<unknown>[] = [];
    listeners.fetch({
      request: {
        method: "GET",
        url: ORIGIN + pathname,
        mode: init.mode || "navigate",
        headers: new Headers(init.headers),
      },
      waitUntil: (p: Promise<unknown>) => pending.push(p),
      respondWith: (p: Promise<Response>) => (answer = p),
    });
    return { answer: answer && (await answer), settled: Promise.allSettled(pending) };
  }
  return { caches, all, state, lifecycle, request };
}

const online: FetchImpl = async (p) =>
  p.startsWith("/_next/") || p.startsWith("/icons/") || p === "/manifest.json" ? new Response("asset") : html("new");
const offline: FetchImpl = async () => {
  throw new TypeError("Failed to fetch");
};
const hanging: FetchImpl = () => new Promise(() => {});

async function main() {
  // 線上安裝：頁面與引用的靜態檔都進快取，並啟用新版、清掉舊版
  {
    const sw = boot(online);
    await (await sw.caches.open(OLD_CACHE_NAME)).put("/", html("old"));
    await sw.lifecycle("install");
    assert.equal(sw.state.skipped, true);
    await sw.lifecycle("activate");
    assert.equal(sw.all.has(OLD_CACHE_NAME), false);
    assert.ok(await sw.all.get(CACHE_NAME)!.match("/history"));
    assert.ok(await sw.all.get(STATIC_CACHE_NAME)!.match("/_next/static/chunks/new.js"));
  }

  // 首次安裝時斷線：安裝失敗，不啟用一個沒有首頁的版本
  {
    const sw = boot(offline);
    await assert.rejects(sw.lifecycle("install"));
    assert.equal(sw.state.skipped, false);
  }

  // 更新途中斷線：沿用舊版離線頁，不會更新後反而打不開
  {
    const sw = boot(offline);
    const old = await sw.caches.open(OLD_CACHE_NAME);
    await old.put("/", html("old"));
    await old.put("/workout/abc", html("old"));
    await sw.lifecycle("install");
    await sw.lifecycle("activate");
    const { answer } = await sw.request("/workout/abc");
    assert.match(await answer!.text(), /old\.js/);
  }

  // 靜態檔抓不到時不寫入新 HTML（避免缺檔白畫面）
  {
    const sw = boot(async (p) => (p.startsWith("/_next/") ? new Response("", { status: 404 }) : online(p)));
    await assert.rejects(sw.lifecycle("install"));
    assert.equal(await (await sw.caches.open(CACHE_NAME)).match("/"), undefined);
  }

  // 更新時一併保留最近的訓練頁
  {
    const sw = boot(online);
    const old = await sw.caches.open(OLD_CACHE_NAME);
    await old.put("/", html("old"));
    await old.put("/workout/abc", html("old"));
    await sw.lifecycle("install");
    assert.match(await (await sw.all.get(CACHE_NAME)!.match("/workout/abc"))!.text(), /new\.js/);
  }

  // 導覽：逾時或伺服器 5xx 時用離線頁；沒有快取的網址轉回首頁
  for (const impl of [hanging, offline, async () => new Response("", { status: 502 })] as FetchImpl[]) {
    const sw = boot(impl);
    const cache = await sw.caches.open(CACHE_NAME);
    await cache.put("/history", html("cached"));
    const { answer } = await sw.request("/history");
    assert.match(await answer!.text(), /cached\.js/);
  }
  {
    const sw = boot(offline);
    await (await sw.caches.open(CACHE_NAME)).put("/", html("cached"));
    const { answer } = await sw.request("/unknown");
    assert.equal(answer!.status, 302);
    assert.equal(answer!.headers.get("location"), `${ORIGIN}/`);
  }

  // 頁面內切換逾時：有離線頁才中止（由 Next.js 改走整頁導覽），且 RSC 內容不寫入快取
  {
    const sw = boot(hanging);
    await (await sw.caches.open(CACHE_NAME)).put("/history", html("cached"));
    const { answer } = await sw.request("/history?_rsc=1", { mode: "cors", headers: { RSC: "1" } });
    assert.equal(answer!.type, "error");
  }
  {
    const sw = boot(async () => new Response("flight", { headers: { "content-type": "text/x-component" } }));
    const { answer, settled } = await sw.request("/history?_rsc=1", { mode: "cors", headers: { RSC: "1" } });
    await settled;
    assert.equal(await answer!.text(), "flight");
    assert.equal((await (await sw.caches.open(CACHE_NAME)).keys()).length, 0);
  }

  // API 一律不攔截、不快取
  {
    const sw = boot(online);
    const { answer } = await sw.request("/api/cloud?mode=full", { mode: "cors" });
    assert.equal(answer, undefined);
    assert.equal(sw.all.size, 0);
  }

  // 清理舊靜態檔：仍被引用的保留，未引用的只留最近 80 個
  {
    const sw = boot(online);
    const stat = await sw.caches.open(STATIC_CACHE_NAME);
    await stat.put("/_next/static/chunks/new.js", new Response("x"));
    for (let i = 0; i < 100; i++) await stat.put(`/_next/static/chunks/old-${i}.js`, new Response("x"));
    await sw.lifecycle("install");
    await sw.lifecycle("activate");
    assert.ok(await stat.match("/_next/static/chunks/new.js"));
    assert.equal(await stat.match("/_next/static/chunks/old-0.js"), undefined);
    assert.ok(await stat.match("/_next/static/chunks/old-99.js"));
    assert.equal(stat.store.size, 81);
  }

  console.log("service-worker tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
