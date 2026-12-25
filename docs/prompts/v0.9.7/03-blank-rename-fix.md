# 03 · blank 遮蔽重命名修复（TODO-007 #1）+ 归档定向提示可选增强（#2）

## 你的角色

你是 KyokiWorkstationRelay 仓库的执行工程师，负责本轮 v0.9.7 的会话标题显示修复：被手动重命名的"空会话"必须显示新名字；顺带完成归档失败的定向提示可选增强，并把"归档根会话标题机制可靠"的结论记录进 TODO-007 关闭说明。本会话改 client.js，**与 02 严格串行**。

## 仓库与环境

- 仓库根：`KyokiWorkstationRelay`
- 客户端单文件：`client.js`（5647 行）；DSH 0.3.0-rc.5；GUI http://127.0.0.1:1581
- 命令：`node --check client.js`；`node --expose-gc --test "test/*.test.mjs"`（以 01/02 完成后的实际基线为准）
- 环境注意：本机有"资料网"门禁，pwsh 命令前可能要求先做一次站点检索；`web_search` 余额不足时改用 bing。

## 背景与现状

插件侧栏会话标题函数 `sessionTitleOf` 当前把 `blank → blankLabel` 判断放在 title 之前：一个还没有任何消息的会话（blank=true）被手动重命名后，侧栏仍显示"新会话"。宿主原生 `displayTitleOf` 是 title 优先，插件顺序需对齐。

TODO-007 另两项已核实：**#2 archiveAllSessions 的数组契约假设正确**（仅做可选增强）；**#3 归档根会话标题机制可靠**（不改代码，只记录结论）。

## 证据指针（行号为撰写时锚点，以实际文本为准）

### #1 blank 遮蔽（确凿，要修）

- 宿主侧（DSH 0.3.0-rc.5 安装内源码）：
  - `blank` 由 sessionListMetadata 投影维护，init=true、唯一翻转点是 `turn/start`：`dsh-session-query/src/list-metadata.ts:18,31`
  - rename 只追加 `session/title` 事件，不影响 blank：`dsh-session-title/src/index.ts:457–472`；RPC `dsh-api-session-controller/src/commands.ts:201–216`
  - client 侧 blank 只降不升：`client/sessions/manager.ts:819,853–855`
  - 原生 `displayTitleOf` 为 title 优先：`client/sessions/service.ts:124–131`
- 插件侧：
  - `sessionTitleOf` 现行为 `client.js:1119–1126`：`blank → blankLabel` 在 title 之前
  - 调用方共用该函数：`client.js:1309–1310、4209、5152` 等；tooltip `sessionTooltipOf`（`1128–1130`）随之受益
  - `__test` 导出面 `client.js:5626` 附近

### #2 archiveAllSessions（假设正确，仅可选增强）

- 宿主契约：`workspaces.archiveAllSessions(workspaceId): Promise<readonly SessionId[]>`（`dsh-api-workspace-controller/src/client/service.ts:101、177–181`）
- 失败形态是 throw，`code==='workspace/sessions-active'` 且一个都不归档：`dsh-workspace/src/index.ts:513–520`
- 原生菜单处理器 `.then(archived.length)` 通知、`.catch` 识别 WorkspaceArchiveError：`dsh-client-ui-workspace/src/client/index.ts:360–376`
- 插件调用处：`client.js:2734–2744`（archiveAllWorkspaceSessions）——数组假设正确，**主流程无需改**

### #3 归档根会话标题（可靠，不改）

- 归档只把 id 追加进 registry 的 archivedSessionIds，不移出列表：`dsh-workspace/src/index.ts:442–444,468–491`；`dsh-api-session-controller/src/list.ts:110–143`；`client/sessions/service.ts:62–71`
- byId 保留含归档的全部行，标题可查；仅两个边角"未命名"：cold 行无 cwd 被 Host 丢弃（list.ts:122）、列表未加载完瞬态

## 任务范围

**In scope**
1. `sessionTitleOf`（约 1119–1126）顺序对齐原生：**`title → displayTitle(≠sessionId) →（blank ? blankLabel : t('sidebar.untitled')）`**，即 blank 兜底放到 title/displayTitle 之后。
2. 测试：补用例——blank=true 且 title 存在 → 显示 title；blank=true 且无 title → 显示 blankLabel（顺带确认 blank=false 无 title → `t('sidebar.untitled')` 不回归）。
3. #2 可选增强：`archiveAllWorkspaceSessions`（约 2734–2744）catch 分支中，若 `error?.name==='WorkspaceArchiveError'` 或 `error?.code==='workspace/sessions-active'`，给出"有活跃会话未归档"定向提示；否则维持通用提示。需要新增 locale key 时按现有风格补 zh/en。
4. 在 TODO-007 关闭说明里记录 #3 结论（机制可靠、两个边角来源），**不改任何相关代码**。

**Out of scope**
- 不改宿主侧任何文件；不改 blank 的维护逻辑。
- 不动 archiveAllSessions 主流程与调用参数。
- 不动版本号；不做任何 git 提交/推送。

## 实现要点与已定决策

- 只调顺序，不改 blankLabel 文案与 `t('sidebar.untitled')` 的使用方式；调用方（1309–1310、4209、5152 等）无需逐个改。
- displayTitle 与 sessionId 相同的回退判定保持与现有一致（若现有代码已有该判断，沿用之）。
- 定向提示走现有通知机制（toast/notice，以 client.js 现状为准）；key 命名沿用现有 locale 风格。
- 最小 diff。

## 验收标准

1. `node --check client.js` 通过。
2. `node --expose-gc --test "test/*.test.mjs"` 全绿、0 fail；新增用例覆盖两个标题场景。
3. GUI 冒烟：硬刷新后控制台无报错；blank=true 会话被重命名后侧栏显示新名（完整目验由 04 做）。
4. TODO-007 关闭说明已写入：#1 修复摘要、#2 增强说明、#3 结论。

## 约束与汇报

- 只改 client.js 与 TODO 文档；与 02 严格串行。
- 锚点漂移先 grep 定位；对不上就停止并汇报。
- 完成后汇报：diff 摘要、测试变化、#2 增强的实际行为、TODO-007 关闭说明落点。
