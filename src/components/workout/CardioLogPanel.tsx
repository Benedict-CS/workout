import type { Dispatch, SetStateAction } from "react";
import { Check } from "lucide-react";

// 有氧專用記錄介面
export interface CardioLogPanelProps {
  cardioNoteInput: string;
  setCardioNoteInput: Dispatch<SetStateAction<string>>;
  showCustomCardioInput: boolean;
  setShowCustomCardioInput: Dispatch<SetStateAction<boolean>>;
  customCardioLabel: string;
  setCustomCardioLabel: Dispatch<SetStateAction<string>>;
  handleLogCardio: (cardioLabel: string) => Promise<void>;
  handleFinishWorkout: () => Promise<void>;
}

export function CardioLogPanel({
  cardioNoteInput,
  setCardioNoteInput,
  showCustomCardioInput,
  setShowCustomCardioInput,
  customCardioLabel,
  setCustomCardioLabel,
  handleLogCardio,
  handleFinishWorkout,
}: CardioLogPanelProps) {
  return (
    <div className="bg-[#12141c] border border-lime-500/30 rounded-2xl p-4 space-y-3">
      <div className="flex items-center justify-between text-xs">
        <span className="font-black text-lime-400 flex items-center gap-1.5">
          <span>🏃</span>
          <span>有氧記錄 (先填距離/配速備註再點項目)</span>
        </span>
      </div>

      <input
        type="text"
        aria-label="距離、時間或配速備註"
        value={cardioNoteInput}
        onChange={(e) => setCardioNoteInput(e.target.value)}
        placeholder="距離 / 時間 / 配速（選填，如：5km 28分、半馬 21K）..."
        className="w-full bg-[#181b26] border border-[#262b3d] rounded-xl px-3 h-11 text-xs text-white outline-none focus:border-lime-400 placeholder-gray-600"
      />

      <div className="grid grid-cols-3 sm:grid-cols-4 gap-2">
        {["操場跑步", "路跑", "馬拉松", "慢跑", "單車/飛輪", "跳繩"].map((cardioLabel) => (
          <button
            key={cardioLabel}
            type="button"
            onClick={() => handleLogCardio(cardioLabel)}
            className="h-11 px-2 rounded-xl bg-[#181b26] hover:bg-lime-500 hover:text-black border border-[#262b3d] hover:border-lime-400 text-gray-200 font-black text-xs transition-all active:scale-95 cursor-pointer"
          >
            {cardioLabel}
          </button>
        ))}
        <button
          type="button"
          onClick={() => setShowCustomCardioInput((v) => !v)}
          className={`h-11 px-2 rounded-xl border font-black text-xs transition-all active:scale-95 cursor-pointer ${
            showCustomCardioInput
              ? "bg-lime-500 text-black border-lime-400"
              : "bg-[#181b26] hover:bg-lime-500/20 border-dashed border-lime-500/50 text-lime-300"
          }`}
        >
          自訂
        </button>
      </div>

      {showCustomCardioInput && (
        <div className="flex items-center gap-2 pt-0.5 animate-in fade-in duration-150">
          <input
            type="text"
            aria-label="自訂有氧項目"
            value={customCardioLabel}
            onChange={(e) => setCustomCardioLabel(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing && customCardioLabel.trim()) {
                e.preventDefault();
                void handleLogCardio(customCardioLabel.trim());
                setCustomCardioLabel("");
                setShowCustomCardioInput(false);
              }
            }}
            placeholder="輸入自訂有氧項目（如：登山、划船機、間歇跑...）"
            className="flex-1 min-w-0 bg-[#181b26] border border-lime-500/40 rounded-xl px-3 h-11 text-xs text-white outline-none focus:border-lime-400 placeholder-gray-500"
            autoFocus
          />
          <button
            type="button"
            disabled={!customCardioLabel.trim()}
            onClick={() => {
              if (!customCardioLabel.trim()) return;
              void handleLogCardio(customCardioLabel.trim());
              setCustomCardioLabel("");
              setShowCustomCardioInput(false);
            }}
            className="px-3.5 h-11 rounded-xl bg-lime-500 hover:bg-lime-400 disabled:opacity-40 text-black font-black text-xs shrink-0 cursor-pointer disabled:cursor-not-allowed"
          >
            新增
          </button>
        </div>
      )}

      <div className="pt-2">
        <button
          type="button"
          onClick={handleFinishWorkout}
          className="w-full bg-lime-500 hover:bg-lime-400 text-black font-black py-3 rounded-xl text-xs flex items-center justify-center gap-1.5 shadow transition-all active:scale-98 cursor-pointer"
        >
          <Check className="w-4 h-4 stroke-[3]" />
          <span>完成訓練</span>
        </button>
      </div>
    </div>
  );
}
