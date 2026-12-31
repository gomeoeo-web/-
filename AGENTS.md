---
description: 花間時光專案開發規則：UI 按鈕風格、動畫節奏、登入權限與建置規範
---

# 花間時光專案規則

修改本專案前端 UI、按鈕、彈窗、動畫或帳號同步功能時，請遵守以下規範（完整細則見 [UI-BUTTON-DESIGN.md](./UI-BUTTON-DESIGN.md) 與 [MOTION-DESIGN.md](./MOTION-DESIGN.md)）：

## 1. UI 按鈕風格與主題一致性
- **必須套用標準按鈕類別**：所有新增或修改的按鈕一律使用 [theme-overrides.css](./theme-overrides.css) 提供的 `.app-btn` 搭配語意變體（`.app-btn-primary`、`.app-btn-secondary`、`.app-btn-selected`、`.app-btn-danger`、`.app-btn-ghost`、`.app-btn-icon`，可加 `.app-btn-block` / `.app-btn-pill` / `.app-btn-sm`），關閉按鈕一律使用 `.btn-modal-close`。
- **禁止硬寫非主題色或 inline 按鈕色**：不要使用通用 iOS 藍 `#0a84ff` 或在按鈕上寫 inline `background`/`color`（會被全域 `:root body button` 規則覆蓋）。本專案主色為植栽深森綠（淺色 `#355c50`、深色／AMOLED `#2f5a4a`），次要色為暖亞麻／炭灰（`var(--button-gray)`），危險色沿用 `var(--delete-border)` 與 `var(--button-danger-ink)` / `#ff958c`。
- **單一視覺焦點**：單一彈窗或卡片最多 1 個 `.app-btn-primary`，垂直排列順序為 `Primary → Secondary → Danger`。
- **淺色／深色／AMOLED 三主題相容**：所有新元件、轉圈、圖示底色與過渡幕簾皆須同時相容 Light、Dark、AMOLED，且禁止使用 `backdrop-filter: blur`。

## 2. 動畫與互動邏輯
- **動態節奏**：遵循 [MOTION-DESIGN.md](./MOTION-DESIGN.md)（按鈕按壓 `scale(0.985)`、彈窗 `220ms` 進場／`160ms` 退場、只動 `transform` 與 `opacity`），並支援 `@media (prefers-reduced-motion: reduce)`。
- **非同步防連點**：API 操作按鈕點擊後立即設 `disabled` 與 `.is-loading`（可搭配 `.app-btn-spinner`），關鍵流程鎖定彈窗防止誤關。
- **提示極簡原則**：當操作已開啟對應彈窗或畫面已清楚反映狀態改變時，**不重複彈出底部 Toast**；只在錯誤、離線、權限提醒或無明顯畫面變化的手動操作（如複製／手動同步）時顯示 Toast。

## 3. 登入與同步邊界
- 共享空間與旅遊行程邀請／加入皆須登入 Google 帳號；未登入僅可單機管理本機物品與個人旅遊行程。
- 登出或 `401` 過期時，必須中止所有進行中的同步請求（Session Epoch ＋ `AbortController`）、清空此裝置資料（含 `localStorage`、`sessionStorage`、`IndexedDB`）並重載恢復未登入原始狀態，且絕不刪除或解除雲端空間綁定。

## 4. 原始檔與建置
- 一律編輯根目錄原始檔（不要直接改 `www/`），修改完成後執行 `node scripts/build.mjs` 同步 `www/` 與 CSP 雜湊。
