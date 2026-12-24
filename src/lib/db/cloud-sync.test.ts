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
/** Number of upcoming requests that fail at the network level before reaching the server. */
let dropRequests = 0;
/** Number of upcoming requests that never get an answer (dead connection) until the client aborts them. */
let hangRequests = 0;
/** When set, delta responses are computed at request time but delivered only after the gate resolves. */
let deltaGate: Promise<void> | null = null;
/** Same idea for mode=full. */
let fullGate: Promise<void> | null = null;
/** POST gates, consumed in order: the write only reaches the server after its gate resolves. */
let postGates: Promise<void>[] = [];

function serverStamp(): string {
  // Server stamps updated_at with its own clock (see route.ts withServerTimestamp)
  advance(1);
  return iso();
}

function resetServer() {
  for (const m of Object.values(server)) m.clear();
  calls = [];
  networkDown = false;
  dropRequests = 0;
  hangRequests = 0;
  deltaGate = null;
  fullGate = null;
  postGates = [];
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

(globalThis as any).fetch = async (input: string, init?: { method?: string; body?: string; signal?: AbortSignal }) => {
  const url = new URL(input, "http://localhost");
  const method = init?.method || "GET";
  const params = Object.fromEntries(url.searchParams.entries());
  const body = init?.body ? JSON.parse(init.body) : undefined;
  calls.push({ method, mode: params.mode, params, body });

  if (dropRequests > 0) {
    dropRequests--;
    throw new TypeError("Failed to fetch");
  }
  if (networkDown) throw new TypeError("Failed to fetch");
  if (hangRequests > 0) {
    hangRequests--;
    await new Promise((_, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("aborted"))));
  }
  assert.equal(url.pathname, "/api/cloud");

  if (method === "GET") {
    if (params.mode === "full") {
      const data = {
        rawSessions: active(server.sessions),
        rawExercises: active(server.exercises),
        rawSets: active(server.sets),
        rawBigThree: Array.from(server.bigThree.values()),
        hasBwMeta: true,
        hasInbodyMeta: true,
      };
      if (fullGate) await fullGate;
      return jsonResponse(data);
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
    if (params.mode === "all_ids") {
      const all = (m: Map<string, Row>) => Array.from(m.values()).map((r) => ({ ...r }));
      return jsonResponse({ sessionsAll: all(server.sessions), exercisesAll: all(server.exercises), setsAll: all(server.sets) });
    }
    return jsonResponse({ error: "unknown mode" }, 400);
  }

  // POST
  const gate = postGates.shift();
  if (gate) await gate;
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
    case "delete_session":
      for (const [id, r] of server.sets) {
        if (r.session_id === body.sessionId) server.sets.set(id, { ...r, deleted_at: now, updated_at: now });
      }
      server.sessions.set(body.sessionId, { ...server.sessions.get(body.sessionId)!, deleted_at: now, updated_at: now });
      break;
    case "delete_exercise": {
      const r = server.exercises.get(body.id);
      if (r) server.exercises.set(body.id, { ...r, deleted_at: now, updated_at: now });
      break;
    }
    case "upsert_big_three":
      server.bigThree.set(body.row.id, { ...body.row, updated_at: now });
      break;
    default:
      return jsonResponse({ error: "unsupported action" }, 400);
  }
  return jsonResponse({ ok: true, updated_at: now });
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

  await test("5. offline or unreachable: delta failure with existing cache returns cached data", async () => {
    seedBasic();
    const first = await cloud.fetchCloudSnapshot(false);
    advance(11_000);
    networkDown = true;
    nav.onLine = false;
    const snap = await cloud.fetchCloudSnapshot(false);
    assert.equal(snap, first, "returns cached snapshot instead of throwing");
    assert.equal(gets("delta").length, 1, "delta was attempted once, no pointless retry while offline");

    // Phone claims to be online but nothing gets through (gym signal): cached data as well
    // (within the cool-down after a failure no new request is made at all)
    nav.onLine = true;
    advance(11_000);
    calls = [];
    assert.equal((await cloud.fetchCloudSnapshot(false)).sets.length, first.sets.length);
    assert.equal(calls.length, 0);
    advance(5_000);
    assert.equal((await cloud.fetchCloudSnapshot(false)).sets.length, first.sets.length);
    assert.equal(calls.length, 2, "one attempt plus one retry");

    // Offline when the daily full resync is due: keep showing the cached data
    nav.onLine = false;
    advance(25 * 60 * 60 * 1000);
    assert.equal((await cloud.fetchCloudSnapshot(false)).sets.length, first.sets.length);
    // An explicit forced fetch still reports the failure
    await assert.rejects(() => cloud.fetchCloudSnapshot(true), /網路/);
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

  // -------------------------------------------------------------------------
  // Full resync / multi-write / logout races
  // -------------------------------------------------------------------------
  const gated = () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    return { gate, release };
  };

  await test("full resync in flight does not drop local writes or resurrect local deletes", async () => {
    seedBasic();
    server.sessions.set("s2", sessionRow("s2", "completed", { date: "2026-12-02" }));
    server.sets.set("st9", setRow("st9", "s2", 1));
    server.exercises.set("ex-squat", exerciseRow("ex-squat", "槓鈴深蹲"));
    await cloud.fetchCloudSnapshot(false);
    advance(25 * 60 * 60 * 1000);

    const { gate, release } = gated();
    fullGate = gate;
    const pending = cloud.fetchCloudSnapshot(false);
    await flush();
    assert.equal(gets("full").length, 2, "daily full resync in flight");
    await cloud.upsertCloudSets([localSet("st-new", "s1", 3), localSet("st1", "s1", 1, { weight_kg: 77 })]);
    await cloud.deleteCloudSets(["st2"]);
    await cloud.deleteCloudSession("s2");
    await cloud.deleteCloudExercise("ex-squat");
    release();
    const snap = await pending;

    assert.deepEqual(snap.sets.map((s) => s.id).sort(), ["st-new", "st1"]);
    assert.equal(snap.sets.find((s) => s.id === "st1")!.weight_kg, 77);
    assert.deepEqual(snap.sessions.map((s) => s.id), ["s1"]);
    assert.deepEqual(snap.exercises.map((e) => e.id), ["ex-bench"]);
  });

  await test("write during the very first load shows up without waiting for the next refresh", async () => {
    seedBasic();
    const { gate, release } = gated();
    fullGate = gate;
    const pending = cloud.fetchCloudSnapshot(false);
    await flush();
    await cloud.upsertCloudSets([localSet("st-new", "s1", 3)]);
    advance(5); // the response arrives after the write
    release();
    await pending;
    await flush();
    assert.ok((await cloud.fetchCloudSnapshot(false)).sets.some((s) => s.id === "st-new"));
  });

  await test("logout while a full fetch is in flight leaves nothing in localStorage", async () => {
    seedBasic();
    const { gate, release } = gated();
    fullGate = gate;
    const pending = cloud.fetchCloudSnapshot(false);
    await flush();
    cloud.clearCloudMemoryCache();
    release();
    await pending;
    assert.equal(storage.getItem(READ_CACHE_KEY), null, "personal data written back after logout");
  });

  await test("stale delta does not undo exercise, body weight or big-three edits", async () => {
    seedBasic();
    const bw = {
      id: "bw-2026-12-01",
      date: "2026-12-01",
      weight_kg: 63,
      created_at: iso(),
      updated_at: iso(),
      sync_status: "synced" as const,
    };
    const b3 = {
      id: "big-three-global",
      bench_press_kg: 60,
      squat_kg: 90,
      deadlift_kg: 90,
      total_kg: 240,
      updated_at: iso(),
      sync_status: "synced" as const,
    };
    let snap = await cloud.fetchCloudSnapshot(false);
    await cloud.upsertCloudBodyWeight(bw);
    await cloud.upsertCloudBigThree(b3);
    await cloud.upsertCloudExercise({ ...snap.exercises[0], is_favorite: false });
    advance(11_000);

    const { gate, release } = gated();
    deltaGate = gate;
    const pending = cloud.fetchCloudSnapshot(false);
    await flush();
    await cloud.upsertCloudExercise({ ...snap.exercises[0], is_favorite: true });
    await cloud.deleteCloudBodyWeight(bw.id);
    await cloud.upsertCloudBigThree({ ...b3, bench_press_kg: 65, total_kg: 245 });
    release();
    snap = await pending;
    assert.equal(snap.exercises[0].is_favorite, true, "favourite flipped back");
    assert.equal(snap.bodyWeights.length, 0, "deleted body weight came back");
    assert.equal(snap.bigThree!.bench_press_kg, 65);
  });

  await test("quick successive writes to one set reach the server in order; other sets are not blocked", async () => {
    seedBasic();
    await cloud.fetchCloudSnapshot(false);
    const slow = gated();
    postGates = [slow.gate];
    const first = cloud.upsertCloudSets([localSet("st1", "s1", 1, { reps: 5, is_completed: true })]);
    await flush();
    const second = cloud.upsertCloudSets([localSet("st1", "s1", 1, { reps: 6, is_completed: false })]);
    await cloud.upsertCloudSets([localSet("st2", "s1", 2, { reps: 9 })]);
    assert.equal(server.sets.get("st2")!.reps, 9, "unrelated set saved while st1 is still pending");
    slow.release();
    await Promise.all([first, second]);
    assert.equal(server.sets.get("st1")!.reps, 6, "older request overwrote the newer edit");
    assert.equal((await cloud.fetchCloudSnapshot(false)).sets.find((s) => s.id === "st1")!.reps, 6);
  });

  await test("a failed write does not block the next write to the same set", async () => {
    seedBasic();
    await cloud.fetchCloudSnapshot(false);
    networkDown = true;
    await assert.rejects(() => cloud.upsertCloudSets([localSet("st1", "s1", 1)]), /網路/);
    networkDown = false;
    await cloud.upsertCloudSets([localSet("st1", "s1", 1, { reps: 11 })]);
    assert.equal(server.sets.get("st1")!.reps, 11);
  });

  await test("a brief network drop is retried once, for reads and writes", async () => {
    seedBasic();
    dropRequests = 1;
    await cloud.fetchCloudSnapshot(false);
    dropRequests = 1;
    await cloud.upsertCloudSets([localSet("st1", "s1", 1, { reps: 12 })]);
    assert.equal(server.sets.get("st1")!.reps, 12);
    assert.equal(server.sets.size, 2, "no duplicates");
  });

  await test("import is visible even if an older delta was in flight", async () => {
    seedBasic();
    const first = await cloud.fetchCloudSnapshot(false);
    advance(11_000);
    const { gate, release } = gated();
    deltaGate = gate;
    const older = cloud.refreshFromCloud(false);
    await flush();
    const importing = cloud.importBackupToCloud({ sessions: [{ ...first.sessions[0], id: "restored" }] });
    await flush();
    deltaGate = null;
    release();
    await Promise.all([older, importing]);
    assert.ok((await cloud.fetchCloudSnapshot(false)).sessions.some((s) => s.id === "restored"));
  });

  await test("getting back our own write is not reported as a change; a real remote change is", async () => {
    seedBasic();
    await cloud.fetchCloudSnapshot(false);
    // Client clock differs from the server's: the row we cache must carry the server's stamp
    await cloud.upsertCloudSets([localSet("st1", "s1", 1, { updated_at: "2026-01-01T00:00:00.000Z" })]);
    advance(11_000);
    assert.equal((await cloud.refreshFromCloud(true)).changed, false, "own write triggered a needless reload");

    // One set removed and one added elsewhere, both older than the newest row: counts and max are unchanged
    const older = iso(nowMs - 30_000);
    server.sets.set("st2", { ...server.sets.get("st2")!, deleted_at: older, updated_at: older });
    server.sets.set("st3", { ...setRow("st3", "s1", 3), updated_at: older });
    assert.equal((await cloud.refreshFromCloud(true)).changed, true, "remote change missed");
  });

  await test("completed flag is stored without a stray separator", async () => {
    seedBasic();
    await cloud.fetchCloudSnapshot(false);
    const stored = async (extra: Partial<SetItem>) => {
      await cloud.upsertCloudSets([localSet("st1", "s1", 1, extra)]);
      return server.sets.get("st1")!.feedback;
    };
    assert.equal(await stored({ is_completed: true, feedback: "completed" }), "completed");
    assert.equal(await stored({ is_completed: true, feedback: "太重|completed" }), "太重|completed");
    assert.equal(await stored({ is_completed: false, feedback: "completed" }), "not_done");
  });

  await test("deleting a session renumbers from fresh data and still succeeds if renumbering fails", async () => {
    const { deleteSessionAndReconcile } = await import("./crud");
    const add = (id: string, date: string, n: number) =>
      server.sessions.set(id, sessionRow(id, "completed", { date, monthly_index: n, display_title: `12/${n} (胸) - 三健客 - 第 ${n} 次` }));
    server.exercises.set("ex-bench", exerciseRow("ex-bench", "槓鈴臥推"));
    add("a", "2026-12-01", 1);
    add("b", "2026-12-02", 2);
    add("c", "2026-12-03", 3);
    await cloud.fetchCloudSnapshot(false);
    advance(11_000);
    // Another device edits the note of session b; this device has not refreshed yet
    serverPut("sessions", { ...server.sessions.get("b")!, notes: JSON.stringify({ note: "remote", location: "三健客", status: "completed" }) });
    await deleteSessionAndReconcile("a");
    assert.equal(server.sessions.get("b")!.monthly_index, 1);
    assert.equal(JSON.parse(server.sessions.get("b")!.notes).note, "remote", "remote note overwritten by renumbering");
    assert.match(server.sessions.get("c")!.display_title, /第 2 次/);

    const realFetch = globalThis.fetch;
    const realWarn = console.warn;
    console.warn = () => {};
    (globalThis as any).fetch = (url: string, init?: any) =>
      init?.body?.includes("upsert_sessions") ? Promise.reject(new TypeError("Failed to fetch")) : realFetch(url, init);
    try {
      await deleteSessionAndReconcile("b");
    } finally {
      globalThis.fetch = realFetch;
      console.warn = realWarn;
    }
    assert.ok(server.sessions.get("b")!.deleted_at);
  });

  await test("markdown import: skips known sessions, keeps id collisions apart, matches custom names", async () => {
    const { parseWorkoutMarkdown } = await import("../parser/markdown-parser");
    server.exercises.set("ex-bench", exerciseRow("ex-bench", "槓鈴臥推"));
    server.exercises.set("custom-1", exerciseRow("custom-1", "窄握槓鈴臥推"));
    // Renumbered since the export: same day, muscle and sets, different index
    server.sessions.set("s1", sessionRow("s1", "completed", { date: "2026-12-05", monthly_index: 4 }));
    server.sets.set("x1", setRow("x1", "s1", 1, { weight_kg: 60, reps: 8 }));
    // Existing swim session whose id equals the one derived for a weight session of the same day
    server.sessions.set("session-2026-12-06-2", sessionRow("session-2026-12-06-2", "completed", { date: "2026-12-06", target_muscle: "游泳", display_title: "12/6 (游泳) - 交大游泳池" }));
    server.sets.set("set-session-2026-12-06-2-1", setRow("set-session-2026-12-06-2-1", "session-2026-12-06-2", 1, { exercise_id: "ex-swim", weight_kg: 0, reps: 1 }));

    const parsed = parseWorkoutMarkdown(
      [
        "# 2026 年 12 月份",
        "<details>",
        "<summary><b>12/5 (胸) - 三健客 - 第 1 次</b></summary>",
        "- 槓鈴臥推：",
        "  - set 1: 60Kg x8",
        "</details>",
        "<details>",
        "<summary><b>12/6 (胸) - 三健客 - 第 2 次</b></summary>",
        "- 窄握槓鈴臥推：",
        "  - set 1: 40Kg x10",
        "</details>",
      ].join("\n")
    );
    const result = await cloud.importParsedMarkdownToCloud(parsed);
    assert.deepEqual(result, { importedSessions: 1, importedSets: 1, skippedSessions: 1 });
    assert.equal(server.sessions.get("session-2026-12-06-2")!.target_muscle, "游泳", "swim session overwritten");
    assert.equal(server.sets.get("set-session-2026-12-06-2-1")!.exercise_id, "ex-swim", "swim set overwritten");
    const imported = Array.from(server.sets.values()).find((s) => s.weight_kg === 40)!;
    assert.equal(imported.exercise_id, "custom-1", "custom exercise folded into 槓鈴臥推");
    assert.equal(server.sessions.get(imported.session_id)!.date, "2026-12-06");
    assert.equal((await cloud.importParsedMarkdownToCloud(parsed)).importedSessions, 0, "second import is a no-op");
  });

  await test("a write on a dead connection times out and is retried instead of blocking later writes", async () => {
    seedBasic();
    await cloud.fetchCloudSnapshot();
    const set = (await cloud.fetchCloudSnapshot()).sets.find((s) => s.id === "st1")!;
    const realSetTimeout = globalThis.setTimeout;
    (globalThis as any).setTimeout = (fn: () => void, ms = 0) => realSetTimeout(fn, ms / 200);
    try {
      hangRequests = 1;
      const first = cloud.upsertCloudSets([{ ...set, weight_kg: 70 }]);
      const second = cloud.upsertCloudSets([{ ...set, weight_kg: 75 }]);
      const outcome = await Promise.race([
        Promise.all([first, second]).then(() => "saved"),
        new Promise((r) => realSetTimeout(() => r("stuck"), 2000)),
      ]);
      assert.equal(outcome, "saved");
      assert.equal(server.sets.get("st1")!.weight_kg, 75, "newest edit wins");
    } finally {
      globalThis.setTimeout = realSetTimeout;
    }
  });

  await test("deleting a session waits for its set writes, so a late write cannot revive a set", async () => {
    seedBasic();
    await cloud.fetchCloudSnapshot();
    const set = (await cloud.fetchCloudSnapshot()).sets.find((s) => s.id === "st1")!;
    let release!: () => void;
    postGates = [new Promise<void>((r) => (release = r))];
    const write = cloud.upsertCloudSets([{ ...set, weight_kg: 70 }]);
    const removal = cloud.deleteCloudSession(set.session_id);
    await new Promise((r) => setTimeout(r, 10));
    release();
    await Promise.all([write, removal]);
    assert.ok(server.sets.get("st1")!.deleted_at, "orphan set left active");
  });

  await test("backup restore ignores rows without id instead of failing half-way", async () => {
    seedBasic();
    await cloud.fetchCloudSnapshot();
    const snap = await cloud.fetchCloudSnapshot();
    calls = [];
    await cloud.importBackupToCloud({
      sessions: [snap.sessions[0], { ...snap.sessions[0], id: undefined as any }],
      sets: [snap.sets[0], { ...snap.sets[0], id: undefined as any }],
    });
    for (const c of calls.filter((x) => x.method === "POST")) {
      assert.ok(c.body.rows.every((r: any) => r.id), `${c.body.action} sent a row without id`);
    }
  });

  await test("backup restore creates exercises missing from the file, so their sets are not rejected", async () => {
    seedBasic();
    const snap = await cloud.fetchCloudSnapshot();
    const orphan = { ...snap.sets[0], id: "orphan", exercise_id: "ex-gone" };
    calls = [];
    await cloud.importBackupToCloud({ sessions: snap.sessions, sets: [orphan] });
    const posts = calls.filter((c) => c.method === "POST");
    const made = posts.findIndex((c) => c.body.action === "upsert_exercises");
    assert.ok(made >= 0 && made < posts.findIndex((c) => c.body.action === "upsert_sets"));
    assert.deepEqual(posts[made].body.rows.map((r: any) => r.id), ["ex-gone"]);
    assert.ok(server.exercises.get("ex-gone")!.deleted_at, "stays out of the exercise library");

    // Already in the cloud (hidden or deleted): never overwritten
    server.exercises.set("ex-gone", { ...server.exercises.get("ex-gone")!, name: "原本的名字" });
    await cloud.importBackupToCloud({ sessions: snap.sessions, sets: [orphan] });
    assert.equal(server.exercises.get("ex-gone")!.name, "原本的名字");
  });

  await test("weekly backup rows are written back unchanged, exercises first and sets last", async () => {
    seedBasic();
    await cloud.fetchCloudSnapshot();
    const rows = (m: Map<string, Row>) => Array.from(m.values()).map((r) => ({ ...r }));
    const strip = (list: Row[]) => list.map(({ updated_at: _, ...r }) => r).sort((a: any, b: any) => (a.id < b.id ? -1 : 1));
    server.sets.set("dead", { ...setRow("dead", "s1", 9), deleted_at: iso() });
    server.bigThree.set("big-three-global", { id: "big-three-global", bench_press_kg: 60, squat_kg: 90, deadlift_kg: 90, total_kg: 240, updated_at: iso() });
    const tables = { workout_sessions: rows(server.sessions), exercises: rows(server.exercises), workout_sets: rows(server.sets), big_three_records: rows(server.bigThree) };
    resetServer();
    await cloud.importWeeklyBackupToCloud(tables);
    assert.deepEqual(strip(rows(server.sessions)), strip(tables.workout_sessions));
    assert.deepEqual(strip(rows(server.exercises)), strip(tables.exercises));
    assert.deepEqual(strip(rows(server.sets)), strip(tables.workout_sets));
    assert.deepEqual(strip(rows(server.bigThree)), strip(tables.big_three_records));
    const order = calls.filter((c) => c.method === "POST").map((c) => c.body.action);
    assert.deepEqual(order, ["upsert_exercises", "upsert_sessions", "upsert_sets", "upsert_big_three"]);
  });

  await test("markdown import does not duplicate a session whose date or muscle was edited in the app", async () => {
    const { parseWorkoutMarkdown } = await import("../parser/markdown-parser");
    seedBasic();
    await cloud.fetchCloudSnapshot();
    server.sessions.set("session-2026-12-05-1", sessionRow("session-2026-12-05-1", "completed", { date: "2026-12-04", target_muscle: "肩" }));
    server.sets.set("set-session-2026-12-05-1-1", setRow("set-session-2026-12-05-1-1", "session-2026-12-05-1", 1));
    const parsed = parseWorkoutMarkdown(
      ["# 2026 年 12 月份", "<summary><b>12/5 (胸) - 三健客 - 第 1 次</b></summary>", "- 槓鈴臥推：", "  - set 1: 60Kg x8"].join("\n")
    );
    const result = await cloud.importParsedMarkdownToCloud(parsed);
    assert.deepEqual(result, { importedSessions: 0, importedSets: 0, skippedSessions: 1 });
  });

  // Real timers run 200x faster while fn runs; Date.now stays on the fake clock.
  const withFastTimers = async (fn: () => Promise<void>) => {
    const real = globalThis.setTimeout;
    (globalThis as any).setTimeout = (cb: () => void, ms = 0) => real(cb, ms / 200);
    try {
      await fn();
    } finally {
      globalThis.setTimeout = real;
    }
  };

  await test("slow delta: cached data is shown after the wait, the late answer updates the page", async () => {
    seedBasic();
    await cloud.fetchCloudSnapshot();
    advance(5 * 60_000);
    let release!: () => void;
    serverPut("sets", setRow("st-remote", "s1", 3));
    deltaGate = new Promise((r) => (release = r));
    dispatchedEvents.length = 0;
    calls = [];
    await withFastTimers(async () => {
      const snap = await cloud.fetchCloudSnapshot();
      assert.equal(snap.sets.length, 2, "cached data");
      advance(6000);
      await cloud.fetchCloudSnapshot();
      assert.equal(calls.length, 1, "no polling: later reads share the request in flight");
      release();
      await flush();
    });
    assert.equal((await cloud.fetchCloudSnapshot()).sets.length, 3);
    assert.ok(dispatchedEvents.includes("workout:data_changed"), "page told to re-render");
  });

  await test("slow daily full resync: cached data first, then one notification", async () => {
    seedBasic();
    await cloud.fetchCloudSnapshot();
    advance(25 * 60 * 60_000);
    let release!: () => void;
    serverPut("sets", setRow("st-remote", "s1", 3));
    fullGate = new Promise((r) => (release = r));
    dispatchedEvents.length = 0;
    await withFastTimers(async () => {
      assert.equal((await cloud.fetchCloudSnapshot()).sets.length, 2);
      release();
      await flush();
    });
    assert.equal((await cloud.fetchCloudSnapshot()).sets.length, 3);
    assert.equal(dispatchedEvents.filter((e) => e === "workout:data_changed").length, 1);
  });

  await test("without a cache a slow first load is waited for, not cut off after a few seconds", async () => {
    seedBasic();
    let release!: () => void;
    fullGate = new Promise((r) => (release = r));
    await withFastTimers(async () => {
      let settled = false;
      const load = cloud.fetchCloudSnapshot().finally(() => (settled = true));
      await new Promise((r) => setTimeout(r, 30_000));
      assert.equal(settled, false);
      release();
      assert.equal((await load).sets.length, 2);
    });
  });

  await test("a dead read is given up, so a later refresh can start; server errors are still reported", async () => {
    seedBasic();
    await cloud.fetchCloudSnapshot();
    advance(5 * 60_000);
    await withFastTimers(async () => {
      hangRequests = 1;
      await assert.rejects(() => cloud.refreshFromCloud(true), /網路/);
      serverPut("sets", setRow("st-remote", "s1", 3));
      assert.equal((await cloud.refreshFromCloud(true)).snapshot.sets.length, 3);
    });
    advance(5 * 60_000);
    const realFetch = globalThis.fetch;
    (globalThis as any).fetch = async () => jsonResponse({ error: "db down" }, 500);
    await assert.rejects(() => cloud.fetchCloudSnapshot(), /db down/);
    // HTTP 200 whose body never fully arrived (or a Wi-Fi login page) must not be taken for data
    (globalThis as any).fetch = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("cut"); } });
    assert.equal((await cloud.fetchCloudSnapshot()).sets.length, 3);
    globalThis.fetch = realFetch;
  });

  await test("a slow write is never reported as saved or failed before the server answers", async () => {
    seedBasic();
    const set = (await cloud.fetchCloudSnapshot()).sets.find((s) => s.id === "st1")!;
    await withFastTimers(async () => {
      let release!: () => void;
      hangRequests = 1; // first attempt dies, second is merely very slow
      postGates = [new Promise((r) => (release = r))];
      let state = "pending";
      const write = cloud.upsertCloudSets([{ ...set, weight_kg: 70 }]).then(() => (state = "saved"), () => (state = "failed"));
      await new Promise((r) => setTimeout(r, 120_000));
      assert.equal(state, "pending");
      assert.equal((await cloud.fetchCloudSnapshot()).sets.find((s) => s.id === "st1")!.weight_kg, 60);
      release();
      await write;
      assert.equal(state, "saved");
      assert.equal(server.sets.get("st1")!.weight_kg, 70);
    });
  });

  await test("deleting a manual weight brings back the imported one without a full sync", async () => {
    seedBasic();
    const bw = (id: string, kg: number, source: "okok" | "manual") => ({
      id, date: "2026-12-01", weight_kg: kg, source, created_at: iso(), updated_at: iso(serverNow()), sync_status: "synced" as const,
    });
    const serverNow = () => (advance(1), nowMs);
    await cloud.fetchCloudSnapshot();
    await cloud.upsertCloudBodyWeight(bw("okok-1", 64, "okok"));
    const shown = async () => (await cloud.fetchCloudSnapshot()).bodyWeights.map((b) => b.weight_kg);
    await cloud.upsertCloudBodyWeight(bw("bw-2026-12-01", 63, "manual"));
    assert.deepEqual(await shown(), [63]);
    calls = [];
    await cloud.deleteCloudBodyWeight("bw-2026-12-01");
    assert.deepEqual(await shown(), [64]);
    assert.equal(gets().length, 0, "no download needed");

    // same after a full load, and when the delete comes from another device through a delta
    await cloud.upsertCloudBodyWeight(bw("bw-2026-12-01", 62, "manual"));
    await cloud.fetchCloudSnapshot(true);
    assert.deepEqual(await shown(), [62]);
    const row = server.exercises.get("bodyweight-bw-2026-12-01") || Array.from(server.exercises.values()).find((r) => r.id.endsWith("bw-2026-12-01"))!;
    serverPut("exercises", { ...row, deleted_at: iso() });
    await cloud.refreshFromCloud(false);
    assert.deepEqual(await shown(), [64]);

    // cache written by the previous app version: one background full read fills the gap
    await cloud.upsertCloudBodyWeight(bw("bw-2026-12-01", 61, "manual"));
    const disk = JSON.parse(storage.getItem(READ_CACHE_KEY)!);
    delete disk.snapshot.hiddenBodyWeights;
    cloud.clearCloudMemoryCache();
    storage.setItem(READ_CACHE_KEY, JSON.stringify(disk));
    storage.setItem(LAST_FULL_SYNC_KEY, String(nowMs));
    assert.deepEqual(await shown(), [61]);
    await flush();
    calls = [];
    await cloud.deleteCloudBodyWeight("bw-2026-12-01");
    await flush();
    assert.deepEqual(await shown(), [64]);
    assert.equal(gets("full").length, 1);
  });

  await test("unticking a set in a finished session survives a reload; legacy rows still count as done", async () => {
    server.exercises.set("ex-bench", exerciseRow("ex-bench", "槓鈴臥推"));
    server.sessions.set("s1", sessionRow("s1", "completed"));
    server.sets.set("a", setRow("a", "s1", 1, { feedback: "剛好|completed" }));
    server.sets.set("legacy", setRow("legacy", "s1", 2, { feedback: null }));
    server.sessions.set("s2", sessionRow("s2", "in_progress"));
    server.sets.set("p", setRow("p", "s2", 1));
    const state = async (force = false) => {
      const { sets } = await cloud.fetchCloudSnapshot(force);
      return Object.fromEntries(sets.map((s) => [s.id, s.is_completed]));
    };
    const get = async (id: string) => (await cloud.fetchCloudSnapshot()).sets.find((s) => s.id === id)!;
    assert.deepEqual(await state(), { a: true, legacy: undefined, p: false });

    await cloud.upsertCloudSets([{ ...(await get("a")), is_completed: false, feedback: "剛好" }]);
    assert.deepEqual(await state(true), { a: false, legacy: undefined, p: false }, "after reload");
    const { feedback: unticked } = server.sets.get("a")!;
    assert.ok(!unticked.includes("completed"), "older app versions must not read it as done");
    // an unrelated change to the session must not flip it back
    serverPut("sessions", { ...server.sessions.get("s1")! });
    await cloud.refreshFromCloud(false);
    assert.equal((await state()).a, false);

    // editing keeps it unticked, ticking again leaves no trace of the marker
    await cloud.upsertCloudSets([{ ...(await get("a")), weight_kg: 65 }]);
    assert.equal((await state(true)).a, false);
    await cloud.upsertCloudSets([{ ...(await get("a")), is_completed: true }]);
    assert.equal(server.sets.get("a")!.feedback, "剛好|completed");
    assert.equal((await state(true)).a, true);

    // planned sets of a running session are stored as before, so finishing it keeps its old meaning
    await cloud.upsertCloudSets([{ ...(await get("p")), weight_kg: 50 }]);
    assert.equal(server.sets.get("p")!.feedback, null);
    const s2 = (await cloud.fetchCloudSnapshot()).sessions.find((s) => s.id === "s2")!;
    await cloud.upsertCloudSession({ ...s2, status: "completed" });
    assert.equal((await state(true)).p, undefined);
  });

  await test("last menu comes from the latest finished session, not the one in progress", async () => {
    const { getPreviousSessionTemplate } = await import("./crud");
    seedBasic();
    server.sessions.set("s9", sessionRow("s9", "in_progress", { date: "2026-12-02" }));
    server.sets.set("n1", setRow("n1", "s9", 1, { feedback: "completed" }));
    const template = (await getPreviousSessionTemplate("胸", "三健客"))!;
    assert.equal(template.session.id, "s1");
    assert.equal(template.sets.length, 2);
    server.sessions.delete("s1");
    await cloud.fetchCloudSnapshot(true);
    assert.equal(await getPreviousSessionTemplate("胸"), null);
  });

  await test("connection errors are not TypeErrors, so the workout page queue does not multiply retries", async () => {
    seedBasic();
    const set = (await cloud.fetchCloudSnapshot()).sets[0];
    networkDown = true;
    calls = [];
    await assert.rejects(
      () => cloud.upsertCloudSets([set]),
      (err: unknown) => err instanceof Error && !(err instanceof TypeError) && /網路/.test(err.message)
    );
    assert.equal(calls.length, 2);
  });

  await test("set timing marks and session end time survive a reload; unticking clears them", async () => {
    seedBasic();
    const snap = await cloud.fetchCloudSnapshot();
    const sess = { ...snap.sessions[0], status: "in_progress" as const };
    await cloud.upsertCloudSession(sess);
    const done = { ...snap.sets[0], is_completed: true, feedback: "completed|at:1766483000|rest:180" };
    await cloud.upsertCloudSets([done]);
    await cloud.upsertCloudSession({ ...sess, status: "completed", ended_at: "2026-12-23T12:20:00.000Z" });

    const reloaded = await cloud.fetchCloudSnapshot(true);
    const row = reloaded.sets.find((s) => s.id === done.id)!;
    assert.equal(row.is_completed, true);
    assert.match(row.feedback!, /at:1766483000/);
    assert.match(row.feedback!, /rest:180/);
    const again = reloaded.sessions.find((s) => s.id === sess.id)!;
    assert.equal(again.ended_at, "2026-12-23T12:20:00.000Z");
    assert.equal(again.location, sess.location);

    await cloud.upsertCloudSets([{ ...row, is_completed: false }]);
    const cleared = (await cloud.fetchCloudSnapshot(true)).sets.find((s) => s.id === done.id)!;
    assert.equal(cleared.is_completed, false);
    assert.doesNotMatch(cleared.feedback || "", /at:|rest:/);
  });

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
