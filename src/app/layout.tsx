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
  description: "專業力量訓練離線記錄 App，支援漸進式超負荷、休補暫停與歷史對比",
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

          {/* 全域背景自動雲端雙向同步 (開 App、回頁面、網路重連均自動同步) */}
          <AutoSyncManager />

          {/* 底部導航 Bar (具備動態當前頁面高光與 iOS Safe Area 防遮擋) */}
          <BottomNav />
        </AuthGuard>

        {/* 自動註冊 Service Worker 實現完整 PWA 離線快取 */}
        <script
          dangerouslySetInnerHTML={{
            __html: `
              if ('serviceWorker' in navigator) {
                window.addEventListener('load', function() {
                  if (navigator.serviceWorker.controller) {
                    navigator.serviceWorker.addEventListener('controllerchange', function() {
                      // 訓練中不強制重新整理，避免正在輸入的重量／次數消失；下次換頁時自然載入新版
                      if (!window.location.pathname.startsWith('/workout/')) window.location.reload();
                    }, { once: true });
                  }
                  navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then(function(reg) {
                    console.log('Workout PWA Service Worker Registered');
                    void reg.update();
                  }).catch(function(err) {
                    console.warn('Workout PWA Service Worker Failed: ', err);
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
