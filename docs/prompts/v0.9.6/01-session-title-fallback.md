# 01 · 无标题会话标题回退链（label 不再裸奔 Session ID）

## 你的角色

你是一名前端工程师，在一个全新会话中独立完成本任务。你没有既往会话上下文，本提示词已自包含全部所需信息。

## 仓库与环境

- 仓库：`KyokiWorkstationRelay`（DeepSeek Harness 客户端插件）
- 主文件：`client.js`（约 5630 行，单文件；**行号与类名一律以实际文本为准**）
- 测试：`test/client-sidebar.test.mjs`（18 个纯函数经 `module.__test` 导出测试 + 宿主集成测试）
- 运行环境：DSH 0.3.0-rc.4；GUI 真实页面 http://127.0.0.1:14063
- 命令：语法检查 `node --check client.js && node --check index.js`；测试 `node --expose-gc --test "test/*.test.mjs"`

## 背景与现状

用户反馈：「session 会话原来会自动重命名，现在只有 sessionID 出现。」

调查结论（已核实，**不是 v0.9.5 回归**，git diff 未动标题代码）：

- DSH 的自动命名（`dsh-session-title`）只认 `kind='user'` 的首条用户消息；goal/agent 驱动会话（Timeline 编排、定时任务、自动续轮）没有 user 消息，按设计永远拿不到 durable title。实机核查：有真实 user 消息的会话 92/92 都有标题。
- 原生 summary 契约含 `title?: string` 与 `displayTitle: string`（回退链 title → 项目目录 basename → sessionId）。**插件此前只读 `title`，未读 `displayTitle`**（测试 fixture 已带该字段）。
- 原生侧栏同样数据下显示本地化「未命名会话」占位，永不显示裸 sessionId——观感差异由此产生。

## 证据指针（行号指 client.js，以实际文本为准）

- `cleanTitle`（约 1116–1118）与 `sessionTitleOf`（约 1120–1123）：blank → 本地化"新会话"；否则 `cleanTitle(summary.title)` → 回退 `String(sessionId)`（完整 UUID）。
- label/tooltip 同源点（约 1293–1294）：`label` 与 `tooltip` 当前都是 `sessionTitleOf(...)`。
- 其他调用点：约 4204（分享范围编辑器，`h('span',{key:'title',title:id}, sessionTitleOf(...))`，已有 title=id，**无需改**）；约 5138（归档视图 `titleFor`，自动受益；顺带核对归档行元素有无 title 属性，无则补 `title: id`）。
- locale：zh 块 `'sidebar.newSession'` 约 283；en 块约 681。
- `__test` 导出表约 5604–5620（`sessionTitleOf` 在约 5609）。
- 测试：`sessionTitleOf` 契约断言在 test/client-sidebar.test.mjs 约 130–135（其中约 133–134 的 fixture 已带 `displayTitle` 字段）。

## 任务范围

In：
1. `sessionTitleOf` 回退链改为：`cleanTitle(summary.title)` → `cleanTitle(summary.displayTitle)`（仅非空且 `!== String(sessionId)` 才采用）→ `t('sidebar.untitled')`；blank 分支不变。
2. 新增纯函数 `sessionTooltipOf(summary, sessionId, blankLabel)`：返回 `` `${sessionTitleOf(...)} · ${String(sessionId)}` ``（保证完整 Session ID 始终可从 tooltip 取回）；加入 `__test` 导出。
3. 拆分约 1293–1294：`label: sessionTitleOf(...)`、`tooltip: sessionTooltipOf(...)`。
4. locale：zh 加 `'sidebar.untitled': '未命名会话'`（约 283 附近）；en 加 `'sidebar.untitled': 'Untitled session'`（约 681 附近）。
5. 测试：更新约 134 的期望（`{title:'   ', displayTitle:'Folder'}` 应由 `'session-x'` 改为 `'Folder'`）；约 133/135 不变；新增断言：displayTitle 与 sessionId 相同 → 未命名占位；title 与 displayTitle 皆空 → 未命名占位；`sessionTooltipOf` 返回值包含完整 sessionId。

Out：
- grip 位置与快捷按钮（属 02）
- 运行特效与进度条（属 03 / 04）
- 任何无关重构

## 实现要点与已定决策

- 先读再改：通读 1116–1123、1290–1300、两个 locale 块与测试 130–135 后再动手。
- displayTitle 多为目录 basename，同目录多会话会同名——靠 tooltip 的完整 ID 区分（已接受的设计取舍）。
- 旧 Host 无 displayTitle 字段时自然落到未命名占位，无需兼容分支。
- 最小 diff：不动其他回退逻辑与渲染结构。

## 验收标准

命令（仓库根目录）：
1. `node --check client.js && node --check index.js` 通过
2. `node --expose-gc --test "test/*.test.mjs"` 全部通过（含新增断言）

GUI 目验（http://127.0.0.1:14063）：
1. 经 plugin_manager 禁用/启用重载 + Ctrl+Shift+R 硬刷新；记录实际重载步骤。
2. goal/agent 驱动（无 user 消息）的会话 label 不再裸奔完整 UUID（显示目录名或「未命名会话」）；hover 行标题 tooltip 可见完整 Session ID。
3. 有真实标题 / 用户 rename 过的会话显示零变化；英文界面词条正确。

## 约束与汇报

- 不破坏既有行为；发现与本文不符的事实，以代码为准并在结果中说明差异。
- 完成后汇报：改动文件与行号、测试输出、GUI 目验结果、displayTitle 在实际会话上的取值形态（目录名还是 ID 回退）、遗留问题。
