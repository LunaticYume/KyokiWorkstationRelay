# KyokiWorkstationRelay v0.9.12 执行提示词包

本包含 1 份说明（本文件）+ 5 份自包含执行提示词，供后续**全新会话**严格按
`01 → 02 → 03 → 04 → 05` 顺序执行。每份提示词自带全部背景、证据指针（file:line）
与验收标准，执行会话无需访问本规划对话。

## 一、背景

- DSH 已升级至 **0.4.0-rc.1**（cordis_inspect `Runtime.getVersion` 实测）。
- 本插件 v0.9.11（HEAD `2078174`）的 `package.json` 声明 `engines.dsh: "^0.3.0-rc.1"`。
  预发布版本参与区间匹配，`^0.3.0-rc.1` 拒绝 0.4.0-rc.1：
  `plugin_manager list_bundles` 报 `error.code=incompatible-version`，rows=[],
  插件被整体跳过、未挂载（`Config.listConfigs(name)` 为空）。
- 用户五项需求：
  1. 兼容 0.4 RC 的接口变更（host workspace-environment v3、服务键 `:` 迁移、
     archiveAllSessions 移除）;
  2. 主页插件页面文案（zh/en）太长太乱，精简为功能相关短句/词组；
  3. 拆分同步功能与美化功能，增加两个独立开关分别控制；
  4. README 改为先介绍美化功能、之后介绍同步功能；
  5. 折叠阈值应为 >5（K=5）而不是 >11（K=10），并在详情页添加独立数字控制自定义 K。
- 用户明确要求："只做提示词，不改代码"——规划阶段只产出提示词文本，
  全部代码/文档改动发生在后续执行会话。

## 二、决策表

| # | 主题 | 已定决策 | 理由 / 依据 |
|---|------|----------|-------------|
| 1 | engines 声明 | `engines.dsh` 改为 `"^0.4.0-rc.1"` | dsh-version.md：预发布参与匹配，下界照抄运行版（含预发布后缀）。**不做 0.3/0.4 双兼容**：0.4 的 environments API 在 0.3 不存在，双兼容需运行时分叉，不值得 |
| 2 | 工作区目录 | 一律改用 `ctx.workspaceRegistry.environments.mainDirectory(ws.defaultEnvironmentId)` | host workspace-environment v3：`Workspace.path` 已删除；`WorkspaceView.path` 虽保留但仅等于默认环境主目录 |
| 3 | 工作区状态 | 用插件自己的 fs 检查替代 `Workspace.status()` | 该方法已删除，现状 `index.js:82-84` 静默退化为永远 `'ok'` |
| 4 | 服务键 | `remote.desktopFiles`→`remote:desktopFiles`、`uiSession.sessionStatus`→`uiSession:sessionStatus` | `:` 取代 `.`；当前 P19 兼容层静默可用，后续破坏版本必坏，趁早迁移；性访问不变 |
| 5 | archiveAllSessions | 在插件自有 relay 命名空间新增 host 端 `archiveAllSessions({workspaceId})`，客户端改走 `remote('archiveAllSessions')` | 0.4.0-rc.1 client uiWorkspace 契约实证无此方法（typeof 守卫使菜单静默隐藏）；宿主 workspaceRegistry 行 active 且有归档全部能力 |
| 6 | 文案 | 一句一个动作/事实、不超两行、去重复解释；术语统一（中继/共享/对端/映射/归档）；保持 key 与插值不变 | 用户需求 2 |
| 7 | 开关 | 复用现有 Switch 组件（role=switch）；同步开关走 `saveSettings({enabled})` + tree 响应补 `enabled`；美化开关走 sidebarPref 管道；两开关互不影响 | 用户需求 3 |
| 8 | README | 只重排与微调衔接句，不改事实 | 用户需求 4 |
| 9 | 阈值 K | 默认 5；走 sidebarView 管道，clamp 3–50，非数回退；详情页数字控制，失败回滚 | 用户需求 5 |
| 10 | 版本与提交 | 全部折入 **0.9.12**；本地拆分提交、**不推送** | 仓库现状：本地领先 origin/main 3 提交未推送，继续保持 |

## 三、执行顺序与理由

严格串行 `01 → 02 → 03 → 04 → 05`：

1. **01-dsh-04rc-compat**：让插件先能在 0.4.0-rc.1 挂上，是一切后续验证的前提；
   改动 index.js / client.js。
2. **02-panel-copy-and-switches**：同样改 index.js / client.js，与 01 串行避免同文件冲突。
3. **03-readme-beautify-first**：纯文档（只动 README.md），夹在代码任务之间无冲突。
4. **04-overflow-threshold-config**：最后一批 index.js / client.js 代码改动。
5. **05-verify-and-commit**：版本折入 0.9.12、CHANGELOG、重建 tgz、全量测试、
   GUI 目验、本地拆分提交、更新 TODO/Goal/Done。

## 四、总验收清单

- [ ] `plugin_manager` disable→enable 后无 `incompatible-version`，rows 非空；
      `Config.listConfigs(name)` 非空。
- [ ] 侧栏 / 树 / 同步实际工作；archive-all 替代路径真实触发。
- [ ] meta.description（zh/en）精简为 ≤2 行短句；面板内嵌 19 处文案全部重写且
      key / 插值不变。
- [ ] RelayPanel 头部 chips 行出现两个独立 Switch（同步引擎、分组美化），互不影响。
- [ ] README 美化章节在前、同步章节在后，事实无增删。
- [ ] 默认 K=5；详情页数字控制可自定义 K（3–50），失败回滚。
- [ ] `node --expose-gc --test "test/*.test.mjs"` 全绿
      （基线 322 tests / 320 pass / 0 fail / 2 skipped；新增/变更断言同步更新）。
- [ ] `node --check client.js && node --check index.js` 通过；
      `node scripts/pack.mjs` 重建 tgz 成功。
- [ ] 六处版本锚点全部更新为 0.9.12；CHANGELOG 新增 `## 0.9.12`。
- [ ] 本地拆分提交完成、**未推送**；TODO/Goal/Done 已更新。

## 五、使用说明

1. 为每份提示词开一个**全新会话**（避免上下文污染），把对应 `.md` 全文粘贴为首条指令。
2. 严格按 01→05 顺序；上一份验收通过后再开下一份；不要跳步、不要合并执行。
3. 每份执行完毕，按该份"约束与汇报"一节汇报结果。
4. 提示词中的行号是 v0.9.11（HEAD `2078174`）的实证指针；若执行前工作树有漂移，
   先核对行号再动手。
5. 本机"资料网"门禁：pwsh 命令前可能要求先做一次站点检索；
   web_search 余额不足（402）时改用 bing。
