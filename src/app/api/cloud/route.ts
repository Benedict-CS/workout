import { NextResponse } from "next/server";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getAuthenticatedUser } from "@/lib/server/auth";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { BadRequestError, readId, readIds, readJsonBody, readRows } from "@/lib/server/cloudRequest";

const PAGE_SIZE = 1000;

const REQUIRED_EXERCISES = [
  {
    id: "ex-seated-row-wide",
    name: "坐姿划船機 (寬握)",
    muscle_group: "背",
    weight_type: "machine_single",
    default_notes: null,
    is_favorite: true,
    created_at: "2026-06-01T00:00:00.000Z",
    updated_at: "2026-11-29T00:00:00.000Z",
    deleted_at: null,
  },
  {
    id: "ex-seated-row-close",
    name: "坐姿划船機 (窄握)",
    muscle_group: "背",
    weight_type: "machine_single",
    default_notes: null,
    is_favorite: true,
    created_at: "2026-06-01T00:00:00.000Z",
    updated_at: "2026-11-29T00:00:00.000Z",
    deleted_at: null,
  },
  {
    id: "ex-swim",
    name: "游泳",
    muscle_group: "游泳",
    weight_type: "bodyweight",
    default_notes: null,
    is_favorite: true,
    created_at: "2026-06-01T00:00:00.000Z",
    updated_at: "2026-06-01T00:00:00.000Z",
    deleted_at: null,
  },
  {
    id: "ex-cardio",
    name: "有氧運動",
    muscle_group: "有氧",
    weight_type: "bodyweight",
    default_notes: null,
    is_favorite: true,
    created_at: "2026-06-01T00:00:00.000Z",
    updated_at: "2026-06-01T00:00:00.000Z",
    deleted_at: null,
  },
];

/**
 * 一律以伺服器時間覆寫 updated_at：各裝置的時鐘可能有落差，
 * 若沿用客戶端時間，其他裝置的增量同步（依 updated_at 浮水印）會漏抓資料。
 */
function stampServerTime<T extends Record<string, any>>(rows: T[], nowIso: string): T[] {
  return rows.map((r) => ({ ...r, updated_at: nowIso }));
}

async function fetchAllPages(
  supabase: SupabaseClient,
  table: string,
  columns: string,
  onlyActive = true
): Promise<any[]> {
  const rows: any[] = [];
  let offset = 0;
  while (true) {
    let query = (supabase as any)
      .from(table)
      .select(columns)
      .order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (onlyActive && table !== "big_three_records") {
      query = query.is("deleted_at", null);
    }
    const { data, error } = await query;
    if (error) throw new Error(`Cloud query ${table} failed: ${error.message}`);
    const page = (data || []) as any[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return rows;
}

async function fetchDeltaPages(
  supabase: SupabaseClient,
  table: string,
  columns: string,
  sinceIso: string
): Promise<any[]> {
  const rows: any[] = [];
  let offset = 0;
  while (true) {
    const { data, error } = await (supabase as any)
      .from(table)
      .select(columns)
      .gt("updated_at", sinceIso)
      .order("updated_at", { ascending: true })
      .order("id", { ascending: true })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) throw new Error(`Delta query ${table} failed: ${error.message}`);
    const page = (data || []) as any[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }
  return rows;
}

async function ensureExercisesExist(
  supabase: SupabaseClient,
  exerciseIds: string[]
): Promise<void> {
  const uniqueIds = Array.from(new Set(exerciseIds.filter(Boolean)));
  if (uniqueIds.length === 0) return;

  const { data: existingRows } = await supabase
    .from("exercises")
    .select("id")
    .in("id", uniqueIds);
  const existingSet = new Set((existingRows || []).map((r: any) => r.id));
  const missing = uniqueIds
    .filter((id) => !existingSet.has(id))
    .map((id) => REQUIRED_EXERCISES.find((r) => r.id === id))
    .filter((item): item is (typeof REQUIRED_EXERCISES)[number] => Boolean(item));

  if (missing.length > 0) {
    // 只補真的不存在的動作，不覆寫使用者已調整過的設定（例如常用標記）
    await supabase
      .from("exercises")
      .upsert(missing, { onConflict: "id", ignoreDuplicates: true });
  }
}

export async function GET(req: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      { error: "未登入或登入已過期" },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const supabase = getSupabaseAdmin();
    const { searchParams } = new URL(req.url);
    const mode = searchParams.get("mode") || "full";

    if (mode === "ping") {
      const { error } = await supabase.from("workout_sessions").select("id").limit(1);
      if (error) throw new Error(error.message);
      return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
    }

    if (mode === "all_ids") {
      const [sessionsAll, exercisesAll, setsAll] = await Promise.all([
        fetchAllPages(supabase, "workout_sessions", "id,updated_at,deleted_at", false),
        fetchAllPages(supabase, "exercises", "id,muscle_group,default_notes,updated_at,deleted_at", false),
        fetchAllPages(supabase, "workout_sets", "id,session_id,updated_at,deleted_at", false),
      ]);
      return NextResponse.json(
        { sessionsAll, exercisesAll, setsAll },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    if (mode === "delta") {
      const sSince = searchParams.get("s") || new Date(0).toISOString();
      const eSince = searchParams.get("e") || new Date(0).toISOString();
      const stSince = searchParams.get("st") || new Date(0).toISOString();
      const bSince = searchParams.get("b") || new Date(0).toISOString();

      const [deltaSessions, deltaExercises, deltaSets, deltaB3] = await Promise.all([
        fetchDeltaPages(
          supabase,
          "workout_sessions",
          "id,date,month_key,display_title,target_muscle,monthly_index,notes,created_at,updated_at,deleted_at",
          sSince
        ),
        fetchDeltaPages(
          supabase,
          "exercises",
          "id,name,muscle_group,weight_type,default_notes,is_favorite,created_at,updated_at,deleted_at",
          eSince
        ),
        fetchDeltaPages(
          supabase,
          "workout_sets",
          "id,session_id,exercise_id,set_order,set_type,weight_kg,reps,raw_text,rest_pause_detail,forced_reps,is_failure,feedback,notes,created_at,updated_at,deleted_at",
          stSince
        ),
        fetchDeltaPages(
          supabase,
          "big_three_records",
          "id,bench_press_kg,squat_kg,deadlift_kg,total_kg,body_weight_kg,bench_ratio,squat_ratio,deadlift_ratio,updated_at",
          bSince
        ),
      ]);

      return NextResponse.json(
        { deltaSessions, deltaExercises, deltaSets, deltaB3 },
        { headers: { "Cache-Control": "no-store" } }
      );
    }

    const [
      rawSessions,
      rawExercises,
      rawSets,
      rawBigThree,
      { count: bwMetaCount, error: bwMetaError },
      { count: inbodyMetaCount, error: inbodyMetaError },
    ] = await Promise.all([
      fetchAllPages(
        supabase,
        "workout_sessions",
        "id,date,month_key,display_title,target_muscle,monthly_index,notes,created_at,updated_at,deleted_at",
        true
      ),
      fetchAllPages(
        supabase,
        "exercises",
        "id,name,muscle_group,weight_type,default_notes,is_favorite,created_at,updated_at,deleted_at",
        true
      ),
      fetchAllPages(
        supabase,
        "workout_sets",
        "id,session_id,exercise_id,set_order,set_type,weight_kg,reps,raw_text,rest_pause_detail,forced_reps,is_failure,feedback,notes,created_at,updated_at,deleted_at",
        true
      ),
      fetchAllPages(
        supabase,
        "big_three_records",
        "id,bench_press_kg,squat_kg,deadlift_kg,total_kg,body_weight_kg,bench_ratio,squat_ratio,deadlift_ratio,updated_at",
        false
      ),
      supabase
        .from("exercises")
        .select("id", { count: "exact", head: true })
        .or("id.like.__bw__:%,muscle_group.eq.__meta_bw__"),
      supabase
        .from("exercises")
        .select("id", { count: "exact", head: true })
        .or("id.like.__inbody__:%,muscle_group.eq.__meta_inbody__"),
    ]);

    const existingExIds = new Set(rawExercises.map((e) => e.id));
    const missingRequired = REQUIRED_EXERCISES.filter((req) => !existingExIds.has(req.id));
    if (missingRequired.length > 0) {
      await supabase.from("exercises").upsert(missingRequired, { onConflict: "id" });
      rawExercises.push(...missingRequired);
    }

    return NextResponse.json(
      {
        rawSessions,
        rawExercises,
        rawSets,
        rawBigThree,
        // 計數查詢失敗時當作「已有資料」，否則前端會誤以為雲端全空而重新灌入初始種子
        hasBwMeta: Boolean(bwMetaError) || (bwMetaCount ?? 0) > 0,
        hasInbodyMeta: Boolean(inbodyMetaError) || (inbodyMetaCount ?? 0) > 0,
      },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err: any) {
    return NextResponse.json(
      { error: err?.message || "讀取雲端資料失敗" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export async function POST(req: Request) {
  const user = await getAuthenticatedUser();
  if (!user) {
    return NextResponse.json(
      { error: "未登入或登入已過期" },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }

  try {
    const body = await readJsonBody(req);
    const action = body.action as string;
    const supabase = getSupabaseAdmin();
    const now = new Date().toISOString();

    switch (action) {
      case "upsert_sessions": {
        const rows = stampServerTime(readRows(body), now);
        for (let i = 0; i < rows.length; i += 150) {
          const { error } = await supabase
            .from("workout_sessions")
            .upsert(rows.slice(i, i + 150), { onConflict: "id" });
          if (error) throw new Error(error.message);
        }
        return NextResponse.json({ ok: true, updated_at: now }, { headers: { "Cache-Control": "no-store" } });
      }

      case "delete_session": {
        const sessionId = readId(body.sessionId);
        const { error: setsErr } = await supabase
          .from("workout_sets")
          .update({ deleted_at: now, updated_at: now })
          .eq("session_id", sessionId);
        if (setsErr) throw new Error(setsErr.message);
        const { error: sessErr } = await supabase
          .from("workout_sessions")
          .update({ deleted_at: now, updated_at: now })
          .eq("id", sessionId);
        if (sessErr) throw new Error(sessErr.message);
        return NextResponse.json({ ok: true, updated_at: now }, { headers: { "Cache-Control": "no-store" } });
      }

      case "upsert_exercises": {
        const rows = stampServerTime(readRows(body), now);
        for (let i = 0; i < rows.length; i += 150) {
          const { error } = await supabase
            .from("exercises")
            .upsert(rows.slice(i, i + 150), { onConflict: "id" });
          if (error) throw new Error(error.message);
        }
        return NextResponse.json({ ok: true, updated_at: now }, { headers: { "Cache-Control": "no-store" } });
      }

      case "delete_exercise": {
        const id = readId(body.id);
        const { error } = await supabase
          .from("exercises")
          .update({ deleted_at: now, updated_at: now })
          .eq("id", id);
        if (error) throw new Error(error.message);
        return NextResponse.json({ ok: true, updated_at: now }, { headers: { "Cache-Control": "no-store" } });
      }

      case "upsert_sets": {
        const rows = stampServerTime(readRows(body), now);
        let ensuredExercises = false;
        for (let i = 0; i < rows.length; i += 150) {
          const chunk = rows.slice(i, i + 150);
          const { error } = await supabase
            .from("workout_sets")
            .upsert(chunk, { onConflict: "id" });
          if (error) {
            const isFkError =
              error.code === "23503" ||
              (typeof error.message === "string" && error.message.includes("23503"));
            if (isFkError && !ensuredExercises) {
              ensuredExercises = true;
              await ensureExercisesExist(
                supabase,
                rows.map((r) => r.exercise_id)
              );
              const { error: retryError } = await supabase
                .from("workout_sets")
                .upsert(chunk, { onConflict: "id" });
              if (retryError) throw new Error(retryError.message);
            } else {
              throw new Error(error.message);
            }
          }
        }
        return NextResponse.json({ ok: true, updated_at: now }, { headers: { "Cache-Control": "no-store" } });
      }

      case "delete_sets": {
        const ids = readIds(body);
        for (let i = 0; i < ids.length; i += 150) {
          const { error } = await supabase
            .from("workout_sets")
            .update({ deleted_at: now, updated_at: now })
            .in("id", ids.slice(i, i + 150));
          if (error) throw new Error(error.message);
        }
        return NextResponse.json({ ok: true, updated_at: now }, { headers: { "Cache-Control": "no-store" } });
      }

      case "upsert_big_three": {
        readId(body.row?.id);
        const row = { ...body.row, updated_at: now };
        const { error } = await supabase
          .from("big_three_records")
          .upsert(row, { onConflict: "id" });
        if (error) throw new Error(error.message);
        return NextResponse.json({ ok: true, updated_at: now }, { headers: { "Cache-Control": "no-store" } });
      }

      default:
        return NextResponse.json(
          { error: `Unknown action: ${action}` },
          { status: 400, headers: { "Cache-Control": "no-store" } }
        );
    }
  } catch (err: any) {
    if (err instanceof BadRequestError) {
      return NextResponse.json(
        { error: err.message },
        { status: 400, headers: { "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { error: err?.message || "寫入雲端資料失敗" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}
