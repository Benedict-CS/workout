import Link from "next/link";
import { AlertTriangle } from "lucide-react";

// 訓練頁尚無內容可顯示時的整頁狀態：載入中 / 雲端載入失敗 / 找不到場次
export function WorkoutLoadingScreen() {
  return (
    <div className="flex flex-col items-center justify-center min-h-[50vh] text-gray-400 gap-2">
      <div className="w-8 h-8 border-4 border-emerald-500 border-t-transparent rounded-full animate-spin" />
      <span className="text-xs">正在載入訓練紀錄...</span>
    </div>
  );
}

export function WorkoutLoadErrorScreen({ message }: { message: string }) {
  return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] space-y-4 px-4 text-center">
      <div className="w-12 h-12 rounded-2xl bg-red-500/15 border border-red-500/30 flex items-center justify-center text-red-400">
        <AlertTriangle className="w-6 h-6" />
      </div>
      <div className="space-y-1">
        <h3 className="font-black text-white text-base">雲端載入失敗</h3>
        <p className="text-xs text-gray-400 max-w-xs">{message}</p>
      </div>
      <div className="flex items-center gap-2 pt-2">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black rounded-xl text-xs font-black cursor-pointer"
        >
          重新載入
        </button>
        <Link
          href="/"
          className="px-4 py-2 bg-[#181b26] hover:bg-[#202533] border border-[#262b3d] text-white rounded-xl text-xs font-bold"
        >
          返回首頁
        </Link>
      </div>
    </div>
  );
}

export function WorkoutNotFoundScreen() {
  return (
    <div className="flex flex-col items-center justify-center min-h-[60vh] space-y-4 px-4 text-center">
      <div className="w-12 h-12 rounded-2xl bg-[#181b26] border border-[#262b3d] flex items-center justify-center text-amber-400">
        <AlertTriangle className="w-6 h-6" />
      </div>
      <div className="space-y-1">
        <h3 className="font-black text-white text-base">未找到此場訓練紀錄</h3>
        <p className="text-xs text-gray-400 max-w-xs">
          訓練可能已移轉、已刪除或尚未從雲端同步
        </p>
      </div>
      <div className="flex items-center gap-2 pt-2">
        <button
          type="button"
          onClick={() => window.location.reload()}
          className="px-4 py-2 bg-[#181b26] hover:bg-[#202533] border border-[#262b3d] text-white rounded-xl text-xs font-bold cursor-pointer"
        >
          重新整理
        </button>
        <Link
          href="/"
          className="px-4 py-2 bg-emerald-500 hover:bg-emerald-400 text-black rounded-xl text-xs font-black"
        >
          返回訓練首頁
        </Link>
      </div>
    </div>
  );
}
