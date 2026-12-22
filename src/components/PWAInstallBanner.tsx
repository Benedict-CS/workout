"use client";

import { useEffect, useState } from "react";
import { Download, X } from "lucide-react";

export function PWAInstallBanner() {
  const [deferredPrompt, setDeferredPrompt] = useState<any>(null);
  const [isIOS, setIsIOS] = useState(false);
  const [isStandalone, setIsStandalone] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    // 檢查是否已在獨立 App 模式下運行
    if (typeof window !== "undefined") {
      const isApp =
        window.matchMedia("(display-mode: standalone)").matches ||
        (window.navigator as any).standalone === true;
      setIsStandalone(isApp);

      const ua = window.navigator.userAgent;
      // iPadOS 的 Safari 會自稱 Mac，用觸控點數分辨
      const isApple =
        /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
      setIsIOS(isApple);

      try {
        if (localStorage.getItem("workout_pwa_dismissed")) setDismissed(true);
      } catch {}

      // 安裝事件常在登入驗證完成前就觸發，由 layout 先保存下來
      const early = (window as any).__workoutInstallPrompt;
      if (early) setDeferredPrompt(early);

      const handleBeforeInstall = (e: Event) => {
        e.preventDefault();
        setDeferredPrompt(e);
      };

      const handleInstalled = () => setDismissed(true);

      window.addEventListener("beforeinstallprompt", handleBeforeInstall);
      window.addEventListener("appinstalled", handleInstalled);
      return () => {
        window.removeEventListener("appinstalled", handleInstalled);
        window.removeEventListener("beforeinstallprompt", handleBeforeInstall);
      };
    }
  }, []);

  if (isStandalone || dismissed) {
    return null;
  }

  // 如果不是 iOS 且沒有拿到 install prompt，先隱藏
  if (!deferredPrompt && !isIOS) {
    return null;
  }

  async function handleInstallClick() {
    if (deferredPrompt) {
      deferredPrompt.prompt();
      const choiceResult = await deferredPrompt.userChoice;
      if (choiceResult.outcome === "accepted") {
        setDismissed(true);
      }
      setDeferredPrompt(null);
      (window as any).__workoutInstallPrompt = null;
    }
  }

  function handleDismiss() {
    setDismissed(true);
    try {
      localStorage.setItem("workout_pwa_dismissed", "true");
    } catch {}
  }

  return (
    <div className="bg-gradient-to-r from-emerald-950/90 to-[#12141c] border border-emerald-500/40 rounded-2xl p-3 flex items-center justify-between gap-2.5 text-xs">
      <div className="flex items-center gap-2.5 min-w-0 flex-1">
        <div className="p-2 bg-emerald-500/20 text-emerald-400 rounded-xl shrink-0">
          <Download className="w-4 h-4 stroke-[2.5]" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="font-bold text-white text-[13px] leading-tight">安裝 Workout 到手機主畫面</div>
          <div className="text-xs text-gray-300 mt-1 leading-snug break-words">
            {isIOS
              ? "在 Safari 點「分享」→「加入主畫面」"
              : "全螢幕開啟，訊號不好也能快速啟動"}
          </div>
        </div>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {!isIOS && deferredPrompt && (
          <button
            type="button"
            onClick={handleInstallClick}
            className="px-4 min-h-11 bg-emerald-500 hover:bg-emerald-400 text-black font-black rounded-xl text-xs shadow transition-all active:scale-95"
          >
            安裝
          </button>
        )}
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="不再顯示安裝提示"
          className="w-11 h-11 flex items-center justify-center text-gray-400 hover:text-white rounded-lg active:scale-95"
          title="不再顯示"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
}
