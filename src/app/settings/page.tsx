"use client";

import { useState, useRef } from "react";
import Link from "next/link";
import {
  Download,
  Upload,
  Database,
  FileText,
  Dumbbell,
  ChevronRight,
  User,
  LogOut,
  ShieldCheck,
} from "lucide-react";
import { useAuth } from "@/contexts/AuthContext";
import {
  fetchCloudSnapshot,
  importBackupToCloud,
  importParsedMarkdownToCloud,
  importWeeklyBackupToCloud,
} from "@/lib/db/cloud";
import { exportAllSessionsToMarkdown } from "@/lib/markdown-generator";
import { parseWorkoutMarkdown } from "@/lib/parser/markdown-parser";
import { detectBackupFormat, readWeeklyTables } from "@/lib/backup-format";
import { getLocalDateString } from "@/lib/workout-utils";

interface Notice {
  ok: boolean;
  text: string;
}

function downloadFile(content: string, type: string, filename: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  // 立即 revoke 會讓 Safari / Firefox 的下載被取消
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function SettingsPage() {
  const { user, logout } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [busy, setBusy] = useState<"markdown" | "json" | "import" | null>(null);

  // 一次只跑一項匯出／匯入，避免連點造成重複下載或重複寫入
  async function runTask(kind: "markdown" | "json" | "import", work: () => Promise<Notice | null>) {
    if (busy) return;
    setBusy(kind);
    setNotice(null);
    try {
      setNotice(await work());
    } catch (err: any) {
      const label = kind === "import" ? "匯入失敗" : "匯出失敗，請檢查網路連線";
      setNotice({ ok: false, text: `${label}：${err?.message || err}` });
    } finally {
      setBusy(null);
    }
  }

  // 匯出 Markdown 檔案 (.md)
  function handleExportMarkdown() {
    return runTask("markdown", async () => {
      const snap = await fetchCloudSnapshot(true);
      const md = exportAllSessionsToMarkdown(snap.sessions, snap.sets, snap.exercises, snap.bigThree);
      downloadFile(md, "text/markdown;charset=utf-8;", `workout_journal_${getLocalDateString()}.md`);
      return { ok: true, text: `已匯出 ${snap.sessions.length} 場訓練的 Markdown 日誌` };
    });
  }

  // 匯出 JSON 備份
  function handleExportBackup() {
    return runTask("json", async () => {
      const snap = await fetchCloudSnapshot(true);
      const data = {
        exportDate: new Date().toISOString(),
        bigThree: snap.bigThree ? [snap.bigThree] : [],
        sessions: snap.sessions,
        exercises: snap.exercises,
        sets: snap.sets,
        bodyWeights: snap.bodyWeights,
        inbodyRecords: snap.inbodyRecords,
      };
      downloadFile(
        JSON.stringify(data, null, 2),
        "application/json",
        `workout-backup-${getLocalDateString()}.json`
      );
      return { ok: true, text: `已匯出 JSON 備份：${snap.sessions.length} 場訓練、${snap.sets.length} 組` };
    });
  }

  // 匯入備份檔案 (.json 或 .md)
  async function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    // 清空選取，讓同一個檔案可以再選一次
    const text = await file.text().catch(() => null);
    if (fileInputRef.current) fileInputRef.current.value = "";

    await runTask("import", async () => {
      if (text === null) throw new Error("無法讀取檔案");
      const isJson = file.name.toLowerCase().endsWith(".json") || text.trim().startsWith("{");
      return isJson ? importJsonBackup(text) : importMarkdown(text);
    });
  }

  async function importJsonBackup(text: string): Promise<Notice | null> {
    let parsed: any;
    try {
      parsed = JSON.parse(text);
    } catch {
      throw new Error("這不是有效的 JSON 檔案");
    }
    const format = detectBackupFormat(parsed);
    if (format === "weekly") {
      const tables = readWeeklyTables(parsed);
      const active = (rows: any[]) => rows.filter((r) => !r.deleted_at).length;
      const text = `訓練：${active(tables.workout_sessions)} 場、組數：${active(tables.workout_sets)} 組`;
      const yes = confirm(
        `偵測到每週自動備份（${String(parsed.exportedAt || "").slice(0, 10)}）：\n${text}\n\n確定要還原到雲端嗎？\n同一筆紀錄會回到備份當時的內容，備份之後的修改與刪除會被取代。`
      );
      if (!yes) return null;
      await importWeeklyBackupToCloud(tables);
      return { ok: true, text: `已還原至雲端。${text}` };
    }
    if (format !== "app") {
      throw new Error("無效的 JSON 備份格式（缺少 sessions 或 sets）");
    }

    const summary = [
      `訓練：${parsed.sessions.length} 場`,
      `組數：${parsed.sets.length} 組`,
      parsed.bodyWeights?.length ? `體重：${parsed.bodyWeights.length} 筆` : "",
      parsed.inbodyRecords?.length ? `InBody：${parsed.inbodyRecords.length} 筆` : "",
    ].filter(Boolean);

    const ok = confirm(
      `偵測到 JSON 備份：\n${summary.join("\n")}\n\n確定要還原到雲端嗎？\n同一筆紀錄會以備份檔的內容覆蓋，備份之後的修改與刪除會被取代。`
    );
    if (!ok) return null;

    await importBackupToCloud({
      sessions: parsed.sessions,
      exercises: parsed.exercises,
      sets: parsed.sets,
      bigThree: parsed.bigThree,
      bodyWeights: parsed.bodyWeights,
      inbodyRecords: parsed.inbodyRecords,
    });
    return { ok: true, text: `已還原至雲端。${summary.join("、")}` };
  }

  async function importMarkdown(text: string): Promise<Notice | null> {
    const parsed = parseWorkoutMarkdown(text);
    if (parsed.sessions.length === 0) {
      throw new Error("未在此 Markdown 中解析出任何訓練紀錄");
    }
    const ok = confirm(
      `偵測到 Markdown 日誌：\n訓練：${parsed.sessions.length} 場\n組數：${parsed.sets.length} 組\n\n確定要匯入雲端嗎？\n雲端已有的訓練會自動略過。`
    );
    if (!ok) return null;

    const result = await importParsedMarkdownToCloud(parsed);
    const skipped = result.skippedSessions > 0 ? `，略過 ${result.skippedSessions} 場已存在的訓練` : "";
    return { ok: true, text: `已匯入 ${result.importedSessions} 場訓練、${result.importedSets} 組${skipped}` };
  }

  async function handleLogout() {
    if (!window.confirm("確定要登出此裝置嗎？登出後需輸入密碼才能再次存取。")) return;
    if (!(await logout())) alert("登出失敗，請確認網路連線後再試一次。");
  }

  return (
    <div className="space-y-5 pb-16 max-w-2xl lg:max-w-4xl mx-auto">
      <div>
        <h1 className="text-xl font-black text-white">設定</h1>
        <p className="text-xs text-gray-400">動作庫、資料備份與還原</p>
      </div>

      {/* 帳號安全與登出 */}
      <section className="bg-[#12141c] border border-[#262b3d] rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between border-b border-[#262b3d]/60 pb-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-bold text-gray-100">帳號</h2>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 bg-[#181b26] border border-[#262b3d]/80 rounded-xl p-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center justify-center w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 shrink-0">
              <User className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-bold text-gray-200 truncate">{user}</div>
              <div className="text-xs text-gray-400">已登入此裝置</div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="flex items-center gap-1.5 px-3.5 min-h-11 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-400 text-xs font-bold transition-all active:scale-95 cursor-pointer shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>登出</span>
          </button>
        </div>
      </section>

      {/* 動作庫管理 */}
      <section className="bg-[#12141c] border border-cyan-500/40 rounded-2xl p-4 space-y-3 shadow-lg">
        <div className="flex items-center justify-between border-b border-[#262b3d]/60 pb-2">
          <div className="flex items-center gap-2">
            <Dumbbell className="w-5 h-5 text-cyan-400" />
            <h2 className="text-sm font-bold text-gray-100">動作庫管理</h2>
          </div>
        </div>
        <p className="text-xs text-gray-400 leading-relaxed">
          新增自訂動作、設定常用收藏與重量類型，查看各動作最佳紀錄。
        </p>
        <Link
          href="/exercises"
          className="w-full bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/40 text-cyan-300 font-bold min-h-11 px-3 rounded-xl text-sm flex items-center justify-center gap-1.5 transition-all active:scale-95 cursor-pointer"
        >
          <span>進入動作庫</span>
          <ChevronRight className="w-4 h-4" />
        </Link>
      </section>

      {/* Markdown 與備份匯入還原 */}
      <section aria-busy={busy !== null} className="bg-[#12141c] border border-[#262b3d] rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between border-b border-[#262b3d]/60 pb-2">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-bold text-gray-100">備份與還原</h2>
          </div>
          <span className="text-xs text-gray-400">.json / .md</span>
        </div>

        {/* 匯出／匯入結果 */}
        {notice && (
          <div
            role={notice.ok ? "status" : "alert"}
            className={`p-3 rounded-xl text-sm leading-relaxed bg-[#181b26] border ${
              notice.ok ? "border-emerald-500/30 text-emerald-300" : "border-red-500/40 text-red-300"
            }`}
          >
            {notice.text}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            type="button"
            disabled={busy !== null}
            onClick={handleExportMarkdown}
            className="disabled:opacity-60 bg-emerald-500 hover:bg-emerald-400 text-black text-sm font-black min-h-11 px-3 rounded-xl flex items-center justify-center gap-1.5 transition-all shadow active:scale-95 cursor-pointer"
          >
            <Download className="w-4 h-4 stroke-[3]" />
            <span>{busy === "markdown" ? "匯出中..." : "匯出 Markdown 日誌"}</span>
          </button>

          <button
            type="button"
            disabled={busy !== null}
            onClick={handleExportBackup}
            className="disabled:opacity-60 bg-[#181b26] hover:bg-[#202533] border border-[#262b3d] text-gray-200 text-sm font-bold min-h-11 px-3 rounded-xl flex items-center justify-center gap-1.5 transition-all active:scale-95 cursor-pointer"
          >
            <Database className="w-4 h-4 text-emerald-400" />
            <span>{busy === "json" ? "匯出中..." : "匯出 JSON 備份"}</span>
          </button>
        </div>

        {/* 隱藏的檔案選擇器 */}
        <input
          ref={fileInputRef}
          type="file"
          aria-label="選擇備份檔案"
          accept=".json,.md,text/markdown,application/json"
          onChange={handleFileSelected}
          className="hidden"
        />

        <div className="pt-1">
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => fileInputRef.current?.click()}
            className="disabled:opacity-60 w-full bg-[#181b26] hover:bg-[#202533] border border-cyan-500/40 text-cyan-300 text-sm font-bold min-h-11 px-3 rounded-xl flex items-center justify-center gap-1.5 transition-all"
          >
            <Upload className="w-4 h-4 text-cyan-400" />
            <span>{busy === "import" ? "匯入中，請勿關閉..." : "從檔案還原"}</span>
          </button>
        </div>
      </section>
    </div>
  );
}
