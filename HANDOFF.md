# 交接说明（给 Codex）

完整交接文档在：

`C:/Users/JH/WorkBuddy/spaces/2026_12_02_02-32-23/华艺-开发交接说明-20261219.md`

开工前必读那篇的第 0、1、2、6、7、9 节。

这份工程（`Huayi-Canvas-main`，画布客户端）的要点速查：

- 版本 2.0.5；`productName=华艺画布`；`identifier=com.huayi.canvas`。
- 接入的 API 站在 `https://huayi-canvas.top`，本质是 `E:/AI soft/API开发/done-hub-local/media888/` 那套 3088 服务。
- 华艺 API 供应商实现：`src/features/huayi/huayiProvider.ts`（`custom-huayi`），登录后从 `/studio/state` 同步模型。
- **待办 A**：文本模型没进画布。要改 `huayiProvider.ts:29/113/245`（`kind` 加 `'text'`）、`huayiFallbackModels.ts:5`、`priceOf`（token 单位）。画布侧文本链路（`registry.ts` 的 `buildCustomTextModels/listTextModels`、`openai-chat` 模板）已是现成的。
- **待办 B**：`src/features/canvas/application/generationOutcome.ts` 在 15:42 改过，晚于 13:56 的 dist，**不在任何 exe 里**，要重新构建。
- 打包：`node scripts/tauri-wrapper.cjs build --bundles nsis`；只编不打 `--no-bundle`。产物在 `src-tauri/target/release/`，另需拷一份到 `deliverables/`。
- 坑：`--no-bundle` 会先跑 vite，源码改动必须早于构建；AI 会话里起 exe 出不了主窗口，窗口验收只能人工。
- 改中文 TS/TSX 用 `apply_patch`，不要用 PowerShell 大段重写。
