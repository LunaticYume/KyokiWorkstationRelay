# KyokiWorkstationRelay v0.9.9 三项回归修复 · 执行提示词包

> 本目录是给"全新会话"使用的自包含执行提示词。一份文件 = 一项任务，按编号顺序执行；
> 不要把多份提示词同时交给同一会话，也不要跳序。

## 背景

v0.9.8（HEAD `edb7a1d`）发布后，用户报告三项新回归（原话情绪已任务化）：

1. **乱跳**："点击多session之后，会病态的乱跳，我找不到是哪一个，更分不清了。"
2. **命名**："新建session之后，默认马上命名为工作区的名字，我要的是原来那种第一次应该
   根据第一轮对话开始之后自动总结的短ID。"
3. **动效**："现在的动效怎么没有浪涌了，怎么又改回丑的要死的旋转呼吸灯。"

用户明确要求"只做提示词，不改代码"——本包即提示词阶段的全部交付物；代码改动发生在执行阶段。

## 根因摘要（均已核实）

### 回归① · 命名与"分不清"
- v0.9.6（`86aefe3`）引入 `displayTitle` 回退；v0.9.7（`b0c0a8a` 的 03）把 blank 兜底挪到
  `displayTitle` 之后。现状 `sessionTitleOf`（`client.js:1136-1143`）：
  `title → displayTitle(≠sessionId) → blank→blankLabel → t('sidebar.untitled')`。
- 新建会话 `blank=true、title=undefined` → 落到 `displayTitle`＝工作区目录 basename；
  goal/agent 会话（无 user 消息 → 永远无 title）同样显示目录名 → 同一工作区所有无标题会话同名。
- 原生 DSH 从不用 `displayTitle` 做行标签（asar 证据：service.ts displayTitleOf、tree
  sessionTitle、渲染处）：blank→"新会话"、无标题非 blank→"未命名"。

### 回归② · 点击乱跳
- `5a46c52` 引入 `lastAccessAt`：openSession 每次点击记录 → setLastAccessAt → useMemo 依赖命中
  （`client.js:2422`）→ 模型重建 → `sortSessions` 用 `max(lastAccessAt, updatedAt)`（1384-1386）
  把刚点击的行浮顶 → 每次点击必重排；且被点过的会话永久浮在"最近活动但未点"的会话之上。

### 回归③a · 折叠遗留
- 用户环境 11 个可见工作区全带历史 `workspaceExpanded=true`（旧行为遗留）；v0.9.8 的 01 只阻止
  新钉开，未清理存量。
- `isWorkspaceExpanded`（`client.js:1530` 一带）语义：显式 `false` 压过 `holdsCurrent` →
  迁移必须"删 true 键、保留 false 键"，绝不能把 true 改写成 false。

### 回归③b · 动效观感
- 用户系统启用"减少动态效果"（v0.9.7 验收记录证实），运行行实际渲染 reduce-motion 静态样式
  （`client.js:1100`）：左竖条 + 整行 3px 内嵌描边环 + 32/36px 内发光晕——旧"呼吸灯"观感的静态残影。
- allow-motion 下浪涌健在：`1095` running::after 渐变 + `animation:kwr-halo-surge 2.3s linear
  infinite`；`1097-1098` keyframes；`1096` completed sweep forwards。grep 无 breathe/pulse/glow 残留。

## 已定决策表

| # | 决策 | 关键约束 |
|---|------|----------|
| ① | `sessionTitleOf` 改为 `title →（blank ? blankLabel : shortIdOf(sessionId)）`；完全移除 displayTitle 的使用；新增 `shortIdOf`（去 `session-` 前缀取 UUID 首段 8 位；无前缀取原串首段 8 位）；tooltip 保持 `label + ' · ' + 完整 id` | 调用点签名不变（1368-1369 / 4286 / 5220）；displayTitle 在 5472/5514/5520 的中继共享映射不动 |
| ② | 完整回退 `lastAccessAt` 特性（删除清单见 02）；sortSessions updated 分支恢复 v0.9.7 单行比较 | 唯一有意偏差：保留 `parseTimestamp`（1129-1134）及 rowFor（1375）对 updatedAt 的防御解析与其 ISO 测试用例（防御性、对数值零行为变化） |
| ③a | host + client 两端各做一次性迁移："删 true 键、保留 false 键"；host 用新 marker（`view.workspaceExpandedTrueCleared`）照 `tryLegacyWorkspaceViewMigration` 模式；client 模块加载期清理 localStorage 并置一次性标记 | 两端都要做（合并 2427-2431 本地优先，只清 host 会被本地残留 true 复活）；persistWorkspaceReveal 的合法 true 写入不受影响 |
| ③b | 只改 `client.js:1100` 一行：reduce 块内 running/completed ::after 只保留左竖条 box-shadow，删除 `inset 0 0 0 3px` 环与 `inset 0 0 32/36px` 光晕 | `{animation:none;background:none}` 逐字保留（test 746 正则锁定）；allow-motion 一行不动 |
| 05 | 折入 **0.9.9**：六处版本落点 + CHANGELOG `## 0.9.9` + 重建 tgz + 本地提交、**不推送** | 版本落点：package.json、index.js VERSION、README 当前版本与包名、test/ids.test.mjs、test/pack.test.mjs |

## 执行顺序（严格串行）

`01 → 02 → 03 → 04 → 05`

- 01、02、04 都改 `client.js` 单文件，必须串行，避免行号漂移互相冲突。
- 03 同时改 `index.js` + `client.js`，排在中间。
- 05 是统一验收 + 发版，必须最后。
- 提交策略：**01–04 各自验收通过后立即做一个独立 fix commit**（信息含回归编号）；05 核对历史后做
  版本/CHANGELOG/tgz 的 release commit。全程不推送。
- 每份执行完必须先通过命令验收（语法 + 测试全绿）再开始下一份。

## 总验收清单（05 负责逐项目验）

1. **稳定性**：连续点击多个会话，列表不因点击重排（仅选中态迁移与手风琴预期展开/收起）。
2. **命名**：新建会话显示"新会话"，首轮对话后自动出现总结标题；无标题非 blank 会话显示短 ID
   （如 `7e7709df`），同工作区多条可区分；tooltip 含完整 id。
3. **折叠**：迁移跑一次后历史 true 被清理、false 保留；跨工作区切换时旧工作区自动收起。
4. **动效**：reduce-motion 下运行行只有简洁左竖条、无环无光晕；allow-motion（可临时关闭系统
   "减少动态效果"）浪涌左→右健在。
5. **回归**：pin、视图选项、菜单正常；控制台零报错；`node --expose-gc --test "test/*.test.mjs"` 全绿。

## 仓库与环境（各份提示词均以此为准）

- 仓库根：`KyokiWorkstationRelay`。
- 客户端单文件：`client.js`（5700+ 行，类名前缀 `.kwr-`；占位词以实际文本为准）。
- 基线：v0.9.8（HEAD `edb7a1d`），本地领先 origin/main 7 提交、未推送，开工时工作树应干净。
- DSH 0.3.0-rc.5；GUI `http://127.0.0.1:1793`；改动经 plugin_manager 禁用/启用 + Ctrl+Shift+R 生效。
- 本机"资料网"门禁：pwsh 命令前可能要求先做一次站点检索；web_search 余额不足（402）改用 bing。
- Goal/TODO/Done 为 .gitignore 的 local-only 文件：只更新、不强制 add。

## 使用说明

1. 为每份提示词开一个全新会话，把对应 `.md` 全文粘贴为唯一指令。
2. 提示词内行号基于 `edb7a1d`；前序任务改完文件后行号必然漂移——每份提示词都已要求执行者
   "先 grep 定位再动手，以实际文本为准"。
3. 每份执行完毕，执行者须按该份"约束与汇报"一节汇报：改动文件清单、测试输出、GUI 目验结论、
   遗留风险。收到汇报并确认通过后再发下一份。
4. 任何一份遇到与提示词冲突的现状（函数已变形、测试基线对不上），执行者被指示停止并汇报，
   由你（协调方）裁决后再继续，不要让其自由发挥。
