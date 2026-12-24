# 04 · goal 确定性进度条（条件启用，先运行时验证）

## 你的角色

你是一名前端工程师，在一个全新会话中独立完成本任务。你没有既往会话上下文，本提示词已自包含全部所需信息。

## 仓库与环境

- 仓库：`KyokiWorkstationRelay`（DeepSeek Harness 客户端插件）
- 主文件：`client.js`（约 5630 行，单文件；**行号与类名一律以实际文本为准**）
- 测试：`test/client-sidebar.test.mjs`
- 运行环境：DSH 0.3.0-rc.4；GUI 真实页面 http://127.0.0.1:14063
- 命令：语法检查 `node --check client.js && node --check index.js`；测试 `node --expose-gc --test "test/*.test.mjs"`
- **前置条件：先完成 03-activity-surge.md（浪涌）。本任务最后执行。**

## 背景与现状

用户原始反馈：「浪涌如果可能配合读取时间线的进度条进行」——希望运行中的会话能有由实际进度驱动的进度条。

已核实的进度信号事实（asar 内 DSH 0.3.0-rc.4 源码）：

- 插件列表行（`sessions.list` → `sessionSnap.byId`）每行带 `projectionValues`。
- **goal 投影**（dsh-goal，未标记 `summary:false`）在列表行可得：`{ goal: { phase, maxGoalRounds, blockedReason? }, roundsStarted, updatedAt }` → 可算精确进度 `roundsStarted / maxGoalRounds`。
- `timeline` / `todos` / `turnOutline` / `sessionStats` / `contextPressure` 等投影均 `summary:false`，**列表行拿不到**；`sessionStatus.reading` 是 @internal API，有兼容风险，**不使用**。
- 原生侧栏只有 StateDot，无进度条式 UI。
- 因此结论：确定性进度条**仅对 goal 会话条件启用**，其余会话只显示 03 的不定态浪涌（用户已接受"如果可能"的降级表述）。

## 证据指针（行号指 client.js，以实际文本为准）

- 会话行 renderSession（约 3117–3176）：`summary` 在约 3118 取得（`sessionSnap.byId[row.id]`），`sessionActivity` 计算在约 3120–3124。
- 层级（03 完成后）：行 `position:relative;isolation:isolate`（约 1065）；`::before` 色阶渐变 z-index:-2（约 1066）；halo `::after` z-index:-1（约 1085）。
- `__test` 导出表约 5604–5620。
- 测试文件 `test/client-sidebar.test.mjs`。

## 任务范围

In：
0. **运行时验证（先做，决定去留）**：重载插件后，对一个 goal 驱动会话在 DevTools 检查列表行 `summary.projectionValues?.goal` 是否存在、是否随轮次推进更新（也可先查当前 Host 是否加载 dsh-goal）。**若取不到值：不启用进度条渲染，只交付验证结论并结束本任务**（代码路径本来就按缺数据不触发设计，可保留）。
1. 新增纯函数 `goalProgressOf(summary)`（模型层约 1120 附近）：`g = summary?.projectionValues?.goal`；`Number(g?.goal?.maxGoalRounds) > 0` 时返回 `clamp(roundsStarted / maxGoalRounds, 0, 1)`，否则返回 `null`；加入 `__test` 导出。
2. renderSession：约 3120–3124 旁计算 `pct`；条件 `sessionActivity.activity === 'running' && pct != null` 时，children 末尾追加 `h('span', { key: 'progress', className: 'kwr-…-progress', 'aria-hidden': true, style: { '--kwr-progress-pct': ... } })`。
3. 新增 CSS（放 03 的 halo 区块附近）：
   `.kwr-…-progress{position:absolute;left:3px;right:3px;bottom:1px;height:2px;border-radius:1px;pointer-events:none;background:linear-gradient(90deg, rgb(var(--kwr-rec-rgb)) var(--kwr-progress-pct,0%), rgba(var(--kwr-rec-rgb),.18) var(--kwr-progress-pct,0%))}`
   不设 z-index（绘制在 ::before/-2、::after/-1 之上，不遮文字）。
4. 工作区/分组行**不画**进度条（避免视觉噪声）。
5. 测试：`goalProgressOf` 单测（有 goal / 无 goal / maxGoalRounds=0 / 超界 clamp）；CSS 源码断言 `-progress{` 含 `position:absolute`。

Out：
- 浪涌本体（属 03，已完成）
- 标题回退链、grip 与按钮（属 01 / 02）
- `timeline`/`todos` 等列表行拿不到的投影（不做变通方案）
- 任何无关重构

## 实现要点与已定决策

- 先验证再动手：步骤 0 不过就只写汇报。
- 数据缺失必须安静降级：`projectionValues` 缺省、goal 缺省、`maxGoalRounds` 为 0 或非数，一律返回 null 不渲染。
- 最小 diff：一个纯函数 + 一个条件元素 + 一条 CSS。

## 验收标准

命令（仓库根目录）：
1. `node --check client.js && node --check index.js` 通过
2. `node --expose-gc --test "test/*.test.mjs"` 全部通过（含新增断言）

GUI 目验（http://127.0.0.1:14063，改动经 plugin_manager 禁用/启用 + Ctrl+Shift+R 生效）：
1. 运行时验证记录：列表行 `projectionValues.goal` 是否到达、推送频率观察结论。
2. （验证通过时）goal 会话运行中行底出现 2px 进度条，比例与 `roundsStarted/maxGoalRounds` 一致，并随推送推进。
3. 非 goal 会话无进度条、浪涌（03）不受影响；`prefers-reduced-motion` 下进度条仍正确显示（静态）。

## 约束与汇报

- 不破坏既有行为；发现与本文不符的事实，以代码为准并在结果中说明差异。
- 完成后汇报：运行时验证结论（goal 值是否到达列表行）、改动文件与行号、测试输出、GUI 目验结果、是否启用进度条及理由、遗留问题。
