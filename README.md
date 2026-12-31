# MyMoments — All-in-One 極簡時間線筆記本

靈感源自《[越複雜的筆記死得越快：我只留這套 All-in-One 極簡筆記法](https://www.youtube.com/watch?v=lX1dOhWJS4k)》，這是一套專為 **iPhone 主畫面全螢幕 PWA** 設計、零費用託管於 GitHub Pages、資料完全私有存於 Google 試算表，並可一鍵分享給家人各自擁有獨立筆記空間的隨身筆記本。

## 為什麼做 MyMoments？
- **單一入口、零摩擦記錄**：打開 App 就是時間線與底部一行式輸入框，打字送出即完成；標題、分類、情緒、標籤、照片與倒數日全數收在「＋」抽屜，絕不強迫填表。
- **隨手翻閱**：一鍵隨機抽出過去不同時空的舊筆記，重現翻閱紙本筆記本的靈感碰撞。
- **雙軌照片策略**：貼上 Google 相簿分享連結（零重複儲存、不佔 Drive 空間）＋直接上傳前端壓縮的 `1000px` 輕量縮圖，兩者可混搭。
- **家人各自獨立空間**：共用同一支 GAS 後端，依 `token` 嚴格路由到各自的 Google 試算表與照片資料夾，點開專屬 `#setup=` 連結即可一鍵開通（讀取後立刻清除網址列 Token）。
- **專為未來 AI 分析而生**：內建選填 `mood`（狀態）、`tags`（標籤）與 `ai_insights` 工作表，讓你的專屬 AI 能零匯出直讀脈絡並回寫每週／每月生活指引。
- **單選隱私鎖屏**：可於設定自由選擇 `關閉`、`PIN 碼`（SHA-256 + Salt）或 `Face ID / Touch ID`（WebAuthn 本機生物辨識）。
- **進階配套**：多圖燈箱、星標精選、軟刪除回收桶、雙向倒數日（可選同步「家庭」Google 行事曆）、舊 Stillline ZIP 匯入精靈，以及 iPhone 捷徑 3 秒速記。

## 檔案結構
- `index.html` / `styles.css` / `app.js`：PWA 主程式與 Apple 原生淺／深雙色液態毛玻璃介面
- `js/api.js`：GAS `GET` / `POST`（`text/plain` 避開 CORS 預檢）通訊層
- `js/auth-lock.js`：單選鎖屏模組（關閉 / PIN / Face ID・Touch ID）
- `js/image-utils.js`：前端 `1000px` 輕量縮圖壓縮與直連縮圖處理
- `js/zip-importer.js`：Stillline ZIP 匯入精靈（搭配本地 `vendor/jszip.min.js`）
- `gas/Code.gs`：Google Apps Script 多空間隔離後端 API
- [`GAS-SETUP.md`](./GAS-SETUP.md)：GAS 3 步部署與家人開通指南
- [`SHORTCUTS-SETUP.md`](./SHORTCUTS-SETUP.md)：iPhone 捷徑 3 秒速記教學

## 部署到 GitHub Pages
1. 在 GitHub 建立儲存庫 `MyMoments`（公開即可，本專案不含任何個人資料或真實金鑰）。
2. 將本目錄檔案推送至 `main` 分支。
3. 到 GitHub Repo **Settings → Pages**，Source 選 `Deploy from a branch` → `main` / `/ (root)` → **Save**。
4. 以 iPhone Safari 開啟 `https://<你的帳號>.github.io/MyMoments/` → **分享 → 加入主畫面** 即可全螢幕使用。

> **注意**：使用「舊 Stillline ZIP 匯入」功能前，請將官方 [`jszip.min.js`](https://stuk.github.io/jszip/)（MIT 授權）放置於 `vendor/jszip.min.js`，確保完全不依賴外部 CDN。

## 資安原則
- 公開儲存庫內絕不包含任何真實 Token、密碼、試算表 ID 或公司原始碼。
- `#setup=` 家人開通連結在 PWA 讀取後會立即透過 `history.replaceState` 清除網址列內容。
