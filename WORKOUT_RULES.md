# WORKOUT 專案核心設計決策與開發規範（唯一權威文件）

> ⚠️ 所有接手維護、開發或修改此專案的 AI 助理（Claude、Gemini、Copilot、Cursor、ChatGPT 等），在進行任何功能修改與 UI 重構前，必須先讀完並遵守本文件。
> `AGENTS.md`、`CLAUDE.md`、`GEMINI.md` 只是指向本文件的薄指標檔，規則一律只寫在這裡，不要在別處重複。
> 歷史變更請看 `WORKOUT_CHANGELOG.md`（保留原樣，其中的 Dexie／Local-First 描述是舊時代紀錄，不代表現況）；近期接手進度與已知坑請看 `AI_HANDOFF.md`。
> 若本文件與程式碼衝突，以目前程式碼（`src/lib/db/cloud.ts`、`src/app/api/`）與使用者當下要求為準，並回頭修正本文件。

---

## 0. 開發前置

- Next.js 為 16.x，與舊版慣例有差異：改程式前先讀 `node_modules/next/dist/docs/` 對應文件，不要以線上最新版或記憶中的慣例替代（`AGENTS.md` 內有 `next dev` 自動維護的區塊，勿手動刪除）。
- ESLint 9 Flat Config（`eslint.config.mjs`），相容 Next.js 16 Turbopack 與 React 19。
- 不要在 React state setter 內部執行非同步副作用；非同步資料拉取統一由頂層 `load()` 協調。
- 改動後檢查 `git status` 與 `git diff`，確保改動純淨精準。

## 1. UI/UX 鐵律

- **嚴禁私自添加使用者沒要求的增減晶片或推測指標**：
  - 「修改組數彈窗」保留重量 `[−2.5] [−1] [+1] [+2.5]` 與次數 `[−1] [+1]`（使用者 2026-12-24 確認有在用，不要拿掉），不再加其他數值；「紀錄組數面板」不要加重量調節按鈕。
  - 不要在紀錄面板顯示推估 1RM（如 `⚡ 預估 1RM ≈ … kg (Epley)`）。（動作庫頁目前有顯示估算 1RM，屬既有功能，不在此限。）
  - 使用者追求**極簡、安靜、直覺、純粹**的記錄體驗，不塞花俏功能。
  - 奧運槓槓片計算器等輔助小工具必須預設收起，不可干擾主要輸入區域。
- **視覺調色盤**（參考 Colorist AI 記帳 App 的簡約淺色哲學）：
  - 核心淺冷灰：`#F1F5F9`、`#E2E8F0`、`#CBD5E0`、`#A0AEC0`
  - 點綴色：天空藍 `#63B3ED`、薄荷綠 `#B2F5EA` / `#10B981`、暖色 `#FFD54F` / `#F59E0B`
  - 追求高對比、不花俏、留白舒適、數據直觀。
- **設定頁精簡**：不放「預設組間休息時間」、「本機離線數據狀態」、「雲端同步」區塊。

## 2. 休息計時器（Rest Timer）

- **❌ 絕不使用全螢幕蓋板**：訓練中使用者需隨時滑動、記錄、修改，全螢幕會打斷操作。
- **✅ 一律使用大字 HUD Bar**（`src/components/RestTimerHud.tsx`）：
  - 倒數字體 `text-3xl sm:text-4xl font-mono font-black text-amber-300 drop-shadow`，黑底金色等寬發光，手機立在地上或槓鈴片旁（1~3 公尺）也一眼可讀。
  - 懸浮於底部導覽列上方（`bottom-[calc(6rem+env(safe-area-inset-bottom,0px))]`），高約 48px，單行不折行；下一組若被蓋住，頁面自動往上捲到剛好露出；上方動作卡片、組數、打勾按鈕 100% 可操作。
  - 一啟動就直接顯示大字 Bar，不做縮小／展開切換模式。
  - 微調按鈕對稱：只有 **`-30` 與 `+30`**（不要 `+60`）。
  - 歸零時切換為翡翠綠高亮「休息結束！出擊下一組保持節奏 💪」＋「開始下一組」按鈕，點擊即關閉；搭配 Web Audio 雙音叮咚與原生震動（`navigator.vibrate`）。
- **打勾完成一組／新增一組後：直接自動開始休息倒數**，秒數依動作決定（`workout-utils.ts`）：孤立／小肌群 90 秒、大重量複合動作 180 秒、其餘 150 秒（目前程式行為；若已有計時中則不重啟）。不再跳出需要再點一次的「開始休息」提示氣泡，也沒有 `60s` 按鈕。（舊規範曾寫「提示氣泡永久停留、需點擊才開始」，已被現行程式取代。）
- **時間紀錄**（`src/lib/set-timing.ts`）：現場打勾時自動在 `feedback` 加上 `at:<epoch 秒>`（完成時間）與 `rest:<秒>`（計時器設定秒數，含 ±30；提早結束為實際秒數）；場次按「完成訓練」時在 notes JSON 存 `ended_at`。取消打勾會清掉；勾錯後重勾仍是同一段休息，倒數未完就打勾時剩餘秒數算給下一組。補登過去日期、「全部標記為已完成」不記時間。
  - 畫面：組數下方小字「間隔 3:10（計時 3:00）」、動作標頭「平均間隔」、頁首與首頁／歷史卡片「19:05–20:20 · 75 分」、首頁展開明細「間隔 3:10」。間隔＝與上一次打勾相差的時間（含做這一組），換動作的第一組不算，少於 20 秒（補勾）或超過 60 分不顯示，超過 10 分（等器材）不列入平均。僅供參考，不做提醒。

## 3. 資料架構：全雲端單一來源（NO Local DB）

- **嚴禁任何本地資料庫（IndexedDB / Dexie）、Local-First、離線雙軌或背景游標同步設計**。訓練場次、組數、動作庫、三項、體重、InBody **一律直接讀寫雲端 Supabase**（公開入口 `src/lib/db/cloud.ts`，實作分在同目錄的 `cloud-*.ts`，經 `/api/cloud`；一律從 `cloud.ts` import），確保手機與電腦永遠一致。
- 歷史根因：早期「Dexie 本地優先 + 遊標雙向同步」因外鍵衝突靜默失敗、5 分鐘同步冷卻、體重／InBody 僅存本地，導致裝置資料長期不一致甚至缺失。
- 精準單筆／單批寫入，不做無謂全庫重拉：單組操作直接 upsert 該筆（~300 bytes）並更新記憶體狀態；僅在開啟 App、切回視窗、恢復連線時刷新雲端快照（`refreshFromCloud` delta）。
- **Supabase PostgREST 1000 筆上限**：單一查詢可能超過 1000 筆時必須用 `.range(offset, offset + batchSize - 1)` 全量分頁，不可用 `.limit(5000)`（會被截在 1000 筆導致漏歷史組數）。
- `/api/cloud` POST 一律以**伺服器時間**覆寫 `updated_at`（delta 同步以其為浮水印，客戶端時鐘落差會漏抓）。**不要改回使用客戶端時間。**
- 讀取：有快取時換頁最多等網路 5 秒，之後先顯示快取、請求在背景完成並通知畫面；連線失敗後 15 秒內不重試（不輪詢）。寫入不可因逾時判定成敗，只有第一次嘗試卡住 20 秒會中斷重送。
- 已完成場次取消打勾的組數在 `feedback` 寫入 `not_done`；沒有標記的舊資料在已完成場次一律視為已做。
- 資料分析必須以有效 session ID 篩選組數：雲端 session 與 sets 分表查詢，只過濾 `set.deleted_at` 不足以排除已刪場次的組數。
- 說明：`src/lib/db/schema.ts`、`seed.ts`、`crud.ts` 與 `cloud-legacy-migration.ts` 內的一次性 `migrateLocalDexieToCloudOnce` 為舊版遺留／搬遷用途，不得擴充成新的本地資料層。

## 4. 資料真實性與 PR 基準

- **個人三項 PR 基準（鎖定）**：基準體重 `63.6 kg`；臥推 `60 kg (x5)`＝`0.94x`；深蹲 `90 kg (x8)`＝`1.42x`；硬舉 `90 kg (x2)`＝`1.42x`；三項總和 `240 kg`＝`3.77x`。次數以簡潔括號 `(x數字)` 標記，不加「(多下實測)」或任何免責備註。
- **三項 PR 判定**排除史密斯／啞鈴／高腳杯／機械深蹲與羅馬尼亞／直腿／啞鈴／史密斯硬舉；`getExerciseMaxPR` 排除熱身組。
- **Canonical ID 強制合併**（歷史別名載入與同步時必須 100% 自動合併，不得出現組數分裂）：
  - 槓鈴臥推 `ex-bench`（歷史 170 組，PR 60kg x5）；別名 `ex-bench-press`
  - 啞鈴平臥推 `ex-db-bench`（歷史 39 組，PR 27.5kg x5）；別名 `ex-flat-dumbbell`
  - 啞鈴上斜臥推 `ex-db-incline-bench`（歷史 167 組，PR 25kg x8）；別名 `ex-incline-dumbbell`
  - （組數為當時快照，僅供對帳參考。）
- **游泳（`ex-swim`）**：有氧專項，資料庫組數為 dummy 紀錄。嚴禁顯示「PR: 1 下 (自重)」；顯示為「完成 X 場泳訓」，標籤「專項有氧心肺訓練」。
- **反向輔助機器（`assisted_inverse`，如輔助雙槓臂屈伸機、輔助引體向上機）**：配重代表輔助減重（越輕越強）。嚴禁顯示「歷史最佳 PR: 20 kg」；須顯示「輔助配重: 20 kg × 8 下」並帶紫色「輔助減重」標記。
- **大重量機器實測（如腿推機 150 kg）**：附註日期與地點，如 `150 kg × 8 下 (07/04 交大健身房)`。
- **InBody 量測時機**：上午 10:00 前（08:xx、09:xx）判定為「早晨空腹（未吃早餐）」。
- **坐姿划船機分兩種握距**：`ex-seated-row-wide`（寬握，上背／菱形肌／斜方肌）與 `ex-seated-row-close`（窄握，背闊肌），各自獨立記錄；尊重實際組數（3+3、4+4 或任意），**嚴禁**把寬握第 4 組以後強行覆寫成窄握；只對未拆分的舊 ID `ex-seated-row` 做相容轉換。
- **重量封頂防呆**：若某正式組重量比上一組降低（如 30kg → 25kg），後續組的建議重量同步降為該重量，避免後續組無意超過前一組（熱身組除外）。
- **健身房地點感知**：不同健身房（交大健身房 vs 三健客）機器阻力差異大；帶入歷史幽靈組（Ghost Sets）或歷史最高紀錄時，必須優先配對**當前場次同地點**的歷史數據。
- 同名重複動作合併時保留其歷史組數統計。

## 5. 資料安全與防誤刪

- **退出訓練對話框**：「保留為進行中草稿（稍後繼續）」永遠置頂作為預設推薦；「放棄並刪除本次訓練」為次要選項，且**必須通過 `window.confirm` 二次確認**。（根因：2025/11/19、11/20 紀錄曾因預設「放棄並刪除」被誤觸，將場次與組數標記 `deleted_at` 而看似消失；已用遠端腳本把 `deleted_at` 還原為 `null`，11/19 背 23 組、11/20 胸 22 組完整重現。）
- 新增訓練建立途中失敗重按時，沿用同一場次 ID 與確定性組數 ID（`${sessionId}-set-N`），避免重複場次。
- 訓練備註儲存請求依序排隊，避免失焦與快捷標籤兩次儲存互相覆蓋。
- 匯出完整 Markdown：同日場次依建立時間排序，排除已刪除場次與未打勾的草稿組；下載用延遲 revoke object URL（Safari／Firefox）。
- Markdown 匯入（`importParsedMarkdownToCloud`）：年份推斷（月份標題可寫 `# 2026 年 12 月份`，否則依 12→1 月判斷跨年，以最後日期不晚於今天推算）；跳過雲端已存在的同一場訓練；不覆寫既有動作設定；解析器流水號 `ex-N` 改配唯一 ID；雲端已有三項紀錄時不覆蓋。

## 6. 訓練紀錄格式與備註

- **休息暫停組（Rest-Pause）格式**：若子欄位 `mode === "休"` 且重量與主組相同（或未填／0），輸出 `25Kg x10 + 休 + 5`（不重複重量）；重量不同則輸出 `+ 休 + ${weight}Kg x${reps}`。`formatSetRawText`（輸入儲存）、`cleanSetDisplay`（介面渲染）、`formatSessionToMarkdown`（匯出）三處皆以正規表達式把歷史／手動輸入的重複重量正規化。
- **組別型態**：正式組、熱身組、神經激發組（不污染主力組數據）、休息暫停（`60Kg x4 + 休 + 55Kg x5`、`自身體重 x8 + 休 + 2`）、遞減組（`45Kg x8 + 40Kg x4`）、強迫輔助次數（`40Kg x8 + 補2`）；重量模型含槓鈴（總重）、啞鈴（單邊）、機械插銷、自重、輔助（反向配重）。
- **單組備註／感受度**：底部輸入區「💬 當組備註 / 感受度」，快速晶片 `[剛好] [太重] [太輕] [吃力] [力竭] [感受佳] [感受差]`；可在「修改單組」彈窗修改；組列表以 `💬 ${notes}` 徽章顯示。
- **全場狀態備註**：訓練頁頂部「📝 今日訓練備註 / 整體狀態感受度」摺疊卡片，快捷標籤 `[睡眠充足] [睡眠不足] [精神飽滿] [稍感疲勞] [關節良好] [肌肉微痠] [感受度極佳]`；匯出 Markdown 帶入 `> 📝 備註：...`。（儲存目標為雲端 session，非本地 Dexie。）
- 部位分類精簡為 4 大項：胸、背、腿、游泳。預設場館「三健客」（9 月起）；8 月以前為「交大健身房」；游泳為「交大游泳池」。詳見 `WORKOUT_CHANGELOG.md` 第二節。

## 7. 圖表與防崩潰

- **嚴禁使用 Recharts**（React 19 相容性陷阱：Recharts 2.x 綁 `react-is@18`，在 React 19 + Next.js App Router SSR／Hydration 會丟未捕獲例外，整頁崩潰 "This page couldn't load"）。一律用原生 SVG 圖表組件 `src/components/charts/NativeCharts.tsx`。
- `NativeCharts` 的 SVG 一律設 `preserveAspectRatio="none"` 以填滿卡片寬高，避免 letterbox；觸控索引以 SVG viewport 的 clientX 比例映射。
- `/analytics` 路由層級配置 `error.tsx` 邊界，防止未捕獲例外擴散至全域。
- 分析頁統計口徑：訓練次數與首頁／歷史月曆一致（含進行中場次）；PR 與趨勢只用已完成場次的已完成組數，且排除已刪除、熱身／激發組及非正重量；以請求序號忽略較舊的重疊請求結果。
- **嚴格遵守 Rules of Hooks（避免 React Error #310）**：Hook 之前不得有 early return；所有 Hook 無條件置於組件頂層；載入狀態在 JSX 以三元運算符處理；小規模資料過濾用純 JS，不濫用 `useMemo`。
- **防閃爍與無限迴圈**：`AutoSyncManager` 與各頁資料監聽嚴格互斥，避免重複廣播；有資料時直接渲染，不可在重整或點擊時清空跳回 `0` 再跳回原值。

## 8. 帳號安全

- 以 `AuthGuard` 守衛全站。帳密**只**存在 Vercel 環境變數 `WORKOUT_USERNAME` / `WORKOUT_PASSWORD`（本機放 `.env.local`）；**嚴禁**寫進程式碼、文件或 commit；環境變數未設定時伺服器一律拒絕登入。GitHub repo `Benedict-CS/workout` 為 **public**。
- 帳密比對為定長雜湊後 constant-time 比較；錯誤訊息不區分帳號或密碼錯。
- 登入失敗鎖定（`src/lib/server/loginThrottle.ts`）：同 IP 15 分鐘內失敗 5 次鎖 15 分鐘（429），狀態在伺服器實例記憶體，僅為第二層防護；另有 Vercel Firewall 規則 `login-rate-limit`（`POST /api/auth/login` 每 IP 每小時 10 次）。
- 登入狀態：憑證是 HttpOnly cookie（`workout_session`，HMAC 簽章）；勾選「記住此裝置」為 30 天，否則為瀏覽器工作階段（最長 24 小時）。localStorage 的 `workout_auth_ok_v1` 只是「先顯示畫面」的提示，不是憑證。登出必須由伺服器清除 cookie，請求失敗時維持登入並告知使用者。

## 9. PWA、iOS 安全區與快取

- 頂部元素須有 `pt-[max(...,env(safe-area-inset-top))]`（避開瀏海／動態島）；底部浮動元素須有 `bottom-[calc(...+env(safe-area-inset-bottom,0px))]`（避開 Home Bar）。
- **Service Worker 版本遞增**：修改 Modal 或重要 UI 後，必須遞增 `public/sw.js` 的 `CACHE_NAME`（目前 `workout-pwa-v27`，靜態快取 `workout-static-v3`），並維持 `skipWaiting()` 與清理舊快取。
- **離線行為**：離線只能瀏覽（畫面來自 SW 的 HTML／靜態檔，資料來自 `cloud.ts` 的唯讀快取），寫入一律需要連線。文案不得宣稱「離線紀錄」。
- **安全更新**：新 HTML 只在它引用的靜態檔全部到齊後才寫入快取；抓不到新版時沿用舊版離線頁，連首頁都沒有就不啟用新版。最近 3 個訓練頁會一起帶到新版。行為由 `src/lib/service-worker.test.ts` 驗證。
- 新版啟用後自動重新整理，但訓練頁、輸入中、彈窗開啟或 `aria-busy="true"`（匯入／匯出中）時延後，等使用者離開 App 再套用。長時間執行的操作請標 `aria-busy`。
- 弱訊號：整頁導覽 3 秒、頁面內切換（RSC）5 秒逾時後改用離線頁。
- 頂部狀態：綠點＝已同步、「未同步」＝雲端讀取失敗（點擊重試）、「離線」＝沒有網路；狀態來源 `src/lib/sync-status.ts`。
- SW 只快取 HTML 導覽、Next 靜態檔與圖示；API、RSC、其他資料請求不快取。預快取逐項 fetch（單項失敗不拖垮整批）。`src/app/layout.tsx` 註冊用 `updateViaCache: 'none'` 並呼叫 `reg.update()`；`next.config.ts` 讓 `/sw.js` 為 `no-cache, no-store, must-revalidate`。

## 10. 驗證與部署

- 每次修改後在本地確認：`npx tsc --noEmit`、`npm run lint`、`npm test`（測試清單見 `package.json`）、`npm run build` 皆 0 錯誤。
- 部署：已驗證 push `master` 會自動部署到 Vercel Production（約 30 秒，`vercel ls` 可見）；不需要手動 `npm run deploy`（僅作備援）。部署完成以 `npx vercel inspect <url>` 的 `status: Ready` 為準，並以 HTTP 請求確認線上回應。
- Vercel 啟用 `vercel_authentication`：匿名 `curl` 回 302 到 SSO 代表有保護，不代表部署失敗；**不要為了測試而關閉 SSO**，也不要把 Automation Protection Bypass secret 寫進 Git。
- 兩種 JSON 備份不可混用：設定頁「匯出 JSON 備份」（`sessions`／`sets`）可在設定頁還原；每週自動備份（`tables.*`，資料庫原始列，含已刪除）也可在同一處還原，設定頁會自動辨識並走 `importWeeklyBackupToCloud` 原樣寫回。還原一般備份時，檔內缺少的動作會先補成已刪除的動作，避免外鍵擋下組數。
- 專案根目錄不要再新增 AI 規則文件；新規則補在本文件。
