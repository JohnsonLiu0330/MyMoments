# Google Apps Script（GAS）3 步驟部署與家人開通教學

本後端部署在你自己的 Google 帳號下，負責以 `token` 嚴格隔離每位家人的筆記空間（各自獨立試算表與照片資料夾），並支援 Google 相簿分享連結解析、輕量縮圖直傳、「家庭」日曆倒數同步，以及 iPhone 捷徑 3 秒速記。

> **資安提醒**：絕不要將填有真實 `token` 的 `Code.gs` 提交至公開 GitHub 儲存庫。

---

## 步驟 1：建立 GAS 專案並貼上 `Code.gs`
1. 前往 [script.google.com](https://script.google.com/)，登入你的 Google 帳號，點左上角「**新專案**」。
2. 將專案命名為 `MyMoments API`。
3. 刪掉編輯器內原本的範例函式，完整貼上本專案中的 [`gas/Code.gs`](./gas/Code.gs)。
4. 修改 `CONFIG.USERS` 中的第一筆（你的空間）：
   - `token`：改成至少 12 碼的亂數密鑰（例如 `MM_J_9kX2mP7qR4`）。
   - `parentFolderId`：預設指向你的 `02_旅遊與生活`（留空則建於雲端硬碟根目錄）。
   - `sheetId` 與 `photosFolderId`：**保持留空**，首次連線時會自動建立 `MyMoments_Johnson_DB` 與 `MyMoments_Johnson_Photos`。
5. 按 `Cmd + S` / `Ctrl + S` 儲存。

## 步驟 2：部署為網頁應用程式
1. 點右上角藍色「**部署**」→「**新增部署作業**」。
2. 左側齒輪選擇「**網頁應用程式**」。
3. 設定：
   - **執行身分**：**我（你的帳號）**
   - **誰可以存取**：**所有人**（所有端點第一行均嚴格驗證 `token`，無效密鑰無法讀取或寫入任何資料）
4. 點「**部署**」並完成授權（若出現「Google 尚未驗證這個應用程式」→ 點「**進階**」→「**前往 MyMoments API（不安全）**」→「**允許**」）。
5. 複製產生出來的 **網頁應用程式網址**（結尾為 `/exec`）。

> 若日後更新 `Code.gs`，請點「**管理部署作業 → 編輯（鉛筆圖示）→ 版本選『新版本』→ 部署**」才會套用到 `/exec`。

## 步驟 3：在 PWA 啟用連線
1. 用 Safari 開啟你的 `MyMoments` 網址（GitHub Pages），點右上角 **⚙️ 設定**。
2. 填入剛複製的 `/exec` 網址與你的 `token`，點「**儲存並測試連線**」。
3. 看到「連線成功」後，你的 Google Drive 就會自動出現 `MyMoments_Johnson_DB`（含 `events`、`categories`、`ai_insights`、`meta` 四張工作表）與 `MyMoments_Johnson_Photos`。

---

## 10 秒新增一位家人專屬空間
1. 在 GAS 的 `CONFIG.USERS` 取消註解家人範例區塊，填入新的 `id`、`name`（例如 `太太`）與一組全新的亂數 `token`（保持 `allowCalendarSync: false` 避免誤寫你的日曆）。
2. 重新部署為「**新版本**」。
3. 回到你的 `MyMoments` → **⚙️ 設定 → 分享給家人**：填入家人稱呼與該專屬 Token，點「**產生並複製專屬連結**」。
4. 將連結傳給家人，對方用 iPhone Safari 點開即會**自動完成設定**（網址列 Token 會在讀取後立刻清除），再「**加入主畫面**」就能擁有完全獨立、彼此看不到的隨身筆記本！

---

## 讓專屬 AI 直讀與回寫生活指引
- 你的專屬 AI 可直接透過 Google 試算表外掛讀取 `MyMoments_Johnson_DB` 的 `events` 與 `categories` 工作表。
- 分析完畢後，可呼叫 `POST /exec` 並帶入 `action: "save_insight"` 將每週／每月回顧寫回 `ai_insights` 工作表，隨即出現在 PWA 的「**AI 指引**」頁籤中。
