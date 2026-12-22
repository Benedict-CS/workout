import type { Dispatch, SetStateAction } from "react";
import { X } from "lucide-react";
import type { SetSubField } from "@/lib/types";

// ⭐ 支援在同一組內增加多個欄位 (休 / 補 / 遞減)
export interface SubFieldsEditorProps {
  inputWeight: string;
  inputSubFields: SetSubField[];
  setInputSubFields: Dispatch<SetStateAction<SetSubField[]>>;
}

export function SubFieldsEditor({
  inputWeight,
  inputSubFields,
  setInputSubFields,
}: SubFieldsEditorProps) {
  return (
    <div className="space-y-2 pt-1 border-t border-[#262b3d]/60">
      <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
        <span className="text-[11px] text-gray-400 font-bold whitespace-nowrap">同一組附加欄位：</span>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              const curW = parseFloat(inputWeight) || 0;
              setInputSubFields((prev) => [
                ...prev,
                { mode: "休", weight_kg: curW, reps: 4 },
              ]);
            }}
            className="px-3 h-10 bg-[#181b26] hover:bg-emerald-950/40 border border-emerald-500/40 text-emerald-300 rounded-lg text-xs font-bold active:scale-95"
          >
            ＋ 休
          </button>

          <button
            type="button"
            onClick={() => {
              setInputSubFields((prev) => [...prev, { mode: "補", reps: 3 }]);
            }}
            className="px-3 h-10 bg-[#181b26] hover:bg-blue-950/40 border border-blue-500/40 text-blue-300 rounded-lg text-xs font-bold active:scale-95"
          >
            ＋ 補
          </button>

          <button
            type="button"
            onClick={() => {
              const curW = parseFloat(inputWeight) || 0;
              const dropW = Math.max(0, curW - 5);
              setInputSubFields((prev) => [
                ...prev,
                { mode: "遞減", weight_kg: dropW, reps: 4 },
              ]);
            }}
            className="px-3 h-10 bg-[#181b26] hover:bg-amber-950/40 border border-amber-500/40 text-amber-300 rounded-lg text-xs font-bold active:scale-95"
          >
            ＋ 遞減
          </button>
        </div>
      </div>

      {/* 已加入的同一組子欄位清單 */}
      {inputSubFields.map((field, idx) => (
        <div
          key={idx}
          className="bg-[#181b26] p-2 rounded-xl border border-[#262b3d] flex items-center justify-between gap-2 text-xs"
        >
          <div className="flex items-center gap-1.5 flex-wrap min-w-0">
            <span className={`px-1.5 py-0.5 rounded font-black text-[10px] ${
              field.mode === "休" ? "bg-emerald-500/20 text-emerald-300 border border-emerald-500/40" :
              field.mode === "補" ? "bg-blue-500/20 text-blue-300 border border-blue-500/40" :
              "bg-amber-500/20 text-amber-300 border border-amber-500/40"
            }`}>
              {field.mode}
            </span>

            {field.mode !== "補" ? (
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  step="any"
                  inputMode="decimal"
                  placeholder="重量"
                  value={field.weight_kg ?? ""}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const val = raw === "" ? undefined : parseFloat(raw);
                    setInputSubFields((prev) =>
                      prev.map((f, i) => (i === idx ? { ...f, weight_kg: Number.isNaN(val as number) ? undefined : val } : f))
                    );
                  }}
                  className="w-16 bg-[#090a0f] border border-[#262b3d] text-white h-10 rounded-lg text-center text-base font-bold"
                />
                <span>Kg ×</span>
                <input
                  type="number"
                  inputMode="numeric"
                  placeholder="次數"
                  value={field.reps || ""}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const val = raw === "" ? 0 : parseInt(raw, 10) || 0;
                    setInputSubFields((prev) =>
                      prev.map((f, i) => (i === idx ? { ...f, reps: val } : f))
                    );
                  }}
                  className="w-14 bg-[#090a0f] border border-[#262b3d] text-white h-10 rounded-lg text-center text-base font-bold"
                />
                <span>下</span>
              </div>
            ) : (
              <div className="flex items-center gap-1">
                <span>輔助補</span>
                <input
                  type="number"
                  inputMode="numeric"
                  placeholder="次數"
                  value={field.reps || ""}
                  onChange={(e) => {
                    const raw = e.target.value;
                    const val = raw === "" ? 0 : parseInt(raw, 10) || 0;
                    setInputSubFields((prev) =>
                      prev.map((f, i) => (i === idx ? { ...f, reps: val } : f))
                    );
                  }}
                  className="w-14 bg-[#090a0f] border border-[#262b3d] text-white h-10 rounded-lg text-center text-base font-bold"
                />
                <span>下</span>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => {
              setInputSubFields((prev) => prev.filter((_, i) => i !== idx));
            }}
            aria-label={`移除「${field.mode}」欄位`}
            className="w-10 h-10 flex items-center justify-center text-gray-400 hover:text-red-400 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
