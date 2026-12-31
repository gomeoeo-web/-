# 花間時光 UI 按鈕與互動風格規範

本文件定義「花間時光」在淺色、深色與 AMOLED 三種主題下的統一按鈕視覺、階層邏輯、動態節奏與程式碼套用方式。所有新功能與改版皆須直接套用此規範，避免出現突兀色系（例如通用藍色 `#0a84ff`）或被全域樣式覆蓋。

---

## 1. 視覺與色彩語言（植栽手帳風格）

所有元件優先使用 [theme-overrides.css](./theme-overrides.css) 內既有的 CSS Token，**禁止硬寫通用 iOS 藍 `#0a84ff` 或高飽和螢光綠 `#28a745`**：

| 語意角色 | 淺色模式（Light） | 深色模式（Dark） | AMOLED 模式 | 用途 |
| :--- | :--- | :--- | :--- | :--- |
| **主操作（Primary）** | 背景 `#355c50`／框 `#2b4c42`／白字 | 背景 `#2f5a4a`／框 `rgba(116,196,152,.34)`／`#f5f7f5` | 同深色 | 登入、儲存、確認、主要 CTA、立即同步 |
| **次操作（Secondary）** | `var(--button-gray)` `#f7f3eb`／`var(--button-border)` `#d5dcd6`／`#38332f` | `#303033`／`#4d4d51`／`#f5f5f7` | 同深色 | 取消、一般功能鍵、次要選項 |
| **選取態（Selected）** | `var(--button-selected)` `#dfe7e0`／`var(--button-selected-border)` `#aebfb0` | `#303033`／`#707074` | 同深色 | 篩選膠囊、分類選中、導覽選中 |
| **危險操作（Danger）** | `rgba(217,75,67,.08)`／`var(--delete-border)` `#f0d5cf`／`#b83c34` | `rgba(255,105,97,.11)`／`#694343`／`#ff958c` | 同深色（`#623838`） | 登出、刪除、清空、移除成員 |
| **危險二次確認（`confirm-active`）** | 實心 `#d94b43`／白字 | 實心 `#d94b43`／白字 | 實心 `#d94b43`／白字 | 刪除二次確認防誤觸 |
| **輕量動作（Ghost）** | 透明底／`var(--ios-text-secondary)` | 透明底／`var(--ios-text-secondary)` | 透明底／`var(--ios-text-secondary)` | 輔助連結、輕量文字操作 |
| **狀態回饋（載入／成功）** | 鼠尾草底 `#dfe7e0`＋森綠 `#24473c` | `rgba(73,199,117,.15)`＋`#49c775` | 同深色 | 驗證中轉圈、完成打勾圓環、登出過渡幕簾 |

---

## 2. 標準按鈕類別（直接套用）

[theme-overrides.css](./theme-overrides.css) 已內建標準按鈕類別，並正確處理全域 `:root body button` 的 `!important` 優先權。**新增按鈕時務必使用以下類別，不要用 inline `style="background:..."` 硬寫顏色**：

- **基礎必加**：`.app-btn`（自動設定 `min-height: 44px`、同心圓角 `var(--radius-control)`、按壓縮放與 `:disabled` 狀態）
- **語意變體（六擇一）**：
  - `.app-btn-primary` — 主要行動（每個卡片／彈窗**最多 1 個**）
  - `.app-btn-secondary` — 次要行動／取消
  - `.app-btn-selected` — 選取／切換啟用態
  - `.app-btn-danger` — 登出／刪除（二次確認時加 `.confirm-active`）
  - `.app-btn-ghost` — 無框輕量操作
  - `.app-btn-icon` — 40×40 正圓圖示鈕（彈窗關閉鍵直接用 `.btn-modal-close`）
- **常用修飾**：
  - `.app-btn-block` — 寬度 `100%`（彈窗垂直按鈕列）
  - `.app-btn-pill` — 全膠囊圓角（`border-radius: 999px`）
  - `.app-btn-sm` — 精簡高度 `36px`（列表列內操作鈕）
  - `.is-loading` ＋ `<span class="app-btn-spinner" aria-hidden="true"></span>` — 非同步操作載入態

### 套用範例

```html
<!-- 主要滿版按鈕 -->
<button type="button" class="app-btn app-btn-primary app-btn-block">儲存變更</button>

<!-- 膠囊主 CTA -->
<button type="button" class="app-btn app-btn-primary app-btn-pill">登入 Google 帳號</button>

<!-- 次要按鈕 -->
<button type="button" class="app-btn app-btn-secondary app-btn-block">取消</button>

<!-- 危險／登出按鈕 -->
<button type="button" class="app-btn app-btn-danger app-btn-block">登出 Google 帳號</button>

<!-- 非同步送出載入態 -->
<button type="button" class="app-btn app-btn-primary is-loading" disabled>
  <span class="app-btn-spinner" aria-hidden="true"></span>同步中…
</button>

<!-- 彈窗關閉鈕 -->
<button type="button" class="btn-modal-close" aria-label="關閉">✕</button>
```

---

## 3. 按鈕階層與排版邏輯

1. **單一視覺焦點**：同一個彈窗或底抽屜內，只允許 **1 個** `.app-btn-primary`，其餘選項用 `.app-btn-secondary` 或 `.app-btn-danger`。
2. **排列順序**：
   - 垂直堆疊（手機彈窗預設）：`Primary` 在上、`Secondary` 在中、`Danger` 在最下方，間距 `10px`。
   - 水平並列：取消／次要放左，主要確認放右。
3. **圓角同心原則**：
   - 外層容器（彈窗／卡片）使用 `var(--radius-container)`（`36px`）。
   - 內層按鈕與輸入框使用 `var(--radius-control)`（`26px`）或 `.app-btn-pill`（`999px`），禁止出現直角或突兀小圓角。
4. **觸控與可讀性**：
   - 主要互動按鈕最小觸控高度 `44px`；輸入框字體維持 `16px` 避免 iOS Safari 自動縮放。
   - **禁止使用 `backdrop-filter: blur`**（全站已停用以確保 Android WebView 與 iOS 捲動流暢）。

---

## 4. 動態節奏與互動邏輯（對齊 [MOTION-DESIGN.md](./MOTION-DESIGN.md)）

1. **按壓回饋**：使用 compositor `transform: scale(0.985)`（120ms `cubic-bezier(.22, .72, .18, 1)`），不可同時疊加 `scale` 屬性與 `transform: scale()`。
2. **彈窗進退場**：進場 `220ms`（`premiumDialogIn`，`16px` 上浮＋`0.985 → 1`），退場 `160ms`（`premiumDialogOut`，`12px` 下沉），遮罩獨立淡入淡出（`premiumScrimIn/Out`）。
3. **非同步防連點**：所有會呼叫 API 的按鈕點擊後必須立即設 `disabled = true` 並切換 `.is-loading` ＋ `.app-btn-spinner`；關鍵流程（登出中、衝突選擇）須鎖定彈窗避免背景誤觸關閉。
4. **提示極簡原則（Toast Minimalism）**：
   - 若點擊按鈕已直接打開目標彈窗（例如未登入開啟登入視窗、建立空間開啟設定視窗）或畫面已明顯更新，**不再疊加重複的底部 Toast 提示**。
   - 僅在錯誤、離線、權限需重新授權，或沒有明顯畫面變化的手動操作（如複製邀請碼／手動同步）時顯示底部 Toast。
5. **無障礙降動態**：所有新增的按鈕轉場與動畫必須在 `@media (prefers-reduced-motion: reduce)` 下將時長縮為 `0.01ms` 並取消縮放。

---

- **空態圖示圓形外框統一標準（`.empty-icon-circle` / `.app-empty-icon-circle`）**：
  - 全站所有空態畫面（首頁無物品、待用無物品、共享空間未登入／空態等）上方圖示外框一律固定正圓 `60×60px`（`width/height: 60px; padding: 0; border-radius: 50%; aspect-ratio: 1/1;`），搭配 `1px solid var(--ios-border)` 與 `var(--ios-surface-elevated)` 底色，禁止變形為橢圓或圓角方塊。

## 5. 更新檢查清單

每次新增或修改 UI 按鈕／彈窗後：
- [ ] 已使用 `.app-btn` ＋語意變體，無硬寫 `#0a84ff` 或 inline 背景色
- [ ] 在淺色、深色、AMOLED 三種主題下對比清晰
- [ ] 具防連點載入態且未產生多餘底部 Toast
- [ ] 已編輯根目錄原始檔並執行 `node scripts/build.mjs` 同步至 `www/`
