# 01 · DSH 0.4.0-rc.1 兼容修复

## 你的角色

你是 KyokiWorkstationRelay 插件的维护工程师。你的唯一任务：让本插件在
DSH 0.4.0-rc.1 上重新挂载并恢复全部既有功能。只做兼容修复——不做任何文案、
README、阈值或版本改动（那些属于后续提示词）。

## 仓库与环境

- 仓库：`KyokiWorkstationRelay`；
  HEAD `2078174`（v0.9.11），本地领先 origin/main 3 个提交、未推送，工作树干净。
- 安装方式：link 源安装——改动直接落源仓，重新启用/重启宿主即可验证。
- 运行时：DSH **0.4.0-rc.1**（cordis_inspect `Runtime.getVersion` 实测）；
  GUI http://127.0.0.1:4852。
- 测试：`node --expose-gc --test "test/*.test.mjs"`
  （基线 322 tests / 320 pass / 0 fail / 2 skipped）。
- 语法检查：`node --check client.js && node --check index.js`。
- Goal/TODO/Done 为 .gitignore 的 local-only 文件：只更新，不强制 add。
- 本机"资料网"门禁：pwsh 命令前可能要求先做一次站点检索；
  web_search 余额不足（402）时改用 bing。

## 背景与现状

DSH 升级到 0.4.0-rc.1 后，`plugin_manager list_bundles` 中本插件
`error.code=incompatible-version`（requirements `^0.3.0-rc.1` vs runtime
`0.4.0-rc.1`），rows=[] 被整体跳过，`Config.listConfigs(name)` 为空、未挂载。
除 engines 区间外，0.4 RC 还有三类已核实的接口破坏需要修复（见下）。

## 证据指针（file:line）

| 位置 | 现状 | 你要做什么 |
|------|------|-----------|
| `package.json` engines.dsh | `"^0.3.0-rc.1"` | 改为 `"^0.4.0-rc.1"` |
| `index.js:92` | serializeWorkspace 仍读 `Workspace.path`（已删除，path 变永远空串） | 改用 `ctx.workspaceRegistry.environments.mainDirectory(ws.defaultEnvironmentId)` |
| `index.js:227-228` | onBackgroundImport → sessionSync.handleInbound 落盘目录同病 | 同上，改走 environments.mainDirectory |
| `index.js:330` | rawWorkspaces() 取目录方式已失效 | 同上；下游 `index.js:843`（groupShareCandidate）、`index.js:1498`（mappingProfiles）、`index.js:1310`（getWorkspaceDescriptor）连带修复，直到 `src/session-sync/background.js:269` takeover/materialize 守卫不再被拒 |
| `index.js:82-84` | `workspace.status()` 已删除，静默退化为永远 `'ok'` | 用插件自己的 fs 检查（目录存在且可读）替代 |
| `client.js:5614` | inject `'remote.desktopFiles'` | 改 `'remote:desktopFiles'` |
| `client.js:5630` | `service('remote.desktopFiles')` | 改 `service('remote:desktopFiles')` |
| `client.js:5631` | `service('uiSession.sessionStatus')` | 改 `service('uiSession:sessionStatus')` |
| `index.js:1852-1932` 一带 | 插件自有 relay 命名空间的 host 端 remote API | 新增 `archiveAllSessions({workspaceId})`，调宿主 workspaceRegistry 的归档全部实现 |
| `client.js:2846-2850`、`:3770` 一带 | archiveAllWorkspaceSessions 依赖的 client uiWorkspace.archiveAllSessions 在 0.4.0-rc.1 已不存在（typeof 守卫使菜单静默隐藏） | 改走插件自有 `remote('archiveAllSessions')`，保留 typeof 守卫与失败提示 |

另：全仓 grep 点号服务键字符串（`'xxx.yyy'` 形式），与上表一并核对迁移，不要遗漏。

## 任务范围

**In scope**
- `package.json` 的 `engines.dsh` 改为 `"^0.4.0-rc.1"`。
- 修复上表全部破坏点（目录、状态、服务键、archiveAllSessions）。
- 全仓 grep 核对残留点号服务键。
- 跑语法检查与测试套件；重新启用插件并做 GUI 目验。

**Out of scope（明确不做）**
- 任何文案 / locale 改动（提示词 02）；README（提示词 03）；
  折叠阈值 / 详情页控件（提示词 04）；版本号 / CHANGELOG / tgz / 提交（提示词 05）。
- 下列已实证**不受影响**的接口，不要动：
  - `workspaces.list` / `WorkspaceView` 形状只增不删（新增 `defaultEnvironmentId`）；
  - `workspaces.create({path})/rename/delete`、
    `uiWorkspace.openSession/startSession/pickDirectory/openWorkspace/forkSession/archiveSession(id,{stopActivity})/unarchiveSession` 签名保持；
  - 无 `ctx.on/once` 布尔第三参；无 timer 使用（原生 setInterval）；
  - 不监听 `workspace/session-stop`；无 `session/search`、`sessionSearch` 使用；
  - `workspace.rename` 相关是插件自有词典 key 与自有组件。

## 实现要点与已定决策

1. **engines**：预发布参与匹配，下界照抄运行版含预发布后缀 → `"^0.4.0-rc.1"`。
   不做 0.3/0.4 双兼容（0.4 的 environments API 在 0.3 不存在，
   双兼容要运行时分叉，不值得）。
2. **取目录**：所有需要工作区目录的地方，先取 `ws.defaultEnvironmentId`，
   再调 `ctx.workspaceRegistry.environments.mainDirectory(...)`。
3. **状态检查**：删掉对 `workspace.status()` 的依赖，用插件自己的 fs 检查
   （目录存在且可读）给出等价布尔。
4. **服务键**：`:` 取代 `.`，性访问方式不变，只改字符串键。
5. **archiveAllSessions**：在 index.js 的 relay 命名空间（1852-1932 一带）新增
   host 端 `archiveAllSessions({workspaceId})` → 调宿主 `workspaceRegistry`
   的归档全部实现（宿主 workspaceRegistry 行 active 且有此能力）；
   client.js 的 archiveAllWorkspaceSessions（2846-2850、3770 一带）改走
   `remote('archiveAllSessions')`，保留 typeof 守卫与失败提示。

## 验收标准

**命令**
- `node --check client.js && node --check index.js` 通过。
- `node --expose-gc --test "test/*.test.mjs"`：0 fail
  （基线 320 pass / 2 skipped；若因行为修复需更新断言，说明理由）。
- 全仓 grep 无残留 `.` 形式服务键。

**GUI 目验**（http://127.0.0.1:4852）
- `plugin_manager` 对本插件 disable→enable：`list_bundles` 无
  `incompatible-version`，rows 非空。
- `Config.listConfigs(name)` 非空。
- 侧栏 / 树 / 同步实际工作（工作区树与会话列表出现，同步状态正常）。
- archive-all 替代路径真实触发（菜单可见、点击后归档全部生效，失败有提示）。

## 约束与汇报

- 最小 diff：只碰上表与直接连带点，不顺手重构。
- 不提交、不改版本、不动 tgz——本任务结束时工作树只含源码改动。
- 完成后汇报：改动文件清单、每个破坏点的修法一句话、命令验收输出摘要、
  GUI 目验结果、遗留风险。
