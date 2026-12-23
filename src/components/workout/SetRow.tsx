import { Check, ChevronDown, ChevronUp, Pencil, Trash2, Trophy } from "lucide-react";
import { isWarmupOrActivationSet, sanitizeSetNotes } from "@/lib/workout-utils";
import { formatRestTime } from "@/lib/rest-timer";
import type { SetInterval } from "@/lib/set-timing";
import type { Exercise, SetItem, SetSubField, WorkoutSession } from "@/lib/types";

const isWarmupOrActivation = isWarmupOrActivationSet;

// 單組列 (打勾 / 序號 / 重量文字 / 微調・編輯・刪除 / 上次同順位與 PR 徽章 / 剛完成一鍵附加休補)
export interface SetRowProps {
  s: SetItem;
  sIdx: number;
  exSets: SetItem[];
  exIdx: number;
  exercise: Exercise | undefined;
  ghostSets: SetItem[] | undefined;
  ghostSession: WorkoutSession | undefined;
  session: WorkoutSession;
  nextUpSet: SetItem | undefined;
  recentPRSetId: string | null;
  lastCompletedFormalSetId: string | null;
  isSetCompleted: (s: SetItem, sessionDate?: string) => boolean;
  getWarmupLabel: (s: SetItem) => string;
  getMatchingGhostSet: (targetSet: SetItem, exSets: SetItem[], ghostSets?: SetItem[]) => SetItem | null;
  isSetNewPR: (s: SetItem, blockIdx?: number) => boolean;
  getSetPRDetails: (s: SetItem, blockIdx?: number) => { isPR: boolean; type: "weight" | "reps" | null; diffText: string; prevText: string };
  cleanSetDisplay: (s: SetItem, ex?: Exercise) => string;
  handleToggleSetCompleted: (setId: string) => Promise<void>;
  handleStartEditSet: (s: SetItem) => void;
  handleMoveSet: (setId: string, direction: "up" | "down") => Promise<void>;
  handleDeleteSet: (setId: string) => Promise<void>;
  handleQuickAddSubField: (target: SetItem, field: SetSubField) => Promise<void>;
  /** 距離上一組打勾的時間；舊資料或換動作後第一組沒有 */
  interval: SetInterval | undefined;
}

export function SetRow({
  s,
  sIdx,
  exSets,
  exIdx,
  exercise,
  ghostSets,
  ghostSession,
  session,
  nextUpSet,
  recentPRSetId,
  lastCompletedFormalSetId,
  isSetCompleted,
  getWarmupLabel,
  getMatchingGhostSet,
  isSetNewPR,
  getSetPRDetails,
  cleanSetDisplay,
  handleToggleSetCompleted,
  handleStartEditSet,
  handleMoveSet,
  handleDeleteSet,
  handleQuickAddSubField,
  interval,
}: SetRowProps) {
  const isDone = isSetCompleted(s);
  const isCurrent = nextUpSet?.id === s.id;
  const isWarmup = isWarmupOrActivation(s);
  const warmupLabel = isWarmup ? getWarmupLabel(s) : "";
  const formalIndex = !isWarmup
    ? exSets.slice(0, sIdx + 1).filter((x) => !isWarmupOrActivation(x)).length
    : 0;
  const matchingGhost = getMatchingGhostSet(s, exSets, ghostSets);
  const isPR = isSetNewPR(s, exIdx);
  const isRecentPR = recentPRSetId === s.id;
  const displayStr = cleanSetDisplay(s, exercise);
  const canMoveUp = sIdx > 0 && isWarmup === isWarmupOrActivation(exSets[sIdx - 1]);
  const canMoveDown = sIdx < exSets.length - 1 && isWarmup === isWarmupOrActivation(exSets[sIdx + 1]);

  const cleanNotesText = sanitizeSetNotes(s.notes);

  return (
    <div
      id={`set-${s.id}`}
      className={`px-2.5 sm:px-3 py-2.5 rounded-xl border transition-all duration-300 relative ${
        isPR
          ? isCurrent
            ? "bg-gradient-to-r from-amber-950/40 via-[#14261f] to-amber-950/40 border-amber-400 shadow-[0_0_20px_rgba(245,158,11,0.35)] ring-2 ring-amber-400/80"
            : isDone
            ? "bg-gradient-to-r from-amber-950/30 via-[#141722] to-amber-950/30 border-amber-400/80 shadow-[0_0_16px_rgba(245,158,11,0.25)] ring-1 ring-amber-400/60"
            : "bg-gradient-to-r from-amber-950/20 via-[#181b26] to-amber-950/20 border-amber-400/60 shadow-[0_0_12px_rgba(245,158,11,0.2)]"
          : isCurrent
          ? "bg-[#14261f] border-emerald-500 shadow-md shadow-emerald-950/40 ring-1 ring-emerald-500/50"
          : isDone
          ? "bg-[#141722] border-[#262b3d]/60 opacity-80"
          : "bg-[#181b26] border-[#262b3d]/80"
      } ${isRecentPR ? "animate-pulse ring-2 ring-amber-400 shadow-[0_0_28px_rgba(245,158,11,0.55)] scale-[1.01]" : ""}`}
    >
      {/* 主行：勾 + 序號 + 重量文字 + 右側按鈕 */}
      <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
        {/* 打勾按鈕 — 44px 提升健身房單手點擊體驗 */}
        <button
          type="button"
          onClick={() => handleToggleSetCompleted(s.id)}
          aria-label={isDone ? `取消完成 ${displayStr}` : `完成 ${displayStr}`}
          aria-pressed={isDone}
          className={`w-11 h-11 rounded-xl flex items-center justify-center shrink-0 transition-all cursor-pointer ${
            isDone
              ? "bg-emerald-500 text-black border border-emerald-400 shadow"
              : isCurrent
              ? "bg-emerald-500/10 border-2 border-emerald-400 text-emerald-400/25 hover:bg-emerald-500 hover:text-black"
              : "border border-gray-600 hover:border-emerald-400 text-transparent hover:text-emerald-400"
          }`}
          title={isDone ? "點擊取消完成" : "點擊標記此組完成"}
        >
          <Check className="w-5 h-5 stroke-[3]" />
        </button>

        {/* 序號標記 */}
        {session.target_muscle === "游泳" ? (
          <span className="text-xs text-cyan-400 shrink-0">🏊</span>
        ) : session.target_muscle === "有氧" ? (
          <span className="text-xs text-lime-400 shrink-0">🏃</span>
        ) : isWarmup ? (
          <span
            className="font-mono text-[10px] sm:text-[11px] font-black px-1.5 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/40 shrink-0 whitespace-nowrap"
            title="熱身/準備組 (不計入正式組序號)"
          >
            {warmupLabel}
          </span>
        ) : (
          <span
            className={`font-mono font-bold ${isCurrent ? "text-emerald-400 font-black" : "text-gray-400"} w-5 shrink-0 text-xs sm:text-sm whitespace-nowrap`}
            title={`第 ${formalIndex} 正式組`}
          >
            #{formalIndex}
          </span>
        )}

        {/* 重量文字：稍微放大至 text-sm，允許換行不截斷 */}
        <div
          className="flex-1 min-w-0 flex items-center gap-1.5 sm:gap-2 flex-wrap cursor-pointer py-1 -my-1"
          onClick={() => handleStartEditSet(s)}
          title="點擊修改此組"
        >
          <span className={`text-[13px] sm:text-sm font-bold break-words leading-snug ${isDone ? "text-gray-400 line-through decoration-emerald-500/50" : isCurrent ? "text-white font-black" : "text-gray-100"}`}>
            {displayStr}
          </span>
          {session.target_muscle !== "游泳" &&
            session.target_muscle !== "有氧" &&
            cleanNotesText &&
            !displayStr.includes(cleanNotesText) && (
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-300 bg-emerald-950/40 border border-emerald-500/30 px-1.5 py-0.5 rounded-md">
                💬 {cleanNotesText}
              </span>
            )}
        </div>

        {/* 右側：完成標記（桌機/平板） + 上下微調（平板以上直接顯示，手機移入編輯避免誤刪） + 編輯 + 刪除 */}
        <div className="flex items-center gap-0.5 sm:gap-1.5 shrink-0 -mr-1.5 sm:mr-0">
          {isCurrent && (
            <button
              type="button"
              onClick={() => handleToggleSetCompleted(s.id)}
              className="hidden sm:flex bg-emerald-500 hover:bg-emerald-400 text-black px-2 py-1 rounded-lg text-xs font-black items-center gap-1 cursor-pointer active:scale-95 transition-all shadow"
            >
              <Check className="w-3 h-3 stroke-[3]" />
              <span>完成</span>
            </button>
          )}
          <div className="hidden sm:flex items-center gap-0.5 border-r border-[#262b3d] pr-1.5">
            <button
              type="button"
              disabled={!canMoveUp}
              onClick={() => handleMoveSet(s.id, "up")}
              className="text-gray-400 hover:text-white disabled:opacity-20 p-2 rounded hover:bg-[#202533] transition-colors disabled:cursor-not-allowed cursor-pointer"
              title="此組上移"
            >
              <ChevronUp className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!canMoveDown}
              onClick={() => handleMoveSet(s.id, "down")}
              className="text-gray-400 hover:text-white disabled:opacity-20 p-2 rounded hover:bg-[#202533] transition-colors disabled:cursor-not-allowed cursor-pointer"
              title="此組下移"
            >
              <ChevronDown className="w-3.5 h-3.5" />
            </button>
          </div>
          <button
            type="button"
            onClick={() => handleStartEditSet(s)}
            className="text-gray-400 hover:text-amber-400 w-10 h-11 flex items-center justify-center rounded-lg hover:bg-[#202533] transition-colors cursor-pointer"
            aria-label={`修改 ${displayStr}`}
            title="修改此組"
          >
            <Pencil className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => handleDeleteSet(s.id)}
            className="text-gray-400 hover:text-red-400 w-10 h-11 flex items-center justify-center rounded-lg hover:bg-red-950/30 transition-colors cursor-pointer"
            aria-label={`刪除 ${displayStr}`}
            title="刪除"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* 副行：同順位上次紀錄 + 同順位 PR + 進行中/完成 徽章 */}
      {(matchingGhost || isPR || isCurrent || isDone || s.set_type === "drop") && (
        <div className="flex items-center gap-1.5 sm:gap-2 mt-1.5 ml-8 sm:ml-9 flex-wrap text-xs">
          {matchingGhost && (
            <span
              className={`text-[11px] font-medium break-words ${
                isCurrent ? "text-amber-300 font-bold" : "text-gray-400"
              }`}
              title={`上次此動作作為第 ${exIdx + 1} 順位時實測：${cleanSetDisplay(matchingGhost)}`}
            >
              上次第{exIdx + 1}順位{ghostSession?.location ? ` (${ghostSession.location})` : ""}: {cleanSetDisplay(matchingGhost, exercise)}
            </span>
          )}
          {(() => {
            const prDetails = getSetPRDetails(s, exIdx);
            if (prDetails.isPR) {
              return (
                <span
                  className="px-2 py-0.5 rounded-lg text-[11px] font-black bg-gradient-to-r from-amber-500/25 via-yellow-500/30 to-amber-500/25 text-amber-300 border border-amber-400/60 flex items-center gap-1 shadow-md shadow-amber-500/10 animate-pulse whitespace-nowrap"
                  title={`突破第 ${exIdx + 1} 順位個人歷史紀錄！(原最高：${prDetails.prevText})`}
                >
                  <Trophy className="w-3 h-3 text-amber-300 shrink-0" />
                  <span>第{exIdx + 1}順位 PR {prDetails.diffText}</span>
                </span>
              );
            }
            return null;
          })()}
          {s.set_type === "drop" && (
            <span className="bg-amber-500/20 text-amber-300 text-[11px] px-1.5 py-0.5 rounded font-bold whitespace-nowrap">
              遞減
            </span>
          )}
          {isCurrent && (
            <span className="bg-emerald-500 text-black text-[11px] font-black px-1.5 py-0.5 rounded-md animate-pulse whitespace-nowrap">
              進行中
            </span>
          )}
          {isDone && (
            <span className="text-[11px] text-emerald-400 font-bold whitespace-nowrap">
              已完成 ✓
            </span>
          )}
          {isDone && interval && (
            <span className="text-[11px] text-gray-400 whitespace-nowrap tabular-nums">
              間隔 {formatRestTime(interval.seconds)}
              {interval.restSeconds !== null && `（計時 ${formatRestTime(interval.restSeconds)}）`}
            </span>
          )}
        </div>
      )}

      {/* 剛完成的正式組：一鍵附加「休」或「補」 */}
      {lastCompletedFormalSetId === s.id && !(s.sub_fields && s.sub_fields.length > 0) && (
        <div className="flex items-center gap-1.5 mt-2 ml-0 min-[380px]:ml-8 sm:ml-9 flex-wrap">
          <span className="text-[11px] text-gray-400 font-bold w-full sm:w-auto">這組有加做？</span>
          {[3, 4, 5].map((n) => (
            <button
              key={`rest-${n}`}
              type="button"
              onClick={() => void handleQuickAddSubField(s, { mode: "休", weight_kg: s.weight_kg, reps: n })}
              className="px-3 h-10 rounded-lg bg-emerald-500/10 border border-emerald-500/40 text-emerald-300 text-xs font-bold active:scale-95 cursor-pointer"
            >
              休+{n}
            </button>
          ))}
          {[2, 3].map((n) => (
            <button
              key={`assist-${n}`}
              type="button"
              onClick={() => void handleQuickAddSubField(s, { mode: "補", reps: n })}
              className="px-3 h-10 rounded-lg bg-blue-500/10 border border-blue-500/40 text-blue-300 text-xs font-bold active:scale-95 cursor-pointer"
            >
              補{n}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
