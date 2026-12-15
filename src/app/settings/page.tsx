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
import { fetchCloudSnapshot, importBackupToCloud, importParsedMarkdownToCloud } from "@/lib/db/cloud";
import { exportAllSessionsToMarkdown } from "@/lib/markdown-generator";
import { parseWorkoutMarkdown } from "@/lib/parser/markdown-parser";
import { getLocalDateString } from "@/lib/workout-utils";

export default function SettingsPage() {
  const { user, logout } = useAuth();
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [restoreStatusMsg, setRestoreStatusMsg] = useState<string | null>(null);

  // 匯出 Markdown 檔案 (.md)
  async function handleExportMarkdown() {
    let md: string;
    try {
      const snap = await fetchCloudSnapshot(true);
      md = exportAllSessionsToMarkdown(
        snap.sessions,
        snap.sets,
        snap.exercises,
        snap.bigThree
      );
    } catch (err: any) {
      alert(`匯出失敗，請檢查網路連線：${err?.message || err}`);
      return;
    }

    const blob = new Blob([md], { type: "text/markdown;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `workout_journal_${getLocalDateString()}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // 立即 revoke 會讓 Safari / Firefox 的下載被取消
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // 匯出 JSON 備份
  async function handleExportBackup() {
    let snap: Awaited<ReturnType<typeof fetchCloudSnapshot>>;
    try {
      snap = await fetchCloudSnapshot(true);
    } catch (err: any) {
      alert(`備份匯出失敗，請檢查網路連線：${err?.message || err}`);
      return;
    }

    const data = {
      exportDate: new Date().toISOString(),
      bigThree: snap.bigThree ? [snap.bigThree] : [],
      sessions: snap.sessions,
      exercises: snap.exercises,
      sets: snap.sets,
      bodyWeights: snap.bodyWeights,
      inbodyRecords: snap.inbodyRecords,
    };

    const blob = new Blob([JSON.stringify(data, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `workout-backup-${getLocalDateString()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // 匯入備份檔案 (.json 或 .md)
  async function handleFileSelected(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const text = await file.text();
      const isJson = file.name.endsWith(".json") || text.trim().startsWith("{");

      if (isJson) {
        const parsed = JSON.parse(text);
        if (!parsed.sessions || !parsed.sets) {
          throw new Error("無效的 JSON 備份格式 (缺少 sessions 或 sets)");
        }

        const extraInfo = [
          parsed.bodyWeights?.length ? `體重紀錄: ${parsed.bodyWeights.length} 筆` : "",
          parsed.inbodyRecords?.length ? `InBody檢測: ${parsed.inbodyRecords.length} 筆` : "",
        ].filter(Boolean).join("\n");

        const confirmRestore = confirm(
          `偵測到 JSON 備份：\n訓練次數: ${parsed.sessions.length} 次\n動作組數: ${parsed.sets.length} 組${extraInfo ? `\n${extraInfo}` : ""}\n\n確定要將資料還原合併至雲端資料庫嗎？`
        );
        if (!confirmRestore) return;

        await importBackupToCloud({
          sessions: parsed.sessions,
          exercises: parsed.exercises,
          sets: parsed.sets,
          bigThree: parsed.bigThree,
          bodyWeights: parsed.bodyWeights,
          inbodyRecords: parsed.inbodyRecords,
        });

        setRestoreStatusMsg(`✅ 成功還原並同步至雲端：${parsed.sessions.length} 次訓練、${parsed.sets.length} 組紀錄${parsed.bodyWeights?.length ? `、${parsed.bodyWeights.length} 筆體重` : ""}${parsed.inbodyRecords?.length ? `、${parsed.inbodyRecords.length} 筆InBody` : ""}！`);
      } else {
        const parsed = parseWorkoutMarkdown(text);
        if (parsed.sessions.length === 0) {
          throw new Error("未在此 Markdown 中解析出任何訓練紀錄");
        }

        const confirmRestore = confirm(
          `偵測到 Markdown 日誌：\n解析出訓練次數: ${parsed.sessions.length} 次\n動作組數: ${parsed.sets.length} 組\n\n確定要匯入合併至雲端資料庫嗎？`
        );
        if (!confirmRestore) return;

        const result = await importParsedMarkdownToCloud(parsed);

        setRestoreStatusMsg(
          `✅ 成功從 Markdown 匯入至雲端：${result.importedSessions} 次訓練與 ${result.importedSets} 組紀錄！` +
            (result.skippedSessions > 0 ? `（已略過 ${result.skippedSessions} 場雲端已存在的訓練）` : "")
        );
      }
    } catch (err: any) {
      setRestoreStatusMsg(`❌ 匯入失敗: ${err?.message || err}`);
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  return (
    <div className="space-y-5 pb-16 max-w-2xl lg:max-w-4xl mx-auto">
      <div>
        <h1 className="text-xl font-black text-white">設定 & 個人客製化</h1>
        <p className="text-xs text-gray-400">管理常用動作庫、資料備份與檔案還原</p>
      </div>

      {/* 帳號安全與登出 */}
      <section className="bg-[#12141c] border border-[#262b3d] rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between border-b border-[#262b3d]/60 pb-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-bold text-gray-100">帳號與安全防護</h2>
          </div>
          <span className="flex items-center gap-1.5 text-[10px] text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 rounded-full font-bold">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
            已驗證登入
          </span>
        </div>

        <div className="flex items-center justify-between gap-3 bg-[#181b26] border border-[#262b3d]/80 rounded-xl p-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center justify-center w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 shrink-0">
              <User className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="text-xs font-bold text-gray-200 truncate">{user || "Benedict"}</div>
              <div className="text-[10px] text-gray-400">個人專屬安全鎖定中，未授權者無法存取</div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              if (window.confirm("確定要登出此裝置嗎？登出後需輸入密碼才能再次存取。")) {
                logout();
              }
            }}
            className="flex items-center gap-1.5 px-3 py-2 rounded-lg bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-400 text-xs font-bold transition-all active:scale-95 cursor-pointer shrink-0"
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
          <span className="text-[10px] text-gray-400">自訂動作、重量模式、部位分組</span>
        </div>
        <p className="text-xs text-gray-400 leading-relaxed">
          收錄啞鈴側平舉、槓鈴深蹲、引體向上等核心精選動作。可隨時自訂新增任何器械動作、管理常用收藏或微調重量類型設定。
        </p>
        <Link
          href="/exercises"
          className="w-full bg-cyan-500/10 hover:bg-cyan-500/20 border border-cyan-500/40 text-cyan-300 font-bold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 transition-all active:scale-95 cursor-pointer"
        >
          <span>進入動作庫管理清單</span>
          <ChevronRight className="w-4 h-4" />
        </Link>
      </section>

      {/* Markdown 與備份匯入還原 */}
      <section className="bg-[#12141c] border border-[#262b3d] rounded-2xl p-4 space-y-3">
        <div className="flex items-center justify-between border-b border-[#262b3d]/60 pb-2">
          <div className="flex items-center gap-2">
            <FileText className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-bold text-gray-100">備份匯出與檔案還原</h2>
          </div>
          <span className="text-[10px] text-gray-400">支援 .json / .md</span>
        </div>

        {/* 檔案還原提示訊息 */}
        {restoreStatusMsg && (
          <div className="p-2.5 rounded-xl text-xs bg-[#181b26] border border-emerald-500/30 text-emerald-300">
            {restoreStatusMsg}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          <button
            onClick={handleExportMarkdown}
            className="bg-emerald-500 hover:bg-emerald-400 text-black text-xs font-black py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 transition-all shadow active:scale-95 cursor-pointer"
          >
            <Download className="w-4 h-4 stroke-[3]" />
            <span>匯出 Markdown 日誌</span>
          </button>

          <button
            onClick={handleExportBackup}
            className="bg-[#181b26] hover:bg-[#202533] border border-[#262b3d] text-gray-200 text-xs font-bold py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 transition-all active:scale-95 cursor-pointer"
          >
            <Database className="w-4 h-4 text-emerald-400" />
            <span>匯出 JSON 備份</span>
          </button>
        </div>

        {/* 隱藏的檔案選擇器 */}
        <input
          ref={fileInputRef}
          type="file"
          accept=".json,.md,text/markdown,application/json"
          onChange={handleFileSelected}
          className="hidden"
        />

        <div className="pt-1">
          <button
            onClick={() => fileInputRef.current?.click()}
            className="w-full bg-[#181b26] hover:bg-[#202533] border border-cyan-500/40 text-cyan-300 text-xs font-bold py-2.5 px-3 rounded-xl flex items-center justify-center gap-1.5 transition-all"
          >
            <Upload className="w-4 h-4 text-cyan-400" />
            <span>從檔案還原備份 (.json / .md)</span>
          </button>
        </div>
      </section>
    </div>
  );
}
