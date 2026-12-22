import type { Metadata, Viewport } from "next";
import "./globals.css";
import Link from "next/link";
import { Dumbbell } from "lucide-react";
import { GlobalRestTimer } from "@/components/GlobalRestTimer";
import { AutoSyncManager } from "@/components/AutoSyncManager";
import { BottomNav } from "@/components/BottomNav";
import { HeaderNavStatus } from "@/components/HeaderNavStatus";
import { AuthGuard } from "@/components/AuthGuard";

export const metadata: Metadata = {
  title: "Workout - 力量訓練日誌",
  description: "個人力量訓練日誌：快速記組、組間休息計時與歷史對比",
  manifest: "/manifest.json",
  icons: {
    icon: "/icons/favicon-32.png",
    apple: "/icons/apple-touch-icon.png",
  },
  appleWebApp: {
    capable: true,
    statusBarStyle: "black-translucent",
    title: "Workout",
  },
};

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
  themeColor: "#090a0f",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="zh-TW">
      <body className="antialiased bg-[#090a0f] text-gray-100 min-h-screen min-h-[100dvh]">
        <AuthGuard>
          {/* 頂部導航列 (支援 iOS PWA 瀏海與動態島安全區) */}
          <header className="sticky top-0 z-40 bg-[#090a0f]/85 backdrop-blur-md border-b border-[#262b3d]/60 px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3">
            <div className="max-w-4xl lg:max-w-6xl mx-auto flex items-center justify-between gap-2">
              <Link
                href="/"
                className="flex items-center gap-2 font-black tracking-wider text-xl text-emerald-400 active:scale-95 transition-transform shrink-0"
              >
                <Dumbbell className="w-6 h-6" />
                <span>WORKOUT</span>
              </Link>
              <HeaderNavStatus />
            </div>
          </header>

          {/* 主要內容區 (含底部導航與 Safe Area 防遮擋，支援手機與平板自適應寬度) */}
          <main className="max-w-4xl lg:max-w-6xl mx-auto px-3.5 sm:px-6 py-3.5 pb-[calc(6rem+env(safe-area-inset-bottom,0px))]">{children}</main>

          {/* 全域浮動休息計時器 (跨頁面持續顯示與一鍵跳回) */}
          <GlobalRestTimer />

          {/* 開 App、切回視窗、網路恢復時刷新雲端資料 */}
          <AutoSyncManager />

          {/* 底部導航 Bar (具備動態當前頁面高光與 iOS Safe Area 防遮擋) */}
          <BottomNav />
        </AuthGuard>

        {/* 自動註冊 Service Worker 實現完整 PWA 離線快取 */}
        <script
          dangerouslySetInnerHTML={{
            __html: `
              // 安裝提示常在 React 啟動前觸發，先存起來給安裝橫幅使用
              window.addEventListener('beforeinstallprompt', function(e) {
                e.preventDefault();
                window.__workoutInstallPrompt = e;
              });
              if ('serviceWorker' in navigator) {
                window.addEventListener('load', function() {
                  var UPDATE_CHECK_MS = 60 * 60 * 1000;
                  var lastCheck = Date.now();
                  var updated = false;
                  // 正在訓練、輸入文字或開著彈窗時不重新整理，避免未儲存的內容消失
                  function isBusy() {
                    var el = document.activeElement;
                    return window.location.pathname.startsWith('/workout/') ||
                      (el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) ||
                      !!document.querySelector('[role="dialog"], [aria-busy="true"], .fixed.inset-0');
                  }
                  function applyUpdate() {
                    if (updated && !isBusy()) { updated = false; window.location.reload(); }
                  }
                  if (navigator.serviceWorker.controller) {
                    navigator.serviceWorker.addEventListener('controllerchange', function() {
                      updated = true;
                      applyUpdate();
                    });
                  }
                  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(function(reg) {
                    reg.update().catch(function() {});
                    document.addEventListener('visibilitychange', function() {
                      // 忙碌時延後的更新，等使用者離開 App 時再套用
                      if (document.visibilityState === 'hidden') { applyUpdate(); return; }
                      // 主畫面 App 常駐數天不會重新載入：切回來時最多每小時檢查一次新版
                      if (navigator.onLine && Date.now() - lastCheck > UPDATE_CHECK_MS) {
                        lastCheck = Date.now();
                        reg.update().catch(function() {});
                      }
                    });
                  }).catch(function(err) {
                    console.warn('Service Worker registration failed:', err);
                  });
                });
              }
            `,
          }}
        />
      </body>
    </html>
  );
}
