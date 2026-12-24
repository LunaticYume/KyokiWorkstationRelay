# 03 · 运行特效：呼吸光环 → 左→右浪涌

## 你的角色

你是一名前端工程师，在一个全新会话中独立完成本任务。你没有既往会话上下文，本提示词已自包含全部所需信息。

## 仓库与环境

- 仓库：`KyokiWorkstationRelay`（DeepSeek Harness 客户端插件）
- 主文件：`client.js`（约 5630 行，单文件；CSS 为内联模板字符串，类名前缀 `.kwr-`。**行号与类名一律以实际文本为准**）
- 测试：`test/client-sidebar.test.mjs`
- 运行环境：DSH 0.3.0-rc.4；GUI 真实页面 http://127.0.0.1:14063
- 命令：语法检查 `node --check client.js && node --check index.js`；测试 `node --expose-gc --test "test/*.test.mjs"`

## 背景与现状

用户反馈：「运行时的特效有点丑，转圈呼吸灯改为总左往右的浪涌。」（进度条部分属 04，本任务只做浪涌。）

现行特效为纯 inset box-shadow 的"呼吸光环"（v0.9.5 已修复其选择器与 `rgb()` 包裹，功能正常但观感不被接受）。

## 证据指针（行号指 client.js，以实际文本为准）

- 现行新 halo（CSS 约 1084–1091）：
  - 约 1084：`[data-activity]{box-shadow:none;animation:none}` reset
  - 约 1085：`[data-activity]::after{content:"";position:absolute;inset:0;border-radius:inherit;pointer-events:none;z-index:-1}`
  - 约 1086：running `::after` `animation:kwr-halo-breathe 2.3s ease-in-out infinite`
  - 约 1088：`@keyframes kwr-halo-breathe`（纯 inset box-shadow 呼吸）
  - 约 1087/1089：completed `::after` `animation:kwr-halo-complete .6s ease-in-out 5` 及 keyframes
  - 约 1091：reduce-motion（animation:none + 静态多层 inset box-shadow）
- 旧 `kwr-row-breathe`/`kwr-row-complete`（约 1057–1060）被 1084 压住＝**死代码，本次删除**；其 reduce-motion 引用（约 1062）一并清理。
- 层级：行 `position:relative;isolation:isolate`（约 1065）；`::before` 色阶渐变（约 1066，z-index:-2，宽 `var(--kwr-rec-w)`）；halo `::after` z-index:-1 盖在色阶之上、内容之下。颜色变量 `--kwr-rec-rgb`（16 档色阶同源）。
- `data-activity` 计算（订阅驱动，无动画定时器）：会话行约 3120–3124（`row.running || summary?.running` → running；`completionUnread` → completed）；工作区/分组行 `activityFor` 约 2354–2374 聚合。挂点约 3137/3194/3270。
- 运行绿点 6px（约 969，渲染约 3146）：**保留不动**。

## 任务范围

In：
1. running `::after`（约 1086）改为**左→右浪涌**：
   - `background:linear-gradient(90deg, rgba(var(--kwr-rec-rgb),0) 0%, rgba(var(--kwr-rec-rgb),.55) 50%, rgba(var(--kwr-rec-rgb),0) 100%)`
   - `background-size:200% 100%`
   - `animation:kwr-halo-surge 2.3s linear infinite`，keyframes 平移 `background-position`（起止值以 GUI 目验"左→右"为准，反向则翻转起止）
   - 保留一条静态 `box-shadow:inset 4px 0 0 rgb(var(--kwr-rec-rgb))` 左边条维持运行识别
   - 层级、inset、border-radius、pointer-events 不动
2. completed（约 1087/1089）改为同方向**单向扫过** `kwr-halo-sweep`（0%→100%，时长/次数沿用 `.6s ease-in-out 5`）。
3. reduce-motion（约 1091）：保留 `animation:none`，**新增 `background:none`**（避免渐变停在首帧残留色带）；静态多层 inset box-shadow 沿用。
4. 删除死代码：旧 `kwr-row-breathe`/`kwr-row-complete`（约 1057–1060）及其 reduce-motion 引用（约 1062）。
5. 测试：CSS 源码断言——`kwr-halo-surge` 存在；旧 `kwr-row-breathe` 已移除。

Out：
- goal 进度条（属 04）
- 标题回退链、grip 与按钮（属 01 / 02）
- 色阶本体与 `--kwr-rec-rgb` 变量定义（不动）
- 任何无关重构

## 实现要点与已定决策

- 先读再改：通读约 1040–1110 整段 CSS 后再动手。
- 颜色沿用 `--kwr-rec-rgb`：亮/暗主题自动兼容（约 1090 的亮色文字处理不受影响）。
- `background-position` 动画每帧触发 paint，与原 box-shadow 呼吸同量级，可接受；窄侧栏下观感以目验微调 `background-size`/时长。
- 最小 diff：只动 halo 相关规则，不重排无关 CSS。

## 验收标准

命令（仓库根目录）：
1. `node --check client.js && node --check index.js` 通过
2. `node --expose-gc --test "test/*.test.mjs"` 全部通过（含新增断言）

GUI 目验（http://127.0.0.1:14063，改动经 plugin_manager 禁用/启用 + Ctrl+Shift+R 生效）：
1. 运行中会话行呈左→右浪涌，无 box-shadow 呼吸扩散；完成时单向扫过。
2. DevTools 模拟 `prefers-reduced-motion: reduce`：动画完全静止且**无残留渐变**。
3. 亮色主题：文字可读、浪涌不刺眼。
4. 工作区/分组行的聚合运行态特效方向一致、无异常。

## 约束与汇报

- 不破坏既有行为；发现与本文不符的事实，以代码为准并在结果中说明差异。
- 完成后汇报：改动文件与行号、测试输出、GUI 目验结果（含浪涌方向与速度微调值）、死代码清理清单、遗留问题。
