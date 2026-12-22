import Link from "next/link";
import { Home } from "lucide-react";

export default function NotFound() {
  return (
    <div className="min-h-[60vh] flex flex-col items-center justify-center p-6 text-center space-y-4 max-w-md mx-auto">
      <div className="space-y-1.5">
        <h1 className="text-lg font-bold text-white">找不到這個頁面</h1>
        <p className="text-sm text-gray-400">網址可能有誤，或頁面已移除。</p>
      </div>
      <Link
        href="/"
        className="px-4 min-h-11 bg-emerald-500 hover:bg-emerald-400 text-black font-black rounded-xl text-sm transition-all flex items-center gap-1.5 active:scale-95"
      >
        <Home className="w-4 h-4" />
        <span>返回首頁</span>
      </Link>
    </div>
  );
}
