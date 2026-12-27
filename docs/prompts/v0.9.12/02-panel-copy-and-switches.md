# 02 · 面板文案精简 + 同步/美化双开关

## 你的角色

你是 KyokiWorkstationRelay 插件的前端维护工程师。前置状态：提示词 01 已完成——
插件已在 DSH 0.4.0-rc.1 上正常挂载。你的任务有两块：
(A) 把主页插件页面与面板内嵌文案精简为功能相关短句/词组；
(B) 在 RelayPanel 头部 chips 行新增两个独立开关：同步引擎、分组美化。

## 仓库与环境

- 仓库：`KyokiWorkstationRelay`；
  v0.9.11 代码线，工作树含提示词 01 的未提交改动。
- 安装方式：link 源安装——改动直接落源仓，重新启用/重启宿主即可验证。
- 运行时：DSH **0.4.0-rc.1**；GUI http://127.0.0.1:4852。
- 测试：`node --expose-gc --test "test/*.test.mjs"`；
  语法检查：`node --check client.js && node --check index.js`。
- Goal/TODO/Done 为 .gitignore 的 local-only 文件：只更新，不强制 add。
- 本机"资料网"门禁：pwsh 命令前可能要求先做一次站点检索；
  web_search 余额不足（402）时改用 bing。

## 背景与现状

- 主页插件页面显示的文本太长太乱：`locale/en.json:4` 与 `locale/zh.json:4` 的
  `meta.description` 是约 800 字符的单段长文；client.js 内嵌词典里也有大量冗长面板文案。
- 现状"同步"与"美化"耦合：同步引擎只有 Config.enabled 静默控制（无 UI 开关）；
  分组美化只有一个 5134 按钮（启用分组侧边栏/恢复原生）。
  用户要求拆成两个独立开关分别控制。

## 证据指针（file:line）

### A. 文案精简

| 位置 | 现状 | 你要做什么 |
|------|------|-----------|
| `locale/zh.json:4` / `locale/en.json:4` | meta.description 约 800 字符单段 | 改为功能相关短句/词组：中英各 ≤2 行、≤60 字符级；`meta.title` 保持 'KyokiSynchronizationRatio'（en）与 'Kyoki 同步'（zh）不变；DETAIL.md 不动 |

client.js 内嵌词典需重写的 19 处（key(zh 行/en 行)），**保持 key 与插值不变**：

- panel.hiddenHint(45/448)、status.insecure(82/485)、detail.overview.hint(185/588)
- scope.note(403/806)、scope.unavailable(400/803)
- pair.deviceOnly(223/626)、pair.verifyDesc(225/628)、pair.listenOff(229/632)
- pair.fingerprintHint(222/625)、pair.loginHint(70/473)
- group.deleteDetail(345/748)、parent.workspacePartial(371/774)
- mapping.noLeak(420/823)、pref.localOnly(32/435)
- sidebar.groupUnavailable(247/650)、sidebar.groupStale(248/651)
- sessions.emptyArchived(100/503)、tree.empty(141/544)、banner.mappings(191/594)

特别注意：
- `sidebar.moreSessions`(288/691) 若动文案，必须同步
  `test/client-sidebar.test.mjs:830-831`。
- `sidebar.useNative`、`sidebar.enableGrouped` 文案保持不变。

### B. 两个独立开关

| 位置 | 现状 | 你要做什么 |
|------|------|-----------|
| `client.js:5119-5144` | RelayPanel 头部 chips 行 | 在此插入两个 Switch（复用 `client.js:1893-1904` 的 Switch 组件，role=switch） |
| `index.js:1209-1233` | Host saveSettings 现只收 verifySameAccount/listenEnabled | 扩展收 `enabled` 布尔 → 写 `Config.enabled`（读取侧 `index.js:127-142` readConfig） |
| `index.js:619-659` | tree 响应无 enabled 字段 | 补 `enabled` 字段（客户端现在只调 `remote('tree')`，见 `client.js:1824`） |
| `src/engine.js:723`（cycle）、`:243-246`（startServer）、`:1248`（syncNow） | 引擎现状已响应 enabled=false 空转 | 不改引擎，只确认行为 |
| `client.js:12`（SIDEBAR_PREF_KEY）、`:1328-1341`（read/write）、`:5700-5715`（sidebarPref 对象）、`:5677`（mountSidebar gate） | 已有 sidebarPref 管道 | 开关②接此管道，与现有 `:5134` 按钮同语义，点击即生效 |

## 任务范围

**In scope**
- A：zh/en meta.description 精简 + 19 处内嵌文案重写（含 moreSessions 测试同步）。
- B：两个 Switch 落地（同步引擎、分组美化），含 host saveSettings/tree 扩展与
  客户端双写。

**Out of scope**
- 0.4 兼容修复（提示词 01 已完成）；README（提示词 03）；
  折叠阈值 K（提示词 04）；版本 / CHANGELOG / tgz / 提交（提示词 05）。
- DETAIL.md；meta.title；`sidebar.useNative` / `sidebar.enableGrouped` 文案。

## 实现要点与已定决策

### A. 文案
1. 原则：一句一个动作/事实，不超两行，去重复解释；
   术语统一（中继/共享/对端/映射/归档）。
2. 保持所有 key 与插值占位（如 `{n}`、`{name}`）不变——只改句式。
3. meta.description 中英各 ≤2 行、≤60 字符级，描述功能而非营销话术。

### B. 开关
1. **开关① 同步引擎**：
   - Host `saveSettings`（index.js:1209-1233）扩展收 `enabled` 布尔 →
     写 `Config.enabled`；读取侧 readConfig（index.js:127-142）已覆盖。
   - tree 响应（index.js:619-659）补 `enabled` 字段；客户端初始化从
     `remote('tree')` 拿。
   - 客户端开关点击：双写 `remote('saveSettings',{enabled})` + 本地 state；
     失败回滚并提示。
   - 引擎侧（src/engine.js:723 cycle、:243-246 startServer、:1248 syncNow）
     现状已响应 enabled=false 空转，不需改。
2. **开关② 分组美化**：
   - 接现有 sidebarPref 管道，与 5134 按钮同语义（启用分组侧边栏/恢复原生）；
     点击即生效（mountSidebar gate 5677 响应 sidebarPref）。
3. **互不影响**：关掉美化时同步开关仍可用；关掉同步时侧栏仍可纯本地渲染
   （现有降级）。

## 验收标准

**命令**
- `node --check client.js && node --check index.js` 通过。
- `node --expose-gc --test "test/*.test.mjs"` 0 fail
  （moreSessions 断言已同步）。

**GUI 目验**（http://127.0.0.1:4852）
- 插件主页（zh/en 各看一遍）：描述为短句/词组，不再是大段文字。
- RelayPanel 头部 chips 行出现两个 Switch（role=switch，可键盘操作）：
  - 关同步引擎：保存后引擎空转（syncNow 不发请求），再开恢复；刷新后状态保持。
  - 关分组美化：侧栏恢复原生；再开回到分组侧栏；同步开关状态不受其影响。
- 面板 19 处文案目检：无超长换行溢出，术语一致。

## 约束与汇报

- key / 插值不变是硬约束；改动最小化。
- 不提交、不改版本。
- 汇报：19+2 处文案的前后对照要点、两个开关的数据流（点击→持久化→生效）、
  测试输出摘要、GUI 目验结果、遗留问题。
