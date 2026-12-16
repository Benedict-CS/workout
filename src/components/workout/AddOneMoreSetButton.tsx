import { Plus } from "lucide-react";
import type { Exercise, SetItem } from "@/lib/types";

// 動作卡片底部：多做一組快速加組按鈕
export interface AddOneMoreSetButtonProps {
  exSets: SetItem[];
  exercise: Exercise | undefined;
  handleAddOneMoreSet: (last: SetItem, blockSets?: SetItem[]) => Promise<void>;
}

export function AddOneMoreSetButton({
  exSets,
  exercise,
  handleAddOneMoreSet,
}: AddOneMoreSetButtonProps) {
  const lastSetInBlock = exSets[exSets.length - 1];
  const isBwEx = exercise?.weight_type === "bodyweight" || exercise?.name?.includes("自重");
  const labelWeight =
    isBwEx && lastSetInBlock.weight_kg === 0 ? "自身體重" : `${lastSetInBlock.weight_kg}Kg`;
  return (
    <div className="pt-1.5 flex justify-end">
      <button
        type="button"
        onClick={() => handleAddOneMoreSet(lastSetInBlock, exSets)}
        className="text-xs bg-[#181b26] hover:bg-[#202533] border border-[#262b3d] hover:border-emerald-500/50 text-emerald-400 font-bold px-3 py-1.5 rounded-xl flex items-center gap-1.5 active:scale-95 transition-all cursor-pointer shadow-sm"
        title="快速複製上一組的重量與次數加做一組"
      >
        <Plus className="w-3.5 h-3.5 stroke-[3]" />
        <span>多做一組 ({labelWeight} × {lastSetInBlock.reps})</span>
      </button>
    </div>
  );
}
