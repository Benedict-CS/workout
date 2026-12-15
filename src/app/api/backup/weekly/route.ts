import { handleSchedule } from "@vercel/schedules";
import { getSupabaseAdmin } from "@/lib/server/supabaseAdmin";
import { runFullBackup } from "@/lib/server/backup";

// 每週自動備份：僅 Vercel Schedules 可呼叫（schedule/v1beta 私有觸發，無公開網址）
export const POST = handleSchedule(async (metadata) => {
  const result = await runFullBackup(getSupabaseAdmin(), metadata.scheduledAt);
  console.log(`[weekly-backup] ${metadata.executionId}`, JSON.stringify(result));
});
