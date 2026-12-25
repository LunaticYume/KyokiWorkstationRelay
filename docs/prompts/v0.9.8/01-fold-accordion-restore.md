# 01 · 回归①：恢复工作区手风琴折叠（openSession 不再钉死显式展开）

## 你的角色

你是 KyokiWorkstationRelay 仓库的执行工程师，负责本轮 v0.9.8 的回归①修复：恢复「默认折叠 + 仅当前工作区自动展开」的手风琴观感。根因与修法已定，你只负责按本提示词落地最小 diff 与配套测试。本会话改 `client.js`，**与 02/03 严格串行**（不得同时进行）。

## 仓库与环境

- 仓库根：`KyokiWorkstationRelay`
- 当前 HEAD：`aeee3c4`（v0.9.7 发布提交），本地领先 origin/main 3 提交、未推送，工作树干净
- 客户端单文件：`client.js`（5661 行；类名前缀 `.kwr-` + 占位词，下文以 `.kwr-…-` 表示，实际文本以仓库为准）
- DSH 0.3.0-rc.5；GUI http://127.0.0.1:1793；改动经 plugin_manager 禁用/启用 + Ctrl+Shift+R 硬刷新生效
- 常用命令：
  - 语法检查：`node --check client.js && node --check index.js`
  - 全量测试：`node --expose-gc --test "test/*.test.mjs"`（基线 313 tests / 311 pass / 0 fail / 2 skipped）
- 环境注意：本机有"资料网"门禁，pwsh 命令前可能要求先做一次站点检索；`web_search` 余额不足（402）时改用 bing。

## 背景与现状

侧栏工作区折叠是一个三态状态机：

- `isWorkspaceExpanded`（`client.js:1482-1486`）：**显式布尔偏好恒赢**；该工作区无记录时回落 `holdsCurrent`——"当前主视图会话所在工作区"自动展开，其余折叠。
- `currentSessionWorkspaceId`（`:1512-1520`）：经 retainedBy.mainView>0 找当前会话再映射 workspace。
- 破坏点：`openSession`（`:2541-2553`）的 `:2548` 对**每一次点击会话**调用 `persistWorkspaceReveal`（`:2514-2523`），后者把工作区钉成显式 `override=true`（写 localStorage + Host saveSidebarPreferences）。显式偏好恒赢 → 凡是点开过会话的工作区都被永久钉开，永不自动收起，手风琴观感消失。

契约依据（CHANGELOG 0.6.0）：自动展开只应发生在"明确动作"（新建会话、归入分组、新建/移动分组、添加父工作区），**打开已有会话不在其列**。`persistWorkspaceReveal` 的其余调用点均属契约内，保留。git 考古：折叠状态机自 0.9.3 起未变，根因早于 v0.9.5；用户按回归报告，按现状修。

## 证据指针（行号为撰写时锚点，以实际文本为准）

- 折叠判定：`client.js:1482-1486` `isWorkspaceExpanded`；`:1512-1520` `currentSessionWorkspaceId`；消费处 `:2376-2381`（`currentWorkspaceId` 与 `workspaceExpanded` 包装）
- 分组链揭示：`:2495-2513` `revealGroupChain`（只处理分组 collapsed，**不碰 workspaceExpanded**；`:2496` 对空 groupId 早退）
- 破坏调用族：`:2514-2523` `persistWorkspaceReveal`（本体保留，其余调用点要用）
- 破坏点：`:2541-2553` `openSession`，问题行 `:2548`
- 契约内调用点（**一律保留**）：`startSession :2557`、归入/新建分组 `:2627`/`:2646`、`addParentWorkspace :2781`、移动分组 `:2982`（以 grep `persistWorkspaceReveal` 全量结果为准）
- 测试契约：`test/client-sidebar.test.mjs:164-167`（显式偏好恒赢 / 未记录非当前=折叠 / 显式折叠的当前工作区不自动打开）
- `__test` 导出面：`client.js:5643-5653` 附近

## 任务范围

**In scope**

1. 修改 `openSession`（`:2541-2553`）：删除 `:2548` 对 `persistWorkspaceReveal` 的调用，改为仅揭示分组链。示意（以实际文本为准做最小 diff）：

   ```js
   // 改前（:2548）
   if (row.workspaceId) persistWorkspaceReveal(row.workspaceId, workspaceGroups[row.workspaceId] || null).catch(showError)
   // 改后
   if (row.workspaceId) revealGroupChain(workspaceGroups[row.workspaceId] || null).catch(showError)
   ```

   保留原有 `row.workspaceId` 守卫与 `.catch(showError)`；try/catch 结构不变。
2. `persistWorkspaceReveal` 本体（`:2514-2523`）与其余全部调用点保持原样。
3. 补测试（`test/client-sidebar.test.mjs`）：
   - 源码级回归断言：截取 `const openSession = (row) => {` 到 `const startSession` 的源码区间，断言其中**不含** `persistWorkspaceReveal`、**包含** `revealGroupChain`。
   - 模型层回归用例：以一条命名用例显式固化"切换当前会话后、无显式偏好的旧工作区回落折叠"语义（`isWorkspaceExpanded({}, 'w-old', false) === false`；即使与 `:164` 断言等价，也以独立用例名承载回归语义）。

**Out of scope**

- 不改 `isWorkspaceExpanded` / `currentSessionWorkspaceId` 状态机本体。
- 不动任何契约内 `persistWorkspaceReveal` 调用点。
- 不处理回归②（02 负责）与 grip（03 负责）。
- 不动版本号；不做任何 git 提交/推送（提交由 04 统一做）。

## 实现要点与已定决策

- 已定修法：**openSession 只保留 revealGroupChain，不再写 workspaceExpanded**；自动展开交还 `holdsCurrent`。不得改成"延迟清除 override""定时失效"等其他方案。
- 边界（已定）：用户显式折叠当前工作区后再点其中会话，按契约保持折叠——显式偏好恒赢，现有逻辑自然成立；`:167` 用例必须继续通过，不得为通过冒烟而削弱该语义。
- 打开会话后其所在工作区经 `holdsCurrent` 自动展开、旧工作区（无显式偏好）自动收起，即为修复目标行为；不要再引入任何写 workspaceExpanded 的路径。
- 最小 diff；类名占位词与行号以实际文本为准。

## 验收标准

1. `node --check client.js && node --check index.js` 通过。
2. `node --expose-gc --test "test/*.test.mjs"` 全绿、0 fail（总数较基线 313 增加）；`:164-167` 原有用例继续通过；新增断言生效。
3. GUI 冒烟：经 plugin_manager 禁用/启用 + Ctrl+Shift+R 后控制台无报错；打开会话 A（工作区 W1 展开）→ 切到会话 B（W2）→ 若 W1 无显式偏好则自动收起；显式折叠的当前工作区不被自动打开。
4. 完整 GUI 目验由 04 统一执行并记录，本会话只做上述冒烟。

## 约束与汇报

- 只改 `client.js` 与 `test/client-sidebar.test.mjs`；与 02/03 严格串行。
- 锚点漂移先 grep（`persistWorkspaceReveal`、`revealGroupChain`、`openSession`）定位；对不上就停止并汇报。
- 如遇与"已定决策"冲突的现实（例如删除调用后当前工作区不再自动展开），停止该分支并汇报，不要擅自更改决策。
- 完成后汇报：diff 摘要、测试总数变化、新增用例名、GUI 冒烟观察、遗留风险。
