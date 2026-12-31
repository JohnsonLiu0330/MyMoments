# iPhone 捷徑（Shortcuts）3 秒速記教學

透過 `MyMoments` GAS API 的 `quick_add` 端點，你可以在鎖定畫面、控制中心或動作按鈕一鍵觸發語音／文字速記，3 秒內直接寫入你的時間線。

---

## 建立步驟（純文字＋可選情緒版）
1. 打開 iPhone 的「**捷徑（Shortcuts）**」App，點右上角 **`+`** 新增捷徑，命名為 **`記一筆 MyMoments`**。
2. 加入動作 **「要求輸入（Ask for Input）」**：
   - 輸入類型：`文字（Text）`
   - 提示文字：`想記下什麼？`
3. *（選填）* 加入動作 **「從選單中選擇（Choose from List）」**：
   - 先建立清單：`平靜`、`開心`、`充實`、`有感觸`、`疲憊`、`焦慮`（或略過此步達成極速輸入）。
4. 加入動作 **「取得 URL 內容（Get Contents of URL）」**：
   - **URL**：貼上你的 GAS `/exec` 網址
   - **方法（Method）**：`POST`
   - **要求內文（Request Body）**：選擇 `JSON`
   - 新增欄位：
     - `action`（文字）：`quick_add`
     - `token`（文字）：你的專屬 Token
     - `text`（文字）：選取步驟 2 的「**提供的輸入**」
     - `mood`（文字，選填）：選取步驟 3 的「**選擇的項目**」
     - `categoryName`（文字，選填）：填入 `生活`、`感悟` 或 `工作`（留空則為隨手記）
     - `gphotoUrl`（文字，選填）：若有先複製 Google 相簿連結，可傳入此欄
5. 加入動作 **「顯示通知（Show Notification）」**：
   - 內容設為 `已寫入 MyMoments`。
6. 點完成後，可將此捷徑加到 **鎖定畫面小工具 / 控制中心 / 動作按鈕 / Siri（嘿 Siri，記一筆 MyMoments）**。

---

## JSON 請求範例（供進階自動化使用）

```json
{
  "action": "quick_add",
  "token": "YOUR_PERSONAL_TOKEN",
  "text": "今天和孩子去公園散步，傍晚的風很舒服。",
  "categoryName": "生活",
  "mood": "平靜",
  "tags": "親子, 散步"
}
```
