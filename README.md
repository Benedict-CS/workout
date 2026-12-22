# Workout 力量訓練記錄系統 (Workout Tracker)

專為力量訓練與健力/健美設計的現代化、全雲端單一來源（Cloud-Only）訓練日誌 App。  
延續 **Record（記帳本）** 的核心架構設計，專注於極速錄入、組間休息低干擾、漸進式超負荷數據追蹤。

---

> 📌 **重要開發指引**：本專案所有核心設計決策、動作拆分規則（坐姿划船機寬/窄距）、休息計時器規範（大字 HUD 不擋編輯、對稱 -30/+30）與權限規則，請參閱 [WORKOUT_RULES.md](WORKOUT_RULES.md)。所有接手本專案的 AI 助理均須嚴格遵守該文檔規範。

---

## 🌟 核心特色 (Key Features)

1. **全雲端單一來源 (Cloud-Only, Supabase)**
   * 所有資料直接讀寫 Supabase（經 `/api/cloud`），手機與電腦永遠一致；不使用本地 IndexedDB／離線雙軌同步（詳見 WORKOUT_RULES.md 第 3 節）。
   * 可安裝為 PWA；沒有訊號時仍能開啟並瀏覽既有紀錄，新增與修改需要連線。

2. **符合真實重訓的靈活組數型態 (Real-World Set Logging)**
   * **正式組 (Normal)**：重量 × 次數（自動計算 1RM 與總量）。
   * **熱身組 (Warmup) & 神經激發組 (Primer)**：如空槓熱身、神經激發組，不污染主力組數據。
   * **休息暫停組 (Rest-Pause)**：支援 `60Kg x4 + 休 + 55Kg x5` 或 `自身體重 x8 + 休 + 2` 複合次數解析。
   * **遞減組 (Drop Set)**：支援 `45Kg x8 + 40Kg x4 (遞減組)`。
   * **強迫輔助次數 (Forced Reps)**：支援 `40Kg x8 + 補2`。
   * **特殊設備重量模型**：槓鈴（總重）、啞鈴（單邊）、機械插銷、自重、以及輔助引體向上（重量越重越容易之反向配重）。

3. **「上次訓練」幽靈對照 (Ghost Comparison)**
   * 在訓練某動作時，系統自動列出上次（例如 3 天前）該動作的做組細節，清楚知道今天目標該突破哪一組、推進幾下。

4. **歷史資料無痛遷移 (Markdown Importer)**
   * 內建專屬解析器，已將過去半年的 Markdown 訓練日誌解析轉換為結構化資料庫種子。

5. **基本三項與進步分析 (Big Three & 1RM Progression)**
   * 即時追蹤臥推、深蹲、硬舉與體重倍數比。
   * Epley 公式自動推估各動作單次極限（Estimated 1RM）。

---

## 🛠 技術棧 (Tech Stack)

* **前端框架**：[Next.js 16](https://nextjs.org/) (App Router) + [React 19](https://react.dev/)
* **樣式系統**：[Tailwind CSS v4](https://tailwindcss.com/)
* **雲端資料庫與驗證**：[Supabase](https://supabase.com/) (PostgreSQL；只由伺服器端 `/api/cloud` 存取)
* **圖表與視覺化**：原生 React SVG（`NativeCharts.tsx`，禁用 Recharts）
* **圖標庫**：[Lucide React](https://lucide.dev/)
* **部署平台**：[Vercel](https://vercel.com/)

---

## 📁 專案架構 (Project Structure)

```text
workout/
├── public/
│   ├── sw.js                  # Service Worker（離線開啟、安全更新）
│   ├── manifest.json          # PWA 設定
│   └── icons/
├── src/
│   ├── app/
│   │   ├── layout.tsx         # App 外框、Service Worker 註冊
│   │   ├── page.tsx           # 首頁（開始／繼續訓練、本週節奏、月份日誌）
│   │   ├── workout/new/       # 新增訓練場次
│   │   ├── workout/[id]/      # 單場訓練記組
│   │   ├── history/           # 歷史月曆
│   │   ├── analytics/         # 訓練分析
│   │   ├── exercises/         # 動作庫
│   │   ├── settings/          # 登出、動作庫入口、備份匯出與還原
│   │   └── api/               # auth（登入）、cloud（資料讀寫）、backup/weekly（每週備份）
│   ├── components/            # 導覽、頂部狀態、休息計時器、訓練頁元件、原生 SVG 圖表
│   ├── contexts/AuthContext.tsx
│   ├── hooks/                 # 跨頁共用 hook
│   └── lib/
│       ├── db/cloud.ts        # 雲端讀寫與唯讀快取（主要資料層）
│       ├── db/crud.ts         # 查詢與計算
│       ├── db/schema.ts、seed.ts  # 舊版 Dexie 遺留，勿擴充
│       ├── server/            # 伺服器端驗證、登入鎖定、備份
│       ├── sync-status.ts     # 頂部同步狀態
│       ├── parser/            # Markdown 日誌解析
│       └── *.test.ts          # npm test
├── supabase/migrations/       # 資料庫結構
├── scripts/                   # 一次性資料整理腳本（歷史用途）
└── vercel.json                # 區域與每週備份排程
```

---

## 🚀 快速開始 (Getting Started)

### 1. 安裝相依套件
```bash
npm install
```

### 2. 設定環境變數
複製 `.env.example` 為 `.env.local` 並填入 Supabase 與登入設定（不要 commit）。未設定登入帳密時，伺服器會拒絕所有登入。

### 3. 啟動開發伺服器
```bash
npm run dev
```
瀏覽器開啟 [http://localhost:3000](http://localhost:3000)。

### 4. 驗證
```bash
npm test && npx tsc --noEmit && npm run lint && npm run build
```

### 5. 匯入 Markdown 日誌
在 App 的「設定 → 從檔案還原」選擇 `.md` 檔；雲端已有的訓練會自動略過。

---

## ☁️ 雲端配置與部署 (Supabase & Vercel)

### 1. Supabase
1. 在 [Supabase](https://supabase.com/) 建立專案。
2. 在 **SQL Editor** 依序執行 `supabase/migrations/` 內的檔案。
3. 將連線資訊填入 `.env.local`（本機）與 Vercel 環境變數（正式站）。

### 2. Vercel
推送到 `master` 會自動部署到正式站，不需要手動部署；`npm run deploy` 僅作備援。

---

## 📄 License
MIT License.
