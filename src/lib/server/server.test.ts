/**
 * Server-side tests: auth, login throttle, /api/cloud, weekly backup.
 * Run: npx tsx src/lib/server/server.test.ts
 * Supabase is replaced by a local HTTP server; nothing leaves this machine.
 */
import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";
import type { AddressInfo } from "node:net";
import type { SupabaseClient } from "@supabase/supabase-js";

// Fake credentials for this test process only
Object.assign(process.env, {
  WORKOUT_USERNAME: "Tester",
  WORKOUT_PASSWORD: "test-password",
  AUTH_SESSION_SECRET: "test-secret",
  SUPABASE_SECRET_KEY: "test-key",
});

let sessionCookie: string | undefined;
const localRequire = createRequire(__filename);
const headersPath = localRequire.resolve("next/headers");
localRequire.cache[headersPath] = {
  id: headersPath,
  filename: headersPath,
  loaded: true,
  exports: { cookies: async () => ({ get: () => (sessionCookie ? { value: sessionCookie } : undefined) }) },
} as unknown as NodeModule;

type Seen = { method: string; path: string; query: URLSearchParams; body: any; prefer: string };
let seen: Seen[] = [];
let respond: (r: Seen) => { status?: number; body?: unknown; headers?: Record<string, string> } = () => ({});

const post = (url: string, body: unknown, headers: Record<string, string> = {}) =>
  new Request(url, { method: "POST", headers, body: typeof body === "string" ? body : JSON.stringify(body) });

async function main() {
  const fake = http.createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      const url = new URL(req.url!, "http://localhost");
      const entry: Seen = {
        method: req.method!,
        path: url.pathname.replace("/rest/v1/", ""),
        query: url.searchParams,
        body: raw ? JSON.parse(raw) : undefined,
        prefer: String(req.headers.prefer || ""),
      };
      seen.push(entry);
      const r = respond(entry);
      res.writeHead(r.status ?? 200, { "Content-Type": "application/json", ...r.headers });
      res.end(req.method === "HEAD" ? undefined : JSON.stringify(r.body ?? []));
    });
  });
  await new Promise<void>((r) => fake.listen(0, "127.0.0.1", r));
  process.env.SUPABASE_URL = `http://127.0.0.1:${(fake.address() as AddressInfo).port}`;

  const auth = await import("./auth");
  const throttle = await import("./loginThrottle");
  const backup = await import("./backup");
  const login = await import("@/app/api/auth/login/route");
  const cloud = await import("@/app/api/cloud/route");

  // --- session token -------------------------------------------------------
  const realNow = Date.now;
  const token = auth.signSessionToken("Tester", true);
  assert.equal(auth.verifySessionToken(token), "Tester");
  assert.equal(auth.verifySessionToken(token.slice(0, -2) + "xx"), null, "tampered signature");
  const forged = Buffer.from(JSON.stringify({ user: "x", exp: Date.now() + 1e9 })).toString("base64url");
  assert.equal(auth.verifySessionToken(`${forged}.${token.split(".")[1]}`), null, "tampered payload");
  const shortToken = auth.signSessionToken("Tester", false);
  Date.now = () => realNow() + 25 * 60 * 60 * 1000;
  assert.equal(auth.verifySessionToken(shortToken), null, "not-remembered session ends after a day");
  assert.equal(auth.verifySessionToken(token), "Tester");
  Date.now = realNow;

  // --- throttle ------------------------------------------------------------
  const t0 = 1_000_000;
  for (let i = 0; i < 4; i++) throttle.recordLoginFailure("ip", t0);
  assert.equal(throttle.getLockRemainingSeconds("ip", t0), 0);
  throttle.recordLoginFailure("ip", t0);
  assert.equal(throttle.getLockRemainingSeconds("ip", t0), 15 * 60);
  assert.equal(throttle.getLockRemainingSeconds("ip", t0 + 15 * 60 * 1000), 0, "lock expires");

  // --- login route ---------------------------------------------------------
  const LOGIN = "http://localhost/api/auth/login";
  const tryLogin = (body: unknown, ip: string) => login.POST(post(LOGIN, body, { "x-forwarded-for": ip }));
  assert.equal((await tryLogin("not json", "1.1.1.1")).status, 400);
  const ok = await tryLogin({ username: "tester", password: "test-password" }, "1.1.1.1");
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get("set-cookie") || "", /HttpOnly/i);
  for (let i = 0; i < 5; i++) {
    assert.equal((await tryLogin({ username: "tester", password: "wrong" }, "2.2.2.2")).status, 401);
  }
  const locked = await tryLogin({ username: "tester", password: "test-password" }, "2.2.2.2");
  assert.equal(locked.status, 429, "locked even with the right password");
  assert.ok(Number(locked.headers.get("retry-after")) > 0);

  // --- /api/cloud ----------------------------------------------------------
  const API = "http://localhost/api/cloud";
  const write = (body: unknown) => cloud.POST(post(API, body));
  assert.equal((await cloud.GET(new Request(API))).status, 401);
  assert.equal((await write({ action: "delete_session", sessionId: "s" })).status, 401);
  assert.equal(seen.length, 0, "database untouched without a session");

  sessionCookie = token;
  for (const bad of [
    "not json",
    {},
    { action: "nope" },
    { action: "upsert_sets" },
    { action: "upsert_sets", rows: [{ id: "a" }, { weight_kg: 1 }] },
    { action: "delete_sets" },
    { action: "delete_sets", ids: [1] },
    { action: "delete_session" },
    { action: "delete_exercise", id: " " },
    { action: "upsert_big_three", row: {} },
  ]) {
    assert.equal((await write(bad)).status, 400, JSON.stringify(bad));
  }
  assert.equal(seen.length, 0, "invalid requests never reach the database");

  // Server time replaces the client clock and is returned for the client cache
  const res = await write({
    action: "upsert_sets",
    rows: [
      { id: "a", reps: 1, updated_at: "2000-01-01T00:00:00.000Z" },
      { id: "a", reps: 2, updated_at: "2000-01-01T00:00:00.000Z" },
    ],
  });
  const { updated_at } = await res.json();
  assert.equal(res.status, 200);
  assert.equal(seen[0].body.length, 1);
  assert.deepEqual(seen[0].body[0], { id: "a", reps: 2, updated_at });
  assert.ok(Math.abs(Date.parse(updated_at) - Date.now()) < 5_000);

  // Missing exercise (FK error): add it without touching existing settings, then retry
  seen = [];
  let failed = false;
  respond = (r) => {
    if (r.path === "workout_sets" && !failed) {
      failed = true;
      return { status: 409, body: { code: "23503", message: "fk" } };
    }
    return {};
  };
  assert.equal((await write({ action: "upsert_sets", rows: [{ id: "a", exercise_id: "ex-swim" }] })).status, 200);
  assert.deepEqual(seen.map((s) => `${s.method} ${s.path}`), [
    "POST workout_sets",
    "GET exercises",
    "POST exercises",
    "POST workout_sets",
  ]);
  assert.match(seen[2].prefer, /ignore-duplicates/);

  // Full read pages past 1000 rows, and a failed count is not mistaken for an empty cloud
  respond = (r) => {
    if (r.method === "HEAD") return { status: 500 };
    if (r.path !== "workout_sets") return {};
    const offset = Number(r.query.get("offset") || 0);
    return { body: Array.from({ length: offset === 0 ? 1000 : 5 }, (_, i) => ({ id: `st-${offset + i}` })) };
  };
  const full = await (await cloud.GET(new Request(`${API}?mode=full`))).json();
  assert.equal(full.rawSets.length, 1005);
  assert.equal(full.hasBwMeta, true);
  assert.equal(full.hasInbodyMeta, true);
  fake.close();
  fake.closeAllConnections();

  // --- weekly backup -------------------------------------------------------
  // Monday 04:00 in Taipei is still Sunday in UTC
  assert.equal(backup.backupFileName(new Date("2026-12-20T20:00:00.000Z")), "backup-2026-12-21.json");
  const makeStorage = (rows: number) => {
    const state = { uploaded: [] as string[], removed: [] as string[], payload: "" };
    const names = Array.from({ length: 13 }, (_, i) => ({ name: `backup-2026-0${1 + Math.floor(i / 9)}-${String(10 + (i % 9))}.json` }))
      .sort((a, b) => b.name.localeCompare(a.name));
    const client = {
      from: () => ({
        select: () => ({
          order: () => ({
            range: async (from: number, to: number) => ({
              data: Array.from({ length: Math.max(0, Math.min(rows, to + 1) - from) }, (_, i) => ({ id: `${from + i}` })),
              error: null,
            }),
          }),
        }),
      }),
      storage: {
        getBucket: async () => ({ data: { id: "b" } }),
        from: () => ({
          upload: async (name: string, blob: Blob) => {
            state.uploaded.push(name);
            state.payload = await blob.text();
            return { error: null };
          },
          list: async () => ({ data: [...names, { name: "keep-me.txt" }], error: null }),
          remove: async (list: string[]) => {
            state.removed.push(...list);
            return { error: null };
          },
        }),
      },
    } as unknown as SupabaseClient;
    return { state, client };
  };
  const good = makeStorage(1500);
  const result = await backup.runFullBackup(good.client, new Date("2026-12-20T20:00:00.000Z"));
  assert.equal(result.counts.workout_sets, 1500);
  assert.equal(JSON.parse(good.state.payload).tables.workout_sets.length, 1500);
  assert.deepEqual(good.state.uploaded, ["backup-2026-12-21.json"]);
  assert.deepEqual(good.state.removed, ["backup-2026-01-10.json"], "only the oldest beyond 12 is pruned");
  const empty = makeStorage(0);
  await assert.rejects(() => backup.runFullBackup(empty.client), /no rows/);
  assert.deepEqual([empty.state.uploaded, empty.state.removed], [[], []], "empty read never replaces good backups");

  console.log("server tests passed");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
