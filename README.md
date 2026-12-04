# NightOwl — AI Usage Companion & Bedtime Reminder（夜梟小夥伴）

陪伴你在 Chrome 使用 AI 工具的互動貓頭鷹小夥伴：即時用右腳小電池與羽色顯示多平台 AI 用量，支援自由縮放大小、巡航飛行、每小時休息提醒、自訂睡覺時間與倒數計時器，全部資料 100% 留在本機。

> **獨立專案提醒**：本專案位於全新獨立目錄，完全不會更動或影響原本的桌面版 `F:\claude code data\claude-owl`。

---

## 主要功能

- **多平台 AI 用量小電池與羽色**：
  - 支援 **Claude**（`claude.ai`）、**ChatGPT / Codex**（`chatgpt.com`）與 **Gemini**（`gemini.google.com`）。
  - 右腳小電池顯示 5 小時剩餘電量；羽色依每週用量自動切換（深藍 `≤40%` → 橘色 `41–70%` → 紅色 `71–95%` → 紅色＋金色光環 `>95%`）。無資料時誠實顯示 `?`，絕不捏造數據。
- **自訂睡覺提醒（可完全自訂時間）**：
  - 可自由設定就寢時間、平日／假日分開排程、換日重置時間、提早提醒、重複間隔、延後次數與勿擾模式。
  - 即使停留在 `chrome://` 分頁或切換至其他桌面程式，Windows 系統通知與工具列徽章仍會準時送達。
- **自由縮放、一鍵螢幕保護、靠邊收合與快捷計時**：
  - 可直接在網頁上拖曳貓頭鷹右下角縮放點，或在彈出視窗／設定頁使用滑桿與預設按鈕調整大小（`72px–260px`）。
  - **一鍵多螢幕貓頭鷹螢幕保護模式**：直接點擊貓頭鷹外觀右上角的深藍螢幕快捷鈕（或從彈出視窗頂端／選單啟動），自動偵測單螢幕／雙螢幕／多螢幕並同步開啟四幕手繪大貓頭鷹全螢幕保護（左右螢幕自動錯開不同幕輪播），在任一螢幕點擊或按 `Esc` 立即同步解除。
  - 停靠螢幕左右邊緣閒置 2.5 秒後自動半透明縮邊不遮擋網頁按鈕，滑鼠移入即平滑展開；也可在貓頭鷹選單最底部一鍵「關閉浮動貓頭鷹」。
  - 支援 5 分／15 分／25 分番茄鐘／45 分一鍵計時快捷鈕、定時巡航飛行、每小時休息提醒與多維度今日使用總結。
- **最小權限與 100% 本機隱私**：
  - 預設僅於 3 個 AI 網站（`claude.ai`、`chatgpt.com`、`gemini.google.com`）運作；如需在所有一般 Chrome 網頁顯示貓頭鷹，可於彈出視窗或設定頁一鍵授權選用權限（隨時可關閉）。
  - 不讀取聊天內容、無遠端伺服器、無追蹤分析。

---

## 目錄結構

```text
nightowl-chrome-extension/
├── manifest.json                 # Chrome Extension Manifest V3 設定
├── background/                   # 背景排程、通知、音效協調
├── content/                      # 網頁浮動貓頭鷹、飛行引擎、各 AI 平台適配器
├── popup/                        # 工具列彈出視窗
├── options/                      # 完整設定頁（睡覺提醒、大小、網站規則、資料清除）
├── shared/                       # 共用常數、時間排程、儲存結構
├── icons/                        # 16/32/48/128 PNG 擴充功能圖示
├── assets/                       # 輕量化 WebP 貓頭鷹圖檔與 CC BY-SA 4.0 音效
├── docs/privacy.html             # 可直接部署於 GitHub Pages 的中英文隱私權政策
├── store-assets/                 # Chrome Web Store 商店圖資與截圖（不打包進 ZIP）
├── scripts/
│   ├── prepare-assets.py         # 從原圖產出輕量化 WebP 與 PNG 圖示
│   ├── generate-store-assets.py  # 產出商店 128x128 / 440x280 / 1400x560 圖資
│   └── package-zip.ps1           # 產出乾淨可上架的 dist/nightowl-v1.0.0.zip
├── CHROMEWEBSTORE.md             # Chrome Web Store 商店文案、權限說明與審核備忘
├── CREDITS.md                    # 音效開源授權聲明（CC BY-SA 4.0）
└── README.md                     # 本說明文件
```

---

## 一、本機載入與測試步驟

1. 開啟 Google Chrome，網址列輸入 `chrome://extensions/`。
2. 開啟右上角 **「開發人員模式」**。
3. 點擊左上角 **「載入未封裝項目」**，選擇本專案根目錄：
   `C:\Users\User\.gemini\antigravity\scratch\nightowl-chrome-extension`
4. 將工具列上的 **NightOwl** 圖示釘選，方便檢視狀態與徽章。
5. 建議逐項驗證：
   - **AI 網站測試**：開啟 `claude.ai`、`chatgpt.com`、`gemini.google.com`，確認貓頭鷹浮現、可拖曳移動、可拖曳角點縮放、右腳小電池與滑鼠懸停氣泡正常。
   - **縮放控制測試**：打開彈出視窗與設定頁，調整 `72px–260px` 滑桿與預設按鈕，確認網頁上的貓頭鷹即時縮放。
   - **自訂睡覺提醒測試**：在設定頁點擊 **「立即預覽睡覺提醒」**，確認大隻戴睡帽貓頭鷹畫面、系統通知按鈕與音效正常。
   - **全網站顯示權限測試**：在彈出視窗開啟 **「在所有 Chrome 網頁顯示貓頭鷹」**，核准權限後開啟一般 HTTPS 網站確認顯示；再關閉並確認不再顯示。
   - **受限頁面降級測試**：切換到 `chrome://newtab` 與 Chrome Web Store 頁面，確認主控台無報錯，且工具列彈出視窗與系統通知仍可正常操作。

---

## 二、產出商店圖資與打包上架 ZIP

在專案根目錄執行 PowerShell：

```powershell
# 1. 產出（或更新）Chrome Web Store 圖資（store-assets/）
python .\scripts\generate-store-assets.py --verify-screenshots

# 2. 打包乾淨的上架用 ZIP（自動檢查 manifest、圖示尺寸並排除開發檔案）
powershell -ExecutionPolicy Bypass -File .\scripts\package-zip.ps1
```

執行成功後會在 `dist\nightowl-v1.0.0.zip` 產生可直接上傳 Chrome Web Store 的壓縮檔（`manifest.json` 位於 ZIP 根目錄）。

---

## 三、託管隱私權政策（GitHub Pages）

Chrome Web Store 要求提供可公開存取（HTTP 200、不需登入）的隱私權政策網址：

1. 開啟 [docs/privacy.html](docs/privacy.html)，將兩處 `[YOUR_CONTACT_EMAIL]` 替換為你實際會收信的聯絡信箱。
2. 建立公開 GitHub 儲存庫並推送 `docs/privacy.html`。
3. 在 GitHub 儲存庫的 **Settings → Pages** 中，將 Source 設為 **Deploy from a branch**，選擇主分支與 `/docs` 資料夾。
4. 取得公開網址（例如 `https://<你的帳號>.github.io/<儲存庫名稱>/privacy.html`），實際在無痕視窗開啟確認正常載入。

---

## 四、上架 Chrome Web Store 開發者後台步驟

以下步驟需由你使用自己的 Google 帳號於 Chrome Web Store 開發者後台手動完成：

1. **登入與帳號準備**：
   - 前往 [Chrome Web Store 開發者資訊主頁](https://chrome.google.com/webstore/devconsole) 並登入已啟用 **兩步驟驗證（2FA）** 的 Google 帳號。
   - 若為首次上架，需支付一次性 **US$5 開發者註冊費**。
   - 在 **帳號（Account）** 頁面驗證會收信的 **聯絡信箱**，並依歐盟《數位服務法》（DSA）完成 **商業／非商業開發者（Trader / Non-trader）** 聲明。
2. **建立新項目並上傳壓縮檔**：
   - 點擊 **「新增項目」**，上傳 `dist/nightowl-v1.0.0.zip`。
3. **填寫商店資訊（Store listing）**：
   - 直接從 [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md) 複製貼上：詳細說明、分類（Productivity）、主要語言。
   - 上傳 `store-assets/store-icon-128.png`（128×128）、`store-assets/screenshots/*.png`（1280×800，至少 1 張，建議 3–5 張）、`store-assets/small-promo-440x280.png`（440×280）與選用的 `store-assets/marquee-promo-1400x560.png`（1400×560）。
4. **填寫隱私權規範（Privacy practices）**：
   - 依 [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md) 填寫 **單一用途（Single purpose）**、每一項權限與網站存取的具體理由、勾選 **Website content** 與 **User activity**（說明 100% 本機處理）、勾選 3 項 **有限使用聲明** 與 **不使用遠端程式碼**，並貼上步驟三的隱私權政策網址。
   - 在 **給審核人員的說明（Reviewer notes）** 貼上 [CHROMEWEBSTORE.md](CHROMEWEBSTORE.md) 提供的測試步驟。
5. **設定發布範圍與提交審核**：
   - 在 **發佈（Distribution）** 選擇公開範圍（`公開`、`不公開` 或 `私人`）與地區；若希望審核通過後再手動控制上線時間，可勾選 **延遲發布**（通過後 30 天內發布）。
   - 點擊 **「提交以供審核」**。首次審核通常約需 1–3 個工作天。

---

## 開源授權與免責聲明

- **音效授權**：內建貓頭鷹咕咕聲（`assets/sounds/hoot.wav`，剪自 *Strix varia - Barred Owl XC457078.mp3*／橫斑林鴞）由 **Rob Porter**（2019-02-15）錄製並分享於 [Wikimedia Commons / xeno-canto](https://commons.wikimedia.org/wiki/File:Strix_varia_-_Barred_Owl_XC457078.mp3)，採 [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/) 授權，詳見 [CREDITS.md](CREDITS.md)。
- **獨立工具聲明**：NightOwl 為獨立開發之瀏覽器擴充功能，與 Anthropic、OpenAI 或 Google 無任何隸屬、官方合作或背書關係。
