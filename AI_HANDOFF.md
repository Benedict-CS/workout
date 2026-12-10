# AI 接手紀錄

最後更新：2026-12-10（Asia/Taipei）

## 本次已完成

### 分析圖表寬度

- 使用者回報分析圖表太窄、沒有填滿卡片。
- 截圖確認 SVG viewport 實際填滿卡片，但固定高度搭配 SVG 預設 `preserveAspectRatio="xMidYMid meet"`，令 500-unit viewBox 內容在寬卡片內置中，左右留白。單純加 `width="100%"` 和 `min-w-0`（commit `d405823`）不足以解決圖形內容的 letterbox。
- 根因修正：三種 SVG 圖表均設 `preserveAspectRatio="none"`，讓繪圖內容填滿寬高；x 軸是等距分類軸，觸控索引仍以 SVG viewport 的 clientX 比例映射。
- 根因修正 commit：`5072ded`（`fix analytics SVG letterboxing`），已推送 `master` 並部署。
- Vercel deployment：`dpl_BWCgryokHYrc5KwSyEwFxuxFuqj2`，`READY`，production target。
- Production alias：<https://workout.benedicttiong.site>

### 分析頁統計

- `src/app/analytics/page.tsx`：分析頁的有效場次排除已刪除與 `in_progress` 草稿。
- 分析組數現在必須屬於有效場次，另外仍排除已刪除組、未完成組、熱身／激發組及非正重量。這避免孤立組數或草稿組數進入三項 PR 與月趨勢。
- 加入載入請求序號，忽略較舊的重疊請求結果，避免舊快照覆蓋較新資料。
- 已有分析資料但更新失敗時顯示提示與重試按鈕；第一次載入失敗仍顯示錯誤與重試介面。

### PWA 與快取

- `public/sw.js`：App Shell 快取版本由 `workout-pwa-v20` 更新至 `v21`；靜態資源快取由 `workout-static-v1` 更新至 `v2`。
- 預快取改成逐項 fetch，單一路徑失敗不再令整批 `cache.addAll()` 失敗。
- 只快取 HTML 導覽、Next 靜態檔及圖示；API、RSC、其他資料請求不由 Service Worker 快取，避免舊快照與伺服器元件回應混入離線快取。
- 啟用新版 Worker 時清除舊版 Workout 快取，離線導覽先找原路徑快取，沒有時退回首頁 Shell。
- `src/app/layout.tsx`：註冊時使用 `updateViaCache: 'none'` 並呼叫 `reg.update()`；已受舊 Worker 控制的頁面在控制器切換後重新載入。
- `next.config.ts`：`/sw.js` 設為 `no-cache, no-store, must-revalidate`，讓瀏覽器能取得新版 Worker。

### RWD 檢視範圍

- 檢視分析頁卡片斷點、SVG 圖表容器、觸控操作與全域安全區／窄螢幕樣式。現有圖表以 `w-full` 和 SVG `viewBox` 適應容器，分析卡片有手機斷點配置；本次未發現需新增固定寬度修補的項目，因此沒有改分析頁 RWD 樣式。
- 尚未在實體 iOS／Android 裝置或瀏覽器模擬器做人工視覺驗收。若使用者回報特定尺寸溢出，請以實際截圖／viewport 重現後再修改。

## 驗證與部署

- `npm run lint`：通過。
- `npm run build`：通過（Next.js 16.3.4 production build 與 TypeScript）。
- `node --check public/sw.js`：通過。
- `git diff --check`：通過。
- 修正程式碼 commit：`c264e36`（`fix analytics stats and PWA caching`），已推送 `master`。
- Vercel deployment：`dpl_2fo1V82TYizszYGehvH5TmGcvicP`，`READY`，production target。
- Production alias：<https://workout.benedicttiong.site>
- Deployment URL：<https://workout-ckj0tpvys-spinnedict.vercel.app>

## 接手注意事項／已知坑

1. Vercel deployment 啟用了 `vercel_authentication` 保護。匿名 `curl` 回應 `302` 到 Vercel SSO，這代表有保護，不代表部署失敗。部署是否完成以 `npx vercel inspect <deployment-url>` 的 `status: Ready` 為準。不要為了匿名測試而關閉 SSO。
2. 本次用 `npx vercel curl` 嘗試在保護下驗證部署時，CLI 自動為專案建立一組 Automation Protection Bypass secret。CLI 回報該密鑰會保留在專案設定；`npx vercel project protection workout --json` 顯示 `protectionBypass.enabled: true`、`count: 1`。密鑰值沒有記錄在本文件，也不要把它寫進 Git。若不需要此自動化繞過，請由有權限的人在 Vercel 專案 Deployment Protection 中撤銷該 secret；不要停用整體 SSO。
3. `AGENTS.md` 要求編輯 Next.js 程式前先閱讀此安裝版本文件；此任務讀過 `node_modules/next/dist/docs/01-app/02-guides/progressive-web-apps.md`。不要以線上最新版慣例替代目前安裝版本文件。
4. `WORKOUT_RULES.md`、`WORKOUT_DEV_GUIDELINES.md`、README 與舊 `WORKOUT_CHANGELOG.md` 有不同時期的架構／資料儲存描述。修改前先看目前 `src/lib/db/cloud.ts`、API 與最近 commit，並確認使用者當下要求；文件中的 Dexie／Cloud-only 描述不能直接視為同時有效的事實。
5. 資料分析時應以有效 session ID 篩選組數。雲端 endpoint 對 session 與 sets 分表查詢；只過濾 `set.deleted_at` 不足以排除已刪場次的組數。

## 後續建議

- 撤銷不需要的 Vercel Automation Protection Bypass secret（保留 SSO 保護）。
- 如需確認 PWA 離線和更新流程，使用登入後的實際瀏覽器驗收：安裝／重開、離線導覽、重新連線取得新版 Worker；不要只以匿名 HTTP 回應判斷。
- 目前沒有新增自動化分析頁或 Service Worker 測試；本次驗證只包含上述 lint、production build、語法及 diff 檢查。
