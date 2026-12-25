# 03 · 折叠遗留清理：host + client 两端一次性迁移删 true 留 false（回归③a）

## 你的角色

你是 KyokiWorkstationRelay 仓库的修复工程师。本任务同时改 Host `index.js` 与客户端 `client.js`
（含各自测试），为历史遗留的 `workspaceExpanded=true` 做一次性、带 marker 的迁移。
你只做本文件规定的范围。

## 仓库与环境

- 仓库根：`KyokiWorkstationRelay`。
- 客户端单文件：`client.js`；Host：`index.js`。
- 基线：v0.9.8（HEAD `edb7a1d`）+ 01、02 的 fix commit。开工先 `git status` / `git log
  --oneline -4` 确认；异常则停止汇报。
- DSH 0.3.0-rc.5；GUI `http://127.0.0.1:1793`；改动经 plugin_manager 禁用/启用 +
  Ctrl+Shift+R 生效。
- 本机"资料网"门禁：pwsh 命令前可能要求先做一次站点检索；web_search 余额不足（402）改用 bing。
- 常用命令：
  - 语法：`node --check client.js && node --check index.js`
  - 测试：`node --expose-gc --test "test/*.test.mjs"`（基线 318 tests / 316 pass / 0 fail / 2 skipped）

## 背景与现状

- 用户环境 11 个可见工作区**全带历史 `workspaceExpanded=true`**（旧行为遗留）；v0.9.8 的 01
  只阻止新钉开，从未清理存量，导致跨工作区切换时旧工作区不自动收起。
- 关键语义：`isWorkspaceExpanded`（`client.js:1530` 一带）中**显式 false 压过 holdsCurrent**。
  因此迁移必须"**删 true 键、保留 false 键**"——绝不能把 true 改写成 false（那会显式压住
  当前工作区的自动展开，制造新 bug）。
- 现存合法 true 写入源（新建会话/添加父工作区的 `persistWorkspaceReveal`，`client.js:2567-2569`、
  `2860` 一带）属契约内"明确动作"，迁移之后仍可正常写入 true，不受影响。
- host 端 `saveSidebarPreferences`（`index.js:425-454`）只能覆盖布尔值、**不能删键**，所以
  host 侧必须新增独立的一次性迁移函数。

## 证据指针（行号基于 edb7a1d，动手前先 grep 复核，以实际文本为准）

Host（`index.js`）：
- `L381-391` `loadGroupsDoc`：迁移链尾部——`return
  tryLegacyWorkspaceViewMigration(tryLegacyGroupingMigration(doc).doc).doc`，新迁移挂在这一层之外。
- `L394-423` `tryLegacyWorkspaceViewMigration`：**照抄的模式**——marker 检查 + 遍历 +
  `store.writePartitions` 落盘 + 返回 `{ doc, migrated }`。
- `L425-454` `saveSidebarPreferences`：证明其不能删键（只读，不改）。

Client（`client.js`）：
- `L1232` `LOCAL_PREFS_KEY`；`L1235-1246` `readLocalPrefs`（workspaceExpanded 在 L1241）；
  `L1248-1255` `writeLocalPrefs`。
- 模块加载期插入点：`writeLocalPrefs` 定义之后、组件挂载初始化 `useState`（`L2317`
  workspaceOverride 初始化）之前——保证内存 workspaceOverride 一开始就是清理后的。
- `L2427-2431`：合并处——tree 的 workspaceExpanded 先铺底、本地 override 优先（本地残留 true
  会复活 host 已清理的状态，所以**两端都必须清**）。
- `L1530-1544` 一带 `isWorkspaceExpanded`：语义只读参考，不改。

测试：
- Host：参照 `test/v06-host.test.mjs` `L82-98` 的 marker + writePartitions 模式新增用例。
- Client：`test/client-sidebar.test.mjs` 新增清理函数与合并不复活的用例。

## 任务范围

**In：**
1. Host：新增一次性迁移函数（建议名 `tryWorkspaceExpandedTrueClearedMigration`），新
   marker `view.workspaceExpandedTrueCleared`；挂进 `loadGroupsDoc` 链尾。
2. Client：模块加载期跑一次同语义清理并置一次性标记；清理函数挂进 `__test` 导出。
3. 两端各自的测试。

**Out：**
- 不改 `isWorkspaceExpanded`、`saveSidebarPreferences` 的既有语义。
- 不动 `persistWorkspaceReveal` 的合法 true 写入。
- 不清理 `groupExpanded`、`hiddenGroups`、`sidebarView`（无证据表明其遗留异常）。
- 不动命名（01）、排序（02）、动效（04）、版本号（05）。

## 实现要点与已定决策

1. Host 迁移语义（照 L394-423 模式）：
   - marker 存在 → `{ doc, migrated: false }` 直接返回（防重跑）。
   - 遍历 `doc.view.workspaceExpanded`：**value===true 的键删除，value===false 的键保留**，
     非布尔脏数据键一并丢弃并在 migrated 计数中说明。
   - 写入 `view.workspaceExpandedTrueCleared = { at: ISO 时间, cleared: 数量 }`，
     `store.writePartitions(next)` 落盘。
   - 挂链：`return tryWorkspaceExpandedTrueClearedMigration(
     tryLegacyWorkspaceViewMigration(tryLegacyGroupingMigration(doc).doc).doc).doc`。
2. Client 迁移语义：
   - 读 `LOCAL_PREFS_KEY`，对 `workspaceExpanded` 做同样的删 true 留 false；有变化才
     `writeLocalPrefs` 回写。
   - 一次性标记：独立 localStorage 键（建议 `${LOCAL_PREFS_KEY}.trueCleared.v1`），存在
     即跳过；清理与置标记要在 `writeLocalPrefs` 定义之后、`useState(readLocalPrefs()...)`（L2317）
     执行之前的模块加载期完成。
   - 清理函数保持纯函数可测（输入 prefs 对象 → 输出清理后对象与是否变化），side effect 封装在
     模块加载期的薄壳里。
3. 合并点（L2427-2431）不改代码，但测试要证明：host 已清、本地也已清之后，合并结果不会复活
   任何 true。
4. 测试要求：
   - Host：删 true 留 false；marker 防重跑（第二次调用不改动 doc）；`tree()` 载荷反映清理后的
     workspaceExpanded（参照 v06-host.test.mjs L82-98 模式）。
   - Client：清理函数删 true 留 false、丢脏数据；`isWorkspaceExpanded` 行为不受影响（显式
     false 仍压过 holdsCurrent）；合并不复活。
5. 全量测试必须全绿；禁止用 skip 压红。

## 验收标准

**命令：**
- `node --check client.js && node --check index.js` 通过。
- `node --expose-gc --test "test/*.test.mjs"` 全绿。
- `git diff --stat` 只含 `index.js`、`client.js`、`test/v06-host.test.mjs`、
  `test/client-sidebar.test.mjs`（按实际落点）。

**GUI 目验（plugin_manager 禁用/启用 + Ctrl+Shift+R 后）：**
- 首次加载后，历史遗留的 11 个工作区不再全部被钉开；仅当前工作区因 holdsCurrent 展开。
- 显式收起过的工作区（false）保持收起，不会被自动展开。
- 跨工作区切换时，旧工作区自动收起、新工作区自动展开。
- 新建会话 / 添加父工作区仍能合法钉开对应工作区（persistWorkspaceReveal 不受影响）。

## 约束与汇报

- 最小 diff；迁移逻辑只碰 `workspaceExpanded`；不顺手重构。
- 所有行号以 `edb7a1d` 为基准，动手前必须 grep 定位实际位置；01/02 已改 `client.js`，行号必
  有漂移。
- 验收通过后：提交一个独立 fix commit（信息含"回归③a/折叠遗留/workspaceExpanded 迁移"关键
  词），**不推送**。
- 遇到与本文冲突的现状，停止并汇报，不要自由发挥。
- 汇报内容：改动 hunks 摘要、测试输出尾部、GUI 目验结论、marker 键名、commit hash、遗留风险。
