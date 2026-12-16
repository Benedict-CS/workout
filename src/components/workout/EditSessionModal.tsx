import type { Dispatch, SetStateAction } from "react";
import { Pencil, X } from "lucide-react";
import { LOCATION_OPTIONS } from "@/lib/workout-page-helpers";

// ✏️ 修改訓練標題與場次資訊 Modal
export interface EditSessionModalProps {
  setShowEditSessionModal: Dispatch<SetStateAction<boolean>>;
  editTitle: string;
  setEditTitle: Dispatch<SetStateAction<string>>;
  editDate: string;
  setEditDate: Dispatch<SetStateAction<string>>;
  editTargetMuscle: string;
  setEditTargetMuscle: Dispatch<SetStateAction<string>>;
  editLocation: string;
  setEditLocation: Dispatch<SetStateAction<string>>;
  editMonthlyIndex: number;
  computedMonthlyIndex: number | undefined;
  handleSaveSessionDetails: () => Promise<void>;
}

export function EditSessionModal({
  setShowEditSessionModal,
  editTitle,
  setEditTitle,
  editDate,
  setEditDate,
  editTargetMuscle,
  setEditTargetMuscle,
  editLocation,
  setEditLocation,
  editMonthlyIndex,
  computedMonthlyIndex,
  handleSaveSessionDetails,
}: EditSessionModalProps) {
  return (
    <div
      className="fixed inset-0 z-[60] bg-black/80 backdrop-blur-sm flex items-center justify-center px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] overflow-y-auto animate-in fade-in duration-200"
      onClick={() => setShowEditSessionModal(false)}
    >
      <div
        className="bg-[#12141c] border border-amber-500/40 rounded-2xl max-w-sm w-full max-h-[90dvh] overflow-y-auto my-auto p-5 space-y-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#262b3d] pb-2.5">
          <h3 className="font-bold text-white text-sm flex items-center gap-2">
            <Pencil className="w-4 h-4 text-amber-400" />
            <span>修改訓練場次資訊</span>
          </h3>
          <button
            type="button"
            onClick={() => setShowEditSessionModal(false)}
            className="text-gray-400 hover:text-white p-1 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-3 text-xs">
          <div>
            <label className="text-gray-300 font-bold block mb-1">自訂訓練標題</label>
            <input
              type="text"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              placeholder="例: 11/19 (背) - 三健客 - 第 14 次"
              className="w-full bg-[#181b26] border border-[#262b3d] text-white text-xs rounded-xl p-2.5 outline-none focus:border-amber-400 font-bold"
            />
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="text-gray-300 font-bold block mb-1">訓練日期</label>
              <input
                type="date"
                value={editDate}
                onChange={(e) => setEditDate(e.target.value)}
                className="w-full min-w-0 max-w-full bg-[#181b26] border border-[#262b3d] text-white text-xs rounded-xl p-2 outline-none focus:border-amber-400"
              />
            </div>
            <div>
              <label className="text-gray-300 font-bold block mb-1">當月場次 (第幾次)</label>
              <div className="w-full bg-[#181b26]/60 border border-[#262b3d] text-gray-300 text-xs rounded-xl p-2 font-bold text-center select-none">
                {editTargetMuscle === "游泳" || editTargetMuscle === "有氧"
                  ? `${editTargetMuscle}場次 (不計入重訓)`
                  : `依日期自動排序：第 ${computedMonthlyIndex ?? editMonthlyIndex} 次`}
              </div>
            </div>
          </div>

          <div>
            <label className="text-gray-300 font-bold block mb-1">訓練部位</label>
            <div className="grid grid-cols-3 sm:grid-cols-6 gap-1">
              {["胸", "背", "腿", "肩", "游泳", "有氧"].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setEditTargetMuscle(m)}
                  className={`py-1.5 rounded-lg text-xs font-bold border transition-all cursor-pointer ${
                    editTargetMuscle === m
                      ? "bg-amber-500 text-black border-amber-400 font-black shadow-sm"
                      : "bg-[#181b26] text-gray-400 border-[#262b3d]"
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label className="text-gray-300 font-bold block mb-1">訓練場地</label>
            <div className="grid grid-cols-2 gap-1.5 mb-1.5">
              {LOCATION_OPTIONS.map((loc) => (
                <button
                  key={loc}
                  type="button"
                  onClick={() => setEditLocation(loc)}
                  className={`py-1.5 px-2 rounded-lg text-xs font-bold border transition-all truncate text-center cursor-pointer ${
                    editLocation === loc
                      ? "bg-emerald-500 text-black border-emerald-400 font-black"
                      : "bg-[#181b26] text-gray-400 border-[#262b3d]"
                  }`}
                >
                  {loc}
                </button>
              ))}
            </div>
            <input
              type="text"
              value={editLocation}
              onChange={(e) => setEditLocation(e.target.value)}
              placeholder="自訂場地名稱..."
              className="w-full bg-[#181b26] border border-[#262b3d] text-white text-xs rounded-xl p-2 outline-none focus:border-amber-400"
            />
          </div>
        </div>

        <div className="pt-2 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowEditSessionModal(false)}
            className="flex-1 bg-[#181b26] text-gray-400 py-2.5 rounded-xl text-xs font-bold hover:bg-[#202533] cursor-pointer"
          >
            取消
          </button>
          <button
            type="button"
            onClick={handleSaveSessionDetails}
            className="flex-1 bg-amber-500 hover:bg-amber-400 text-black py-2.5 rounded-xl text-xs font-black shadow-lg cursor-pointer active:scale-95 transition-all"
          >
            儲存修改
          </button>
        </div>
      </div>
    </div>
  );
}
