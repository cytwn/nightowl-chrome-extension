# NightOwl 夜梟小夥伴 — 筆電接續作業手冊

> 打包時間：2026-12-04 17:00（台灣時間 UTC+8）

這份壓縮檔包含 **NightOwl Chrome 擴充功能完整專案**（非上架精簡包），解壓縮後在筆電可直接繼續開發、測試、升級影片動畫或準備上架 Chrome Web Store。

---

## 一、壓縮檔內容一覽

- `manifest.json`、`background/`、`content/`、`popup/`、`options/`、`screensaver/`、`offscreen/`、`shared/`：完整 Chrome MV3 擴充功能原始碼（含雙螢幕自動全螢幕保護、旗艦版設定頁、微型儀表板懸停泡泡框、三平台 CX/GM/CL 額度監控、自訂睡覺排程與多維度今日小結）。
- `assets/owl/`（52 張輕量 WebP 精靈圖）、`assets/sounds/hoot.wav`（CC BY-SA 4.0 貓頭鷹叫聲）、`assets/screensaver/`（4 張電影級貓頭鷹 WebP 大圖＋`videos.json` 影片自動升級槽位）。
- `store-assets/screensaver-originals/`：**4 張高解析貓頭鷹原圖**（`scene-01-moonlit.jpg` ～ `scene-04-aurora.jpg`）＋ **`GEMINI-VIDEO-PROMPTS.md`**（可直接貼入 Gemini Veo 轉成真動畫短片的提示詞）。
- `demo/`：本機互動演示台（免裝擴充功能就能預覽測試）。
- `tests/`：16 項核心與飛行自動化單元測試。
- `scripts/`：打包上架 ZIP 腳本（`package-zip.ps1`）與影片自動登錄腳本（`sync-screensaver-videos.ps1`）。
- `docs/privacy.html`、`CHROMEWEBSTORE.md`、`CREDITS.md`、`README.md`：商店文案、隱私權政策網頁與授權聲明。
- `dist/nightowl-v1.0.0.zip`：已打包好的 Chrome Web Store 上架用精簡檔（1.55 MB）。

---

## 二、在筆電快速啟動的 4 個常用操作

### 1. 載入進筆電 Chrome 實機測試（含雙螢幕螢幕保護）
1. 開啟 Chrome 網址列輸入 `chrome://extensions/`。
2. 開啟右上角 **「開發人員模式」**。
3. 點擊左上角 **「載入未封裝項目」**，選擇解壓縮後的 `nightowl-chrome-extension` 資料夾即可。

### 2. 啟動本機互動演示台（需有 Python）
在 `nightowl-chrome-extension` 資料夾內開啟 PowerShell 執行：
```powershell
python .\demo\serve.py 8765
```
接著用瀏覽器開啟 `http://127.0.0.1:8765/demo/index.html`。

### 3. 升級為 Gemini（Veo）真動畫螢幕保護
1. 打開 `store-assets\screensaver-originals\GEMINI-VIDEO-PROMPTS.md`，依指示將 4 張原圖丟進 Gemini 轉成 5～8 秒循環短片。
2. 改名為 `scene-01-moonlit.mp4` ～ `scene-04-aurora.mp4` 放進 `assets\screensaver\`。
3. 執行一鍵登錄腳本並重新載入擴充功能：
```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\sync-screensaver-videos.ps1
```

### 4. 跑測試與重新打包 Chrome Web Store 上架 ZIP
```powershell
node --test tests/core.test.mjs tests/flight.test.mjs
powershell -ExecutionPolicy Bypass -File .\scripts\package-zip.ps1
```

---

## 三、上架 Chrome Web Store 前待辦提醒

1. 若介面已最終拍板，可重新拍攝 `store-assets/screenshots/01..05.png`（1280×800）換成最新旗艦介面截圖。
2. 在 `docs/privacy.html` 與 `CHROMEWEBSTORE.md` 填入您的聯絡信箱（取代 `[YOUR_CONTACT_EMAIL]`），並將 `docs/privacy.html` 託管至公開網頁（如 GitHub Pages）以取得隱私權政策網址。
3. 確認 `dist/nightowl-v1.0.0.zip` 為最新打包檔後，即可上傳 Chrome Web Store 開發者後台送審。
