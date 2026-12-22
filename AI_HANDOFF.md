# AI 接手紀錄

最後更新：2026-12-23（Asia/Taipei）

> ⚠️ 2026-12-15 已用 `git filter-repo` 改寫整個 git 歷史（移除曾外洩的舊登入密碼字串）並 force push `master`。
> 2026-12-15 以前的 commit 編號全部改變；本文件中的編號已更新為改寫後的新編號。
> 其他電腦上的舊 clone 請重新 clone，或執行 `git fetch && git reset --hard origin/master`。

## 2026-12-23 首頁、導覽、PWA

- 首頁：進行中的訓練移到最上方；沒有進行中訓練時，本週卡片顯示「最近一次」與「開始訓練」。跨日／跨月切回 App 會更新本週與當月。操作提示固定在畫面下方。
- 導覽：只有正在看「進行中那場」才顯示「訓練中」；翻閱舊訓練時中間按鈕仍可繼續或開新訓練。`useActiveSessionId` 由頂部與底部共用。
- 頂部狀態改為真實同步結果（`src/lib/sync-status.ts`），失敗時顯示「未同步」並可點擊重試。
- 登出：伺服器未確認時維持登入並提示（原本會假裝登出，重新整理又自動登入）。
- Service Worker v25：安全更新、弱訊號逾時、保留最近訓練頁、清理舊靜態檔。規則見 `WORKOUT_RULES.md` 第 9 節。
- 已用桌面 Chrome（含斷網）以假資料驗證；尚未在實體 iPhone 驗收。

## 2026-12-15 已完成

### 帳號安全

- 登入帳密只從環境變數 `WORKOUT_USERNAME`／`WORKOUT_PASSWORD` 讀取（Vercel Production／Preview 已設定；本機放 `.env.local`）。程式碼與文件中不再有帳密，環境變數未設定時伺服器一律拒絕登入。commit `7db5136`。
- 帳密比對改為定長雜湊後 constant-time 比較；錯誤訊息不再區分帳號錯或密碼錯。
- 登入失敗鎖定（`src/lib/server/loginThrottle.ts`）：同一 IP 15 分鐘內失敗 5 次即鎖 15 分鐘，回傳 429。狀態存在伺服器實例記憶體，只是第二層防護。
- Vercel Firewall 規則 `login-rate-limit`：`POST /api/auth/login` 每 IP 每小時 10 次，超過即 deny。已建立；用 `npx vercel firewall status` 確認是否已發布生效，若仍為草稿需由使用者核准 `npx vercel firewall publish`。
- GitHub repo `Benedict-CS/workout` 為 **public**。絕不可把任何密碼、金鑰寫進程式碼、文件或 commit。

### 資料同步與正確性（commit `48000e5`、`84472fd`）

- `refreshFromCloud`：delta 套用在「回應到達時」的最新快取上，修正背景同步期間新增的組數從畫面消失的問題；等待期間若已登出則改為完整讀取。
- `/api/cloud` POST 一律以伺服器時間覆寫 `updated_at`。原因：delta 同步以 `updated_at` 當浮水印，各裝置時鐘落差超過 60 秒重疊區間時會漏抓。**不要改回使用客戶端時間。**
- delta 同步收到場次狀態變更（進行中 ⇄ 已完成）時，重新推導該場次組數的 `is_completed`。
- 新增訓練：建立途中失敗重按時沿用同一場次 ID 與確定性的組數 ID（`${sessionId}-set-N`），避免重複場次。
- 分析頁訓練次數改與首頁／歷史月曆同口徑（含進行中場次）；PR 與趨勢仍只用已完成場次的已完成組數。
- 三項 PR 判定排除史密斯／啞鈴／高腳杯／機械深蹲與羅馬尼亞／直腿／啞鈴／史密斯硬舉；`getExerciseMaxPR` 排除熱身組。
- 匯出完整 Markdown：同日場次依建立時間排序，排除已刪除場次與未打勾的草稿組；下載改為延遲 revoke object URL（Safari／Firefox）。
- Markdown 匯入（`importParsedMarkdownToCloud`）：年份推斷（月份標題可寫 `# 2026 年 12 月份`，否則依 12→1 月判斷跨年，並以最後一筆日期不晚於今天推算）；跳過雲端已存在的同一場訓練；不覆寫既有動作設定；解析器流水號 `ex-N` 改配唯一 ID；雲端已有三項紀錄時不覆蓋。
- 動作庫：同名重複動作合併時保留其歷史組數統計。
- 訓練備註：儲存請求依序排隊，避免失焦與快捷標籤兩次儲存互相覆蓋。

### 驗證

- `npx tsc --noEmit`、`npx eslint src`、`npx tsx src/lib/workout-blocks.test.ts`（含新案例：三項變體、匯出排序、匯入年份推斷）、`npm run build` 全部通過。
- 正式站登入以 curl 實測：正確密碼 200、錯誤密碼 401。

## 2026-12-10 紀錄


### 分析圖表寬度

- 使用者回報分析圖表太窄、沒有填滿卡片。
- 截圖確認 SVG viewport 實際填滿卡片，但固定高度搭配 SVG 預設 `preserveAspectRatio="xMidYMid meet"`，令 500-unit viewBox 內容在寬卡片內置中，左右留白。單純加 `width="100%"` 和 `min-w-0`（commit `8b44cff`）不足以解決圖形內容的 letterbox。
- 根因修正：三種 SVG 圖表均設 `preserveAspectRatio="none"`，讓繪圖內容填滿寬高；x 軸是等距分類軸，觸控索引仍以 SVG viewport 的 clientX 比例映射。
- 根因修正 commit：`65f695b`（`fix analytics SVG letterboxing`），已推送 `master` 並部署。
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
- 修正程式碼 commit：`99f38c9`（`fix analytics stats and PWA caching`），已推送 `master`。
- Vercel deployment：`dpl_2fo1V82TYizszYGehvH5TmGcvicP`，`READY`，production target。
- Production alias：<https://workout.benedicttiong.site>
- Deployment URL：<https://workout-ckj0tpvys-spinnedict.vercel.app>

## 接手注意事項／已知坑

1. Vercel deployment 啟用了 `vercel_authentication` 保護。匿名 `curl` 回應 `302` 到 Vercel SSO，這代表有保護，不代表部署失敗。部署是否完成以 `npx vercel inspect <deployment-url>` 的 `status: Ready` 為準。不要為了匿名測試而關閉 SSO。
2. 本次用 `npx vercel curl` 嘗試在保護下驗證部署時，CLI 自動為專案建立一組 Automation Protection Bypass secret。CLI 回報該密鑰會保留在專案設定；`npx vercel project protection workout --json` 顯示 `protectionBypass.enabled: true`、`count: 1`。密鑰值沒有記錄在本文件，也不要把它寫進 Git。若不需要此自動化繞過，請由有權限的人在 Vercel 專案 Deployment Protection 中撤銷該 secret；不要停用整體 SSO。
3. `AGENTS.md` 要求編輯 Next.js 程式前先閱讀此安裝版本文件；此任務讀過 `node_modules/next/dist/docs/01-app/02-guides/progressive-web-apps.md`。不要以線上最新版慣例替代目前安裝版本文件。
4. `WORKOUT_RULES.md`（已合併原 WORKOUT_DEV_GUIDELINES.md）、README 與舊 `WORKOUT_CHANGELOG.md` 有不同時期的架構／資料儲存描述。修改前先看目前 `src/lib/db/cloud.ts`、API 與最近 commit，並確認使用者當下要求；文件中的 Dexie／Cloud-only 描述不能直接視為同時有效的事實。
5. 資料分析時應以有效 session ID 篩選組數。雲端 endpoint 對 session 與 sets 分表查詢；只過濾 `set.deleted_at` 不足以排除已刪場次的組數。

## 後續建議

- 撤銷不需要的 Vercel Automation Protection Bypass secret（保留 SSO 保護）。（2026-12-15 仍未處理）
- 確認 Vercel Firewall 規則 `login-rate-limit` 已發布生效。
- 如需確認 PWA 離線和更新流程，使用登入後的實際瀏覽器驗收：安裝／重開、離線導覽、重新連線取得新版 Worker；不要只以匿名 HTTP 回應判斷。
- 目前沒有新增自動化分析頁或 Service Worker 測試；本次驗證只包含上述 lint、production build、語法及 diff 檢查。
