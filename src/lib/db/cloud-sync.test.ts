/**
 * Cloud sync tests for src/lib/db/cloud.ts
 * Run: npx tsx src/lib/db/cloud-sync.test.ts
 *
 * The module under test is browser code, so we stub the globals it touches:
 *  - fetch          -> fake /api/cloud backed by an in-memory table store
 *  - localStorage   -> Map-backed Storage
 *  - window         -> EventTarget (records dispatched events)
 *  - navigator      -> { onLine }
 *  - Date.now       -> controllable fake clock
 * cloud.ts keeps module-level state; we reset it between cases with clearCloudMemoryCache().
 */
import assert from "node:assert/strict";
import type { SetItem } from "../types";

// ---------------------------------------------------------------------------
// Fake clock
// ---------------------------------------------------------------------------
const realDateNow = Date.now;
let nowMs = Date.parse("2026-12-01T10:00:00.000Z");
Date.now = () => nowMs;
const advance = (ms: number) => {
  nowMs += ms;
};
const iso = (ms = nowMs) => new Date(ms).toISOString();

// ---------------------------------------------------------------------------
// localStorage / window / navigator stubs
// ---------------------------------------------------------------------------
class MemoryStorage {
  private map = new Map<string, string>();
  get length() {
    return this.map.size;
  }
  key(i: number) {
    return Array.from(this.map.keys())[i] ?? null;
  }
  getItem(k: string) {
    return this.map.has(k) ? this.map.get(k)! : null;
  }
  setItem(k: string, v: string) {
    this.map.set(k, String(v));
  }
  removeItem(k: string) {
    this.map.delete(k);
  }
  clear() {
    this.map.clear();
  }
}
const storage = new MemoryStorage();
const win = new EventTarget();
const dispatchedEvents: string[] = [];
const origDispatch = win.dispatchEvent.bind(win);
(win as any).dispatchEvent = (e: Event) => {
  dispatchedEvents.push(e.type);
  return origDispatch(e);
};
const nav = { onLine: true };

Object.defineProperty(globalThis, "localStorage", { value: storage, configurable: true, writable: true });
Object.defineProperty(globalThis, "window", { value: win, configurable: true, writable: true });
Object.defineProperty(globalThis, "navigator", { value: nav, configurable: true, writable: true });

const READ_CACHE_KEY = "workout_cloud_read_cache_v1";
const LAST_FULL_SYNC_KEY = "workout_last_full_sync_at";
const MIGRATION_FLAG_KEY = "workout_cloud_migrated_v2";

// ---------------------------------------------------------------------------
// Fake /api/cloud server
// ---------------------------------------------------------------------------
type Row = Record<string, any> & { id: string; updated_at: string };
const server = {
  sessions: new Map<string, Row>(),
  exercises: new Map<string, Row>(),
  sets: new Map<string, Row>(),
  bigThree: new Map<string, Row>(),
};
type Call = { method: string; mode?: string; params: Record<string, string>; body?: any };
let calls: Call[] = [];
let networkDown = false;
/** When set, delta responses are computed at request time but delivered only after the gate resolves. */
let deltaGate: Promise<void> | null = null;

function serverStamp(): string {
  // Server stamps updated_at with its own clock (see route.ts withServerTimestamp)
  advance(1);
  return iso();
}

function resetServer() {
  for (const m of Object.values(server)) m.clear();
  calls = [];
  networkDown = false;
  deltaGate = null;
}

function jsonResponse(data: any, status = 200) {
  return {
    status,
    ok: status >= 200 && status < 300,
    json: async () => data,
  };
}

const active = (m: Map<string, Row>) => Array.from(m.values()).filter((r) => !r.deleted_at).map((r) => ({ ...r }));
const since = (m: Map<string, Row>, sinceIso: string) =>
  Array.from(m.values())
    .filter((r) => r.updated_at > sinceIso) // route.ts uses .gt("updated_at", since)
    .sort((a, b) => a.updated_at.localeCompare(b.updated_at))
    .map((r) => ({ ...r }));

(globalThis as any).fetch = async (input: string, init?: { method?: string; body?: string }) => {
  const url = new URL(input, "http://localhost");
  const method = init?.method || "GET";
  const params = Object.fromEntries(url.searchParams.entries());
  const body = init?.body ? JSON.parse(init.body) : undefined;
  calls.push({ method, mode: params.mode, params, body });

  if (networkDown) throw new TypeError("Failed to fetch");
  assert.equal(url.pathname, "/api/cloud");

  if (method === "GET") {
    if (params.mode === "full") {
      return jsonResponse({
        rawSessions: active(server.sessions),
        rawExercises: active(server.exercises),
        rawSets: active(server.sets),
        rawBigThree: Array.from(server.bigThree.values()),
        hasBwMeta: true,
        hasInbodyMeta: true,
      });
    }
    if (params.mode === "delta") {
      const data = {
        deltaSessions: since(server.sessions, params.s),
        deltaExercises: since(server.exercises, params.e),
        deltaSets: since(server.sets, params.st),
        deltaB3: since(server.bigThree, params.b),
      };
      if (deltaGate) await deltaGate;
      return jsonResponse(data);
    }
    return jsonResponse({ error: "unknown mode" }, 400);
  }

  // POST
  const now = serverStamp();
  switch (body.action) {
    case "upsert_sets":
      for (const r of body.rows) server.sets.set(r.id, { ...r, updated_at: now });
      break;
    case "upsert_sessions":
      for (const r of body.rows) server.sessions.set(r.id, { ...r, updated_at: now });
      break;
    case "upsert_exercises":
      for (const r of body.rows) server.exercises.set(r.id, { ...r, updated_at: now });
      break;
    case "delete_sets":
      for (const id of body.ids) {
        const r = server.sets.get(id);
        if (r) server.sets.set(id, { ...r, deleted_at: now, updated_at: now });
      }
      break;
    default:
      return jsonResponse({ error: "unsupported action" }, 400);
  }
  return jsonResponse({ ok: true });
};

// ---------------------------------------------------------------------------
// Row builders (raw DB rows as served by /api/cloud)
// ---------------------------------------------------------------------------
function sessionRow(id: string, status: "in_progress" | "completed", extra: Partial<Row> = {}): Row {
  const t = serverStamp();
  return {
    id,
    date: "2026-12-01",
    month_key: "2026-12",
    display_title: "12/1 (胸) - 三健客 - 第 1 次",
    target_muscle: "胸",
    monthly_index: 1,
    notes: JSON.stringify({ note: "", location: "三健客", status }),
    created_at: t,
    updated_at: t,
    deleted_at: null,
    ...extra,
  };
}

function setRow(id: string, sessionId: string, order: number, extra: Partial<Row> = {}): Row {
  const t = serverStamp();
  return {
    id,
    session_id: sessionId,
    exercise_id: "ex-bench",
    set_order: order,
    set_type: "working",
    weight_kg: 60,
    reps: 8,
    raw_text: null,
    rest_pause_detail: null,
    forced_reps: null,
    is_failure: false,
    feedback: null,
    notes: null,
    created_at: t,
    updated_at: t,
    deleted_at: null,
    ...extra,
  };
}

function exerciseRow(id: string, name: string): Row {
  const t = serverStamp();
  return {
    id,
    name,
    muscle_group: "胸",
    weight_type: "barbell",
    default_notes: null,
    is_favorite: false,
    created_at: t,
    updated_at: t,
    deleted_at: null,
  };
}

/** Simulate another device writing a row directly on the server. */
function serverPut(table: keyof typeof server, row: Row) {
  server[table].set(row.id, { ...row, updated_at: serverStamp() });
}

function localSet(id: string, sessionId: string, order: number, extra: Partial<SetItem> = {}): SetItem {
  return {
    id,
    session_id: sessionId,
    exercise_id: "ex-bench",
    set_order: order,
    set_type: "working",
    weight_kg: 70,
    reps: 5,
    created_at: iso(),
    updated_at: iso(),
    deleted_at: null,
    sync_status: "pending",
    ...extra,
  } as SetItem;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------
const flush = async (n = 10) => {
  for (let i = 0; i < n; i++) await new Promise((r) => setImmediate(r));
};
const gets = (mode?: string) => calls.filter((c) => c.method === "GET" && (!mode || c.mode === mode));
const diskMarks = () => JSON.parse(storage.getItem(READ_CACHE_KEY) || "null")?.marks;
const maxUpdated = (m: Map<string, Row>) =>
  Array.from(m.values())
    .filter((r) => !r.deleted_at)
    .reduce((max, r) => (r.updated_at > max ? r.updated_at : max), new Date(0).toISOString());

function seedBasic() {
  server.exercises.set("ex-bench", exerciseRow("ex-bench", "槓鈴臥推"));
  server.sessions.set("s1", sessionRow("s1", "completed"));
  server.sets.set("st1", setRow("st1", "s1", 1));
  server.sets.set("st2", setRow("st2", "s1", 2));
}

const knownBugs: string[] = [];

type CloudModule = typeof import("./cloud");
let cloud: CloudModule;

async function reset() {
  await flush();
  cloud.clearCloudMemoryCache();
  storage.clear();
  storage.setItem(MIGRATION_FLAG_KEY, "true"); // skip legacy Dexie rescue
  resetServer();
  dispatchedEvents.length = 0;
  nav.onLine = true;
  advance(60 * 60 * 1000);
}

async function test(name: string, fn: () => Promise<void>) {
  await reset();
  try {
    await fn();
    console.log(`  ok - ${name}`);
  } catch (err) {
    console.error(`  FAIL - ${name}`);
    throw err;
  }
}

/**
 * Documents a real sync bug without failing the suite. The body asserts the CORRECT behavior;
 * if it throws, the bug is still present and is logged. If it passes, the bug was fixed and the
 * test should be promoted to a regular test().
 */
async function knownBug(name: string, location: string, fn: () => Promise<void>) {
  await reset();
  try {
    await fn();
    console.log(`  ok (KNOWN BUG APPEARS FIXED - promote to test()) - ${name}`);
  } catch (err: any) {
    knownBugs.push(`${name} [${location}]`);
    console.log(`  SKIP (KNOWN BUG, ${location}) - ${name}\n      -> ${err?.message?.split("\n")[0]}`);
  }
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------
async function main() {
  cloud = await import("./cloud");
  console.log("cloud-sync tests");

  await test("1. cold start does a full fetch, records watermarks, and serves cache within TTL", async () => {
    seedBasic();
    const snap = await cloud.fetchCloudSnapshot(false);
    assert.equal(gets("full").length, 1);
    assert.equal(gets("delta").length, 0);
    assert.deepEqual(snap.sessions.map((s) => s.id), ["s1"]);
    assert.deepEqual(snap.sets.map((s) => s.id), ["st1", "st2"]);
    assert.deepEqual(snap.exercises.map((e) => e.id), ["ex-bench"]);

    const marks = diskMarks();
    assert.equal(marks.workout_sessions, maxUpdated(server.sessions));
    assert.equal(marks.workout_sets, maxUpdated(server.sets));
    assert.equal(marks.exercises, maxUpdated(server.exercises));
    assert.equal(marks.big_three_records, new Date(0).toISOString());
    assert.equal(Number(storage.getItem(LAST_FULL_SYNC_KEY)), nowMs);

    const before = calls.length;
    advance(5_000);
    const again = await cloud.fetchCloudSnapshot(false);
    assert.equal(calls.length, before, "no network request within TTL");
    assert.equal(again, snap, "same cached object within TTL");
  });

  await test("2. after TTL, non-forced fetch uses mode=delta with 60s overlap and merges/deletes rows", async () => {
    seedBasic();
    server.sessions.set("s2", sessionRow("s2", "completed", { date: "2026-12-02" }));
    server.sets.set("st5", setRow("st5", "s2", 1));
    await cloud.fetchCloudSnapshot(false);
    const marksBefore = { ...diskMarks() };

    advance(11_000);
    // Another device: edit st1, soft-delete st2, add st3, soft-delete session s2
    serverPut("sets", { ...server.sets.get("st1")!, weight_kg: 100 });
    serverPut("sets", { ...server.sets.get("st2")!, deleted_at: iso() });
    serverPut("sets", setRow("st3", "s1", 3));
    // route.ts delete_session soft-deletes the session AND its sets
    serverPut("sessions", { ...server.sessions.get("s2")!, deleted_at: iso() });
    serverPut("sets", { ...server.sets.get("st5")!, deleted_at: iso() });

    const callsBefore = calls.length;
    const snap = await cloud.fetchCloudSnapshot(false);
    const newCalls = calls.slice(callsBefore);
    assert.deepEqual(newCalls.map((c) => c.mode), ["delta"], "exactly one delta request, no full");

    const p = newCalls[0].params;
    const minus60 = (s: string) => new Date(Date.parse(s) - 60_000).toISOString();
    assert.equal(p.s, minus60(marksBefore.workout_sessions));
    assert.equal(p.st, minus60(marksBefore.workout_sets));
    assert.equal(p.e, minus60(marksBefore.exercises));
    assert.equal(p.b, new Date(0).toISOString(), "epoch watermark clamps at 0 instead of going negative");

    assert.deepEqual(snap.sets.map((s) => s.id).sort(), ["st1", "st3"]);
    assert.equal(snap.sets.find((s) => s.id === "st1")!.weight_kg, 100);
    assert.deepEqual(snap.sessions.map((s) => s.id), ["s1"], "deleted session removed");
    assert.ok(!snap.sets.some((s) => s.session_id === "s2"), "sets of deleted session removed");

    const marksAfter = diskMarks();
    assert.equal(marksAfter.workout_sets, Array.from(server.sets.values()).reduce((m, r) => (r.updated_at > m ? r.updated_at : m), ""));
    assert.ok(marksAfter.workout_sessions > marksBefore.workout_sessions, "session watermark advanced (incl. deleted rows)");

    // Delta result is cached for TTL again
    const before = calls.length;
    advance(1_000);
    await cloud.fetchCloudSnapshot(false);
    assert.equal(calls.length, before);
  });

  await test("3. full resync when last full sync is older than 24h (delta before that)", async () => {
    seedBasic();
    await cloud.fetchCloudSnapshot(false);
    assert.equal(gets("full").length, 1);

    advance(23 * 60 * 60 * 1000);
    await cloud.fetchCloudSnapshot(false);
    assert.equal(gets("full").length, 1, "within 24h -> delta");
    assert.equal(gets("delta").length, 1);

    advance(60 * 60 * 1000 + 1);
    await cloud.fetchCloudSnapshot(false);
    assert.equal(gets("full").length, 2, "> 24h since last full -> full");
    assert.equal(gets("delta").length, 1);
    assert.equal(Number(storage.getItem(LAST_FULL_SYNC_KEY)), nowMs, "full sync timestamp refreshed");

    // Missing full-sync marker (e.g. storage wiped) also forces full
    storage.removeItem(LAST_FULL_SYNC_KEY);
    advance(11_000);
    await cloud.fetchCloudSnapshot(false);
    assert.equal(gets("full").length, 3);

    // force=true always does full
    await cloud.fetchCloudSnapshot(true);
    assert.equal(gets("full").length, 4);
  });

  await test("4. local upsert while a delta request is in flight is not lost", async () => {
    seedBasic();
    await cloud.fetchCloudSnapshot(false);
    advance(11_000);
    serverPut("sets", { ...server.sets.get("st1")!, reps: 12 }); // another device

    let release!: () => void;
    deltaGate = new Promise<void>((r) => (release = r));
    const pending = cloud.fetchCloudSnapshot(false);
    await flush();
    assert.equal(gets("delta").length, 1, "delta in flight");

    // Local write lands while the delta response is still in flight
    await cloud.upsertCloudSets([localSet("st-new", "s1", 3)]);
    release();
    const snap = await pending;

    assert.ok(snap.sets.some((s) => s.id === "st-new"), "local set survived delta apply");
    assert.equal(snap.sets.find((s) => s.id === "st1")!.reps, 12, "remote change applied too");
    assert.equal(snap.sets.length, 3);
    // Disk cache reflects merged state too
    const disk = JSON.parse(storage.getItem(READ_CACHE_KEY)!);
    assert.ok(disk.snapshot.sets.some((s: any) => s.id === "st-new"));
  });

  await test("4b. cache cleared while delta in flight falls back to a full fetch", async () => {
    seedBasic();
    await cloud.fetchCloudSnapshot(false);
    advance(11_000);
    let release!: () => void;
    deltaGate = new Promise<void>((r) => (release = r));
    const pending = cloud.refreshFromCloud(false);
    await flush();
    cloud.clearCloudMemoryCache(); // e.g. logout / 401 during the await
    deltaGate = null;
    release();
    const { snapshot, changed } = await pending;
    assert.equal(gets("full").length, 2, "fell back to full fetch");
    assert.equal(changed, true);
    assert.deepEqual(snapshot.sets.map((s) => s.id), ["st1", "st2"]);
  });

  await test("5. offline: delta failure with existing cache returns cached data", async () => {
    seedBasic();
    const first = await cloud.fetchCloudSnapshot(false);
    advance(11_000);
    networkDown = true;
    nav.onLine = false;
    const snap = await cloud.fetchCloudSnapshot(false);
    assert.equal(snap, first, "returns cached snapshot instead of throwing");
    assert.equal(gets("delta").length, 1, "delta was attempted");

    // Actual behavior: network failure while navigator.onLine === true rethrows
    nav.onLine = true;
    advance(11_000);
    await assert.rejects(() => cloud.fetchCloudSnapshot(false), /Failed to fetch/);

    // Actual behavior: offline with stale (>24h) full sync goes the full path and throws
    nav.onLine = false;
    advance(25 * 60 * 60 * 1000);
    await assert.rejects(() => cloud.fetchCloudSnapshot(false), /Failed to fetch/);
  });

  await test("6. session status change via delta re-derives set completion", async () => {
    server.exercises.set("ex-bench", exerciseRow("ex-bench", "槓鈴臥推"));
    server.sessions.set("s1", sessionRow("s1", "in_progress"));
    server.sets.set("a", setRow("a", "s1", 1));
    server.sets.set("b", setRow("b", "s1", 2, { feedback: "completed" }));
    let snap = await cloud.fetchCloudSnapshot(false);
    const byId = (id: string) => snap.sets.find((s) => s.id === id)!;
    assert.equal(snap.sessions[0].status, "in_progress");
    assert.equal(byId("a").is_completed, false, "in-progress session: unmarked set is not completed");
    assert.equal(byId("b").is_completed, true);

    // Another device finishes the session (only the session row changes)
    advance(11_000);
    serverPut("sessions", { ...server.sessions.get("s1")!, notes: JSON.stringify({ note: "", location: "三健客", status: "completed" }) });
    snap = await cloud.fetchCloudSnapshot(false);
    assert.equal(gets("delta").length, 1);
    assert.equal(snap.sessions[0].status, "completed");
    assert.equal(byId("a").is_completed, undefined, "completed session: derived completion is undefined");
    assert.equal(byId("b").is_completed, true, "explicit completed feedback is kept");

    // And back to in_progress
    advance(11_000);
    serverPut("sessions", { ...server.sessions.get("s1")!, notes: JSON.stringify({ note: "", location: "三健客", status: "in_progress" }) });
    snap = await cloud.fetchCloudSnapshot(false);
    assert.equal(byId("a").is_completed, false);
    assert.equal(byId("b").is_completed, true);
  });

  await test("7. disk cache hydration returns cached data immediately and triggers background delta", async () => {
    seedBasic();
    await cloud.fetchCloudSnapshot(false);
    const savedCache = storage.getItem(READ_CACHE_KEY)!;
    const savedFull = storage.getItem(LAST_FULL_SYNC_KEY)!;

    // Simulate a fresh page load: memory state gone, localStorage persisted
    cloud.clearCloudMemoryCache();
    storage.setItem(READ_CACHE_KEY, savedCache);
    storage.setItem(LAST_FULL_SYNC_KEY, savedFull);
    calls = [];
    dispatchedEvents.length = 0;
    advance(5 * 60 * 1000);
    serverPut("sets", setRow("st-remote", "s1", 3)); // change from another device

    let resolved = false;
    const p = cloud.fetchCloudSnapshot(false).then((s) => {
      resolved = true;
      return s;
    });
    const snap = await p;
    assert.ok(resolved);
    assert.deepEqual(snap.sets.map((s) => s.id), ["st1", "st2"], "stale disk data returned immediately");
    assert.equal(gets("full").length, 0, "no full download on hydration");
    assert.equal(gets("delta").length, 1, "background delta started");
    const savedMarks = JSON.parse(savedCache).marks;
    assert.equal(gets("delta")[0].params.st, new Date(Date.parse(savedMarks.workout_sets) - 60_000).toISOString());

    await flush();
    assert.ok(dispatchedEvents.includes("workout:data_changed"), "UI notified after background delta");
    const before = calls.length;
    const fresh = await cloud.fetchCloudSnapshot(false);
    assert.equal(calls.length, before, "within TTL after background delta");
    assert.ok(fresh.sets.some((s) => s.id === "st-remote"), "background delta merged remote change");

    // Hydration happens at most once per session: after clearing memory (but not disk), next cold call is full
    const cache2 = storage.getItem(READ_CACHE_KEY)!;
    const full2 = storage.getItem(LAST_FULL_SYNC_KEY)!;
    cloud.clearCloudMemoryCache(); // also resets diskCacheHydratedInSession
    storage.setItem(READ_CACHE_KEY, cache2);
    storage.setItem(LAST_FULL_SYNC_KEY, full2);
    calls = [];
    await cloud.fetchCloudSnapshot(false);
    assert.equal(gets("full").length, 0, "clearCloudMemoryCache re-enables hydration");
  });

  // -------------------------------------------------------------------------
  // Sync race regressions (previously known bugs, now guarded by localTouchedAt in cloud.ts)
  // -------------------------------------------------------------------------
  await test(
    "regression: local edit of the SAME set during in-flight delta is overwritten by the stale delta row",
    async () => {
      seedBasic();
      await cloud.fetchCloudSnapshot(false);
      // First local edit of st1 (e.g. weight change) -> server row now newer than watermark
      await cloud.upsertCloudSets([localSet("st1", "s1", 1, { weight_kg: 80 })]);
      advance(11_000);

      // Delta is read by the server now (contains st1 @ weight 80, not completed)...
      let release!: () => void;
      deltaGate = new Promise<void>((r) => (release = r));
      const pending = cloud.fetchCloudSnapshot(false);
      await flush();
      // ...while the user marks st1 completed (second local edit within the 60s overlap window)
      await cloud.upsertCloudSets([localSet("st1", "s1", 1, { weight_kg: 80, is_completed: true })]);
      release();
      const snap = await pending;
            assert.equal(snap.sets.find((s) => s.id === "st1")!.is_completed, true, "local completion lost");
    }
  );

  await test(
    "regression: set deleted locally during in-flight delta is resurrected by the stale delta row",
    async () => {
      seedBasic();
      await cloud.fetchCloudSnapshot(false);
      await cloud.upsertCloudSets([localSet("st-x", "s1", 3)]);
      advance(11_000);
      let release!: () => void;
      deltaGate = new Promise<void>((r) => (release = r));
      const pending = cloud.fetchCloudSnapshot(false);
      await flush();
      await cloud.deleteCloudSets(["st-x"]);
      release();
      const snap = await pending;
      assert.ok(!snap.sets.some((s) => s.id === "st-x"), "deleted set reappeared");
    }
  );

  await test(
    "regression: (low severity) session deleted via delta without its sets being soft-deleted: active set rows in the 60s overlap window are re-added as orphans",
    async () => {
      seedBasic();
      server.sessions.set("s2", sessionRow("s2", "completed", { date: "2026-12-02" }));
      server.sets.set("st5", setRow("st5", "s2", 1)); // created < 60s before the watermark
      await cloud.fetchCloudSnapshot(false);
      advance(11_000);
      // e.g. upsert_sessions with deleted_at set (bulkUpsertCloudSessions / import) - no cascade to sets
      serverPut("sessions", { ...server.sessions.get("s2")!, deleted_at: iso() });
      const snap = await cloud.fetchCloudSnapshot(false);
      assert.ok(!snap.sessions.some((s) => s.id === "s2"));
      assert.ok(!snap.sets.some((s) => s.session_id === "s2"), "orphan set of deleted session re-added");
    }
  );

  Date.now = realDateNow;
  if (knownBugs.length) {
    console.log(`\n${knownBugs.length} known bug(s) documented (not failing):`);
    for (const b of knownBugs) console.log(`  - ${b}`);
  }
  console.log("cloud-sync tests passed");
}

main().catch((err) => {
  Date.now = realDateNow;
  console.error(err);
  process.exit(1);
});
