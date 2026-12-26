# 01 · 会话超量收纳（渲染层拆分 + overflow 容器行）

## 你的角色
你是 KyokiWorkstationRelay（DSH 客户端插件）的前端执行工程师。你只做本提示词界定的改动，不做范围外重构。

## 仓库与环境
- 仓库：`KyokiWorkstationRelay`。
- 客户端单文件：`client.js`（5700+ 行）；CSS/DOM 类名前缀 `.kwr-`，模板占位词 `{T}` = `sb`（以实际文本为准，搜索时用真实占位词）。
- 预期基线：HEAD `fdd5bd6`（0.9.9 发布提交），本地领先 origin/main 12 提交、工作树干净。若行号漂移，按符号名搜索。
- 测试：`node --expose-gc --test "test/*.test.mjs"`（基线 318 tests / 316 pass / 0 fail / 2 skipped）。
- 语法检查：`node --check client.js && node --check index.js`。
- GUI：`http://127.0.0.1:12414`（DSH 0.3.0-rc.5）；改动经 plugin_manager 禁用/启用 + `Ctrl+Shift+R` 生效后目验。
- 本机"资料网"门禁：pwsh 命令前可能要求先做一次站点检索；`web_search` 余额不足（402）时改用 bing。本任务不需要联网检索，若触发门禁，用 bing 做一条简单检索后继续。

## 背景与现状
- 用户需求："折叠指的是同工作区内超过一定数目的 session 自动折叠、收纳在一起"。
  **不是**折叠工作区；此前方向已修正。
- 现状：`renderWorkspace` 的 children 容器直接 `node.sessions.map(renderSession)` 全量直出，
  工作区会话很多时侧栏被刷屏。需要：> K 时只直出前 K 条，其余收纳进一行可展开容器行
  （"还有 N 个更早会话"）。
- 模型层（`buildSidebarViewModel` / `filterWorkspaceSidebarModel`）**不能截断**，
  否则搜索永远找不到折叠区里的会话 —— 拆分必须放渲染层。

## 证据指针（client.js，基于 fdd5bd6）
- 构建链路：`buildWorkspaceSidebarModel`（:1307）；`rowFor` 过滤（1345-1367）；
  `node.sessions` 构造 + `sortSessions`（1383-1389，排序函数 1368-1375）后挂 node（1394-1397）；
  unassigned 桶（1424-1430）；allSessions（1432-1440）。
- `buildSidebarViewModel`（1657-1682）；`filterWorkspaceSidebarModel`（1475-1500，模型子集）。
- 渲染：`renderSession`（3191-3239）；`renderWorkspace`（3246-3319），
  children 容器 3311-3317：先 childWorkspaces（3314）后 `node.sessions.map(renderSession)`（3315）。
- 通用容器行：`renderBucket`（3429-3446：chevron + mark + title + count + children），
  CSS 968-971（`-bucket-row` / `-bucket-mark` / `-bucket-title` / `-count`）。
- 展开状态模板（照搬对象）：`collapsedWorkspaces` —— `COLLAPSED_KEY`（:13）、
  `readCollapsedSet`（1222-1232）、useState（2303）、localStorage 持久化（2325-2329）、
  `toggleCollapsed`（2517-2524）、`isBucketOpen`（2529 = `searching || !collapsed.has(key)`）。
  注意其语义是"收起集合"（默认展开、记录收起）；本需求**默认折叠**，
  判定取反即可，整套机制照搬。
- `searching` 短路参照：`renderWorkspace` open（3247）= `searching || workspaceExpanded(node.id)`；
  `isGroupOpen`（2525-2528）；`isBucketOpen`（2529）。
- locale：插值风格参照 `'panel.hiddenCount'`（'{count} 个工作区已隐藏'，zh:43 / en:445）；
  新增键落点：zh 约 :283、en 约 :685 附近。
- 测试：模型层测试 71-103 / 273-373；渲染源码断言（`slice()` 切块）模式 682-685、724-725；
  locale 断言风格 666-667、710-718；`__test` 导出 5668-5697。
- 视图入口：3981-3982（flat）、3983-4000（kyoki / workspace / workspace-tree）。

## 任务范围
### In
1. 新增常量 `SESSION_OVERFLOW_THRESHOLD = 10`（注释写明：后续如需可调再走 viewOptions 菜单，不在本轮）。
2. `renderWorkspace` children 处拆分：`visible = sessions.slice(0, K)`、`rest = sessions.slice(K)`；
   `rest.length > 0` 时追加一个 overflow 容器行。
3. 复用/泛化 `renderBucket`：`renderBucket('bucket:overflow:' + node.id, t('sidebar.moreSessions', {count: rest.length}), rest.length, rest.map(renderSession), depth + 1)`。
4. 新增 `overflowExpanded` 状态管道（useState + localStorage JSON 数组，照搬 2303 / 2325-2329），
   默认空 = 折叠；key = `'bucket:overflow:' + workspaceId`；
   容器行 open 判定 = `searching || overflowExpanded.has(key)`（与 3247 / 2526 / 2529 短路一致）。
5. locale zh/en 各加 `'sidebar.moreSessions'`。
6. 测试：模型层断言 `node.sessions` 完整且顺序不变（>K 会话的工作区）；渲染源码断言容器行与拆分存在；
   locale 断言 zh/en 各一条；`readCollapsedSet` 对 `'bucket:'` 前缀的兼容不破坏。

### Out（不要做）
- 模型层（`buildSidebarViewModel` / `filterWorkspaceSidebarModel`）任何截断。
- flat 视图（3981-3982）改动 —— 保留完整列表作逃生口。
- unassigned 桶（已有自己的整桶折叠机制）改动。
- K 可调化 / viewOptions 菜单 —— 后续单独立项。
- 版本号、CHANGELOG、提交 —— 由 03 统一处理；本步**不提交**。

## 实现要点与已定决策
- K = 10；渲染层拆分是唯一切入点，模型层保持完整以保搜索可达。
- 阈值语义事实（接受，不必处理）：`sortSessions` 无 running 权重 —— pinned 永远在前是安全的；
  updated 排序下 running 但 updatedAt 老的会话可能掉到 K 之外，用户可从容器行点开。
- 展开状态语义与 `collapsedWorkspaces` 相反（默认折叠），持久化结构照搬（Set ↔ JSON 数组）。
- 新键 `'bucket:overflow:'` 前缀与既有 bucket key 风格一致；确认 `readCollapsedSet` / 持久化读写
  对该前缀无副作用（不破坏既有 key 的兼容）。
- `renderWorkspace` 的改动自动覆盖 kyoki / workspace / workspace-tree 三视图（入口 3983-4000）。

## 验收标准
### 命令
- `node --check client.js && node --check index.js` 通过。
- `node --expose-gc --test "test/*.test.mjs"`：0 fail（2 skipped 为基线），新增断言全绿。
### GUI 目验（经 plugin_manager 禁用/启用 + Ctrl+Shift+R 生效）
1. >10 会话的工作区：只直出前 10 条 + 一行"还有 N 个更早会话"（N 正确）。
2. 点击容器行 → 展开完整；再点 → 收起；刷新/重载后状态保持。
3. 搜索框输入折叠区会话的关键词 → 容器自动展开且该会话命中可见。
4. 折叠区里的运行中会话可从容器行点开。
5. ≤10 会话的工作区不出现容器行。
6. flat 视图仍是完整列表。
7. 控制台零报错。

## 约束与汇报
- 最小 diff，不动无关代码；不改 `.kwr-` 类名约定。
- 不提交、不推送、不动版本号（03 统一做）。
- Goal/TODO/Done 为 local-only：本步不动，由 03 更新。
- 完成后输出汇报：改动点清单（file:line）、新增/修改的测试、命令验收结果、GUI 目验逐项结果、
  与决策的任何偏差及原因。
