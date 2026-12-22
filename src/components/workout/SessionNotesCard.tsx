import type { Dispatch, RefObject, SetStateAction } from "react";

// 📝 今日整體訓練備註與狀態感受度 (例如：睡眠不足、感受度佳、肩膀微痠等)
export interface SessionNotesCardProps {
  sessionNotes: string;
  setSessionNotes: Dispatch<SetStateAction<string>>;
  showSessionNotesCard: boolean;
  setShowSessionNotesCard: Dispatch<SetStateAction<boolean>>;
  sessionNotesSavedToast: boolean;
  sessionNotesDirtyRef: RefObject<boolean>;
  latestSessionNotesRef: RefObject<string>;
  handleSaveSessionNotes: (newNotes: string) => Promise<void>;
}

export function SessionNotesCard({
  sessionNotes,
  setSessionNotes,
  showSessionNotesCard,
  setShowSessionNotesCard,
  sessionNotesSavedToast,
  sessionNotesDirtyRef,
  latestSessionNotesRef,
  handleSaveSessionNotes,
}: SessionNotesCardProps) {
  return (
    <div className="bg-[#12141c] border border-[#262b3d] rounded-2xl p-3.5 space-y-2 shadow-sm transition-all">
      <button
        type="button"
        aria-expanded={showSessionNotesCard}
        onClick={() => setShowSessionNotesCard((prev) => !prev)}
        className="w-full min-h-9 -my-1 flex items-center justify-between text-left cursor-pointer select-none"
      >
        <span className="flex items-center gap-2">
          <span className="text-amber-400 font-bold text-xs flex items-center gap-1.5">
            <span>📝</span>
            <span>今日訓練備註 / 整體狀態感受度</span>
          </span>
          {sessionNotes?.trim() ? (
            <span className="text-[10px] bg-emerald-500/20 text-emerald-300 border border-emerald-500/40 px-2 py-0.5 rounded-full font-bold">
              已記錄
            </span>
          ) : (
            <span className="text-[10px] text-gray-400 font-normal">
              (選填)
            </span>
          )}
        </span>
        <span className="text-xs text-gray-400 font-bold hover:text-white transition-all">
          {showSessionNotesCard ? "收起 ▲" : "展開 ▼"}
        </span>
      </button>

      {showSessionNotesCard ? (
        <div className="space-y-2 pt-1 animate-in fade-in duration-150">
          <textarea
            aria-label="今日訓練備註"
            rows={2}
            value={sessionNotes}
            onChange={(e) => {
              sessionNotesDirtyRef.current = true;
              latestSessionNotesRef.current = e.target.value;
              setSessionNotes(e.target.value);
            }}
            onBlur={() => handleSaveSessionNotes(sessionNotes)}
            placeholder="記錄今天的精神狀態、睡眠情況、肌肉痠痛或特別感受 (例：睡眠充足精力充沛，今天上斜臥推感受度極佳)..."
            className="w-full bg-[#181b26] border border-[#262b3d] text-white text-xs rounded-xl p-2.5 outline-none focus:border-amber-400/80 placeholder-gray-500 resize-none font-medium leading-relaxed"
          />
          <div className="flex items-center justify-between gap-1 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              {[
                { label: "睡眠充足", cls: "hover:border-emerald-500/50 hover:text-emerald-300" },
                { label: "睡眠不足", cls: "hover:border-amber-500/50 hover:text-amber-300" },
                { label: "精神飽滿", cls: "hover:border-emerald-500/50 hover:text-emerald-300" },
                { label: "稍感疲勞", cls: "hover:border-red-500/50 hover:text-red-300" },
                { label: "關節良好", cls: "hover:border-emerald-500/50 hover:text-emerald-300" },
                { label: "肌肉微痠", cls: "hover:border-amber-500/50 hover:text-amber-300" },
                { label: "感受度極佳", cls: "hover:border-emerald-500/50 hover:text-emerald-300 font-black text-amber-300" },
              ].map(({ label, cls }) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    const updated = sessionNotes.trim()
                      ? sessionNotes.includes(label)
                        ? sessionNotes
                        : `${sessionNotes.trim()} [${label}]`
                      : `[${label}]`;
                    handleSaveSessionNotes(updated);
                  }}
                  className={`text-xs px-2.5 h-9 rounded-lg bg-[#181b26] border border-[#262b3d] text-gray-300 active:scale-95 cursor-pointer font-bold transition-all ${cls}`}
                >
                  +{label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => handleSaveSessionNotes(sessionNotes)}
              className="text-xs font-bold text-amber-400 hover:text-amber-300 px-3 h-9 rounded-lg bg-amber-500/10 border border-amber-500/30 cursor-pointer"
            >
              {sessionNotesSavedToast ? "已儲存 ✓" : "儲存備註"}
            </button>
          </div>
        </div>
      ) : sessionNotes?.trim() ? (
        <p
          onClick={() => setShowSessionNotesCard(true)}
          className="text-xs text-gray-300 bg-[#181b26] px-3 py-1.5 rounded-xl border border-[#262b3d] cursor-pointer hover:border-gray-600 truncate"
        >
          {sessionNotes}
        </p>
      ) : null}
    </div>
  );
}
