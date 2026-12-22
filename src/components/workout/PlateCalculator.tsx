import type { Dispatch, SetStateAction } from "react";
import { Calculator } from "lucide-react";
import { calculateBarbellPlates } from "@/lib/workout-page-helpers";

// 奧運槓槓片速算切換 + 🏋️ 槓片速算展開面板 (Barbell Plate Calculator)
export interface PlateCalculatorProps {
  showPlateCalc: boolean;
  setShowPlateCalc: Dispatch<SetStateAction<boolean>>;
  barWeight: number;
  setBarWeight: Dispatch<SetStateAction<number>>;
  inputWeight: string;
}

export function PlateCalculator({
  showPlateCalc,
  setShowPlateCalc,
  barWeight,
  setBarWeight,
  inputWeight,
}: PlateCalculatorProps) {
  return (
    <>
      <div className="flex justify-end pt-0.5">
        <button
          type="button"
          aria-expanded={showPlateCalc}
          onClick={() => setShowPlateCalc((v) => !v)}
          className={`text-xs font-bold px-3 h-10 rounded-xl border flex items-center gap-1.5 transition-all cursor-pointer select-none active:scale-95 ${
            showPlateCalc
              ? "bg-cyan-500 text-black border-cyan-400 font-black shadow-sm"
              : "bg-[#181b26] text-gray-400 hover:text-cyan-300 border-[#262b3d] hover:border-cyan-500/40"
          }`}
          title="奧運槓每邊加掛槓片速算"
        >
          <Calculator className="w-3.5 h-3.5" />
          <span>{showPlateCalc ? "收起槓片" : "槓片速算"}</span>
        </button>
      </div>

      {/* 🏋️ 槓片速算展開面板 (Barbell Plate Calculator) */}
      {showPlateCalc && (
        <div className="bg-[#10131d] border border-cyan-500/40 rounded-xl p-3 space-y-2.5 animate-in fade-in duration-150 shadow-lg">
          <div className="flex items-center justify-between flex-wrap gap-2 text-xs">
            <span className="text-cyan-300 font-bold flex items-center gap-1.5 whitespace-nowrap">
              <Calculator className="w-3.5 h-3.5 text-cyan-400" />
              <span>槓片速算 (單邊加掛)</span>
            </span>
            <div className="flex items-center gap-1">
              {[20, 15, 10].map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => setBarWeight(b)}
                  className={`text-xs px-2.5 h-9 rounded-lg font-bold transition-all cursor-pointer ${
                    barWeight === b
                      ? "bg-cyan-500 text-black font-black"
                      : "bg-[#181b26] text-gray-400 border border-[#262b3d] hover:text-white"
                  }`}
                >
                  {b}kg 槓
                </button>
              ))}
            </div>
          </div>

          {(() => {
            const w = parseFloat(inputWeight) || 0;
            const res = calculateBarbellPlates(w, barWeight);
            if (!res) {
              return (
                <p className="text-[11px] text-gray-400">
                  請輸入大於 0 的重量以試算槓片
                </p>
              );
            }
            if (res.isBarOnly) {
              return (
                <div className="text-xs text-amber-300 font-bold bg-amber-500/10 border border-amber-500/30 px-2.5 py-1.5 rounded-lg">
                  🏋️ 目前重量小於或等於槓重 ({barWeight} kg)，無須加掛任何槓片
                </div>
              );
            }

            return (
              <div className="space-y-1.5">
                <div className="text-xs text-gray-300 flex items-center gap-1.5">
                  <span>單邊需掛：</span>
                  <strong className="text-cyan-300 font-mono text-sm font-black">{res.perSide} kg</strong>
                  {res.remainder > 0 && (
                    <span className="text-[10px] text-amber-400 font-mono">(餘 {res.remainder}kg)</span>
                  )}
                </div>
                <div className="flex items-center gap-1.5 flex-wrap">
                  {res.plates.map((pl) => (
                    <span
                      key={pl.weight}
                      className={`text-xs px-2 py-1 rounded-lg font-black font-mono border flex items-center gap-1 shadow-sm ${
                        pl.weight >= 20
                          ? "bg-blue-950/80 text-blue-300 border-blue-500/50"
                          : pl.weight >= 15
                          ? "bg-amber-950/80 text-amber-300 border-amber-500/50"
                          : pl.weight >= 10
                          ? "bg-emerald-950/80 text-emerald-300 border-emerald-500/50"
                          : "bg-gray-800 text-gray-200 border-gray-600/50"
                      }`}
                    >
                      <span>{pl.weight}kg</span>
                      <span className="text-[10px] opacity-80">×{pl.count}</span>
                    </span>
                  ))}
                </div>
              </div>
            );
          })()}
        </div>
      )}
    </>
  );
}
