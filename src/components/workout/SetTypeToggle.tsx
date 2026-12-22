import type { Dispatch, SetStateAction } from "react";
import type { SetType } from "@/lib/types";

// 組別模式切換：正式組、熱身組、遞減組
export interface SetTypeToggleProps {
  inputType: SetType;
  setInputType: Dispatch<SetStateAction<SetType>>;
}

export function SetTypeToggle({
  inputType,
  setInputType,
}: SetTypeToggleProps) {
  return (
    <div className="grid grid-cols-3 gap-2">
      <button
        type="button"
        aria-pressed={inputType === "normal"}
        onClick={() => setInputType("normal")}
        className={`h-11 rounded-xl text-xs sm:text-sm font-bold border transition-all cursor-pointer ${
          inputType === "normal"
            ? "bg-emerald-500 text-black border-emerald-400 font-black shadow-sm"
            : "bg-[#181b26] text-gray-400 border-[#262b3d]"
        }`}
      >
        正式組
      </button>
      <button
        type="button"
        aria-pressed={inputType === "warmup"}
        onClick={() => setInputType("warmup")}
        className={`h-11 rounded-xl text-xs sm:text-sm font-bold border transition-all cursor-pointer ${
          inputType === "warmup"
            ? "bg-blue-600 text-white border-blue-400 font-black shadow-sm"
            : "bg-[#181b26] text-gray-400 border-[#262b3d]"
        }`}
      >
        熱身組
      </button>
      <button
        type="button"
        aria-pressed={inputType === "drop"}
        onClick={() => setInputType("drop")}
        className={`h-11 rounded-xl text-xs sm:text-sm font-bold border transition-all cursor-pointer ${
          inputType === "drop"
            ? "bg-amber-500 text-black border-amber-400 font-black shadow-sm"
            : "bg-[#181b26] text-gray-400 border-[#262b3d]"
        }`}
      >
        遞減模式
      </button>
    </div>
  );
}
