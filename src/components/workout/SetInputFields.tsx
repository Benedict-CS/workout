import type { Dispatch, SetStateAction } from "react";

// 主輸入框：重量 (Kg) 與 次數 (下) + 💬 當組備註 / 狀態感受度
export interface SetInputFieldsProps {
  inputWeight: string;
  setInputWeight: Dispatch<SetStateAction<string>>;
  inputReps: string;
  setInputReps: Dispatch<SetStateAction<string>>;
  inputNotes: string;
  setInputNotes: Dispatch<SetStateAction<string>>;
}

export function SetInputFields({
  inputWeight,
  setInputWeight,
  inputReps,
  setInputReps,
  inputNotes,
  setInputNotes,
}: SetInputFieldsProps) {
  return (
    <>
      <div className="grid grid-cols-2 gap-2.5">
        <div>
          <label htmlFor="dock-weight" className="text-xs text-gray-300 font-bold block mb-1">重量 (Kg)</label>
          <input
            id="dock-weight"
            min={0}
            onFocus={(e) => e.target.select()}
            type="number"
            step="any"
            inputMode="decimal"
            autoComplete="off"
            placeholder="60"
            value={inputWeight}
            onChange={(e) => setInputWeight(e.target.value)}
            className="w-full bg-[#181b26] border border-[#262b3d] text-white text-xl font-black rounded-xl p-3 text-center focus:border-emerald-500 outline-none"
          />
        </div>

        <div>
          <label htmlFor="dock-reps" className="text-xs text-gray-300 font-bold block mb-1">次數 (下)</label>
          <input
            id="dock-reps"
            min={0}
            onFocus={(e) => e.target.select()}
            type="number"
            inputMode="numeric"
            autoComplete="off"
            placeholder="8"
            value={inputReps}
            onChange={(e) => setInputReps(e.target.value)}
            className="w-full bg-[#181b26] border border-[#262b3d] text-white text-xl font-black rounded-xl p-3 text-center focus:border-emerald-500 outline-none"
          />
        </div>
      </div>

      {/* 💬 當組備註 / 狀態感受度 (太重、剛好、太輕、力竭、肩膀酸等) */}
      <div className="space-y-1.5 pt-1">
        <div className="flex items-center justify-between text-xs">
          <label htmlFor="dock-notes" className="text-[11px] text-gray-300 font-bold flex items-center gap-1">
            <span>💬 當組備註 / 感受度</span>
            <span className="text-gray-400 font-normal">(選填)</span>
          </label>
          {inputNotes && (
            <button
              type="button"
              onClick={() => setInputNotes("")}
              className="text-xs text-gray-400 hover:text-white cursor-pointer px-2 py-1 -my-1"
            >
              清除
            </button>
          )}
        </div>

        <input
          id="dock-notes"
          type="text"
          placeholder="當下狀態/感受 (例: 太重、剛好、太輕、力竭、手腕有點酸)..."
          value={inputNotes}
          onChange={(e) => setInputNotes(e.target.value)}
          className="w-full bg-[#181b26] border border-[#262b3d] text-white text-xs rounded-xl px-3 h-11 outline-none focus:border-emerald-500 placeholder-gray-500 font-medium"
        />

        {/* 快速常用感受度標籤 Chips */}
        <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
          {[
            { label: "剛好", cls: "hover:border-emerald-500/50 hover:text-emerald-300" },
            { label: "太重", cls: "hover:border-red-500/50 hover:text-red-300" },
            { label: "太輕", cls: "hover:border-blue-500/50 hover:text-blue-300" },
            { label: "吃力", cls: "hover:border-amber-500/50 hover:text-amber-300" },
            { label: "力竭", cls: "hover:border-purple-500/50 hover:text-purple-300" },
            { label: "感受佳", cls: "hover:border-emerald-500/50 hover:text-emerald-300" },
            { label: "感受差", cls: "hover:border-red-500/50 hover:text-red-300" },
            { label: "中間有休", cls: "hover:border-cyan-500/50 hover:text-cyan-300" },
          ].map(({ label, cls }) => (
            <button
              key={label}
              type="button"
              onClick={() => {
                setInputNotes((prev) => {
                  if (!prev.trim()) return label;
                  if (prev.includes(label)) return prev;
                  return `${prev.trim()} ${label}`;
                });
              }}
              className={`text-xs px-2.5 h-9 rounded-lg bg-[#181b26] border border-[#262b3d] text-gray-300 transition-all active:scale-95 cursor-pointer font-bold ${cls}`}
            >
              +{label}
            </button>
          ))}
        </div>
      </div>
    </>
  );
}
