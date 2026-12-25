# 02 · 点击乱跳修复：完整回退 lastAccessAt（回归②）

## 你的角色

你是 KyokiWorkstationRelay 仓库的修复工程师。本任务只改客户端单文件 `client.js` 及其测试
`test/client-sidebar.test.mjs`：把 `5a46c52` 引入的 lastAccessAt 点击记录排序**完整回退**，
恢复 v0.9.7 的排序语义。你只做本文件规定的范围。

## 仓库与环境

- 仓库根：`KyokiWorkstationRelay`。
- 客户端单文件：`client.js`（5700+ 行，类名前缀 `.kwr-`；占位词以实际文本为准）。
- 基线：v0.9.8（HEAD `edb7a1d`）+ 01 的 fix commit。开工先 `git status` 与 `git log --oneline -3`
  确认状态；异常则停止汇报。
- DSH 0.3.0-rc.5；GUI `http://127.0.0.1:1793`；改动经 plugin_manager 禁用/启用 +
  Ctrl+Shift+R 生效。
- 本机"资料网"门禁：pwsh 命令前可能要求先做一次站点检索；web_search 余额不足（402）改用 bing。
- 常用命令：
  - 语法：`node --check client.js && node --check index.js`
  - 测试：`node --expose-gc --test "test/*.test.mjs"`（基线 318 tests / 316 pass / 0 fail / 2 skipped）

## 背景与现状

用户报告："点击多session之后，会病态的乱跳，我找不到是哪一个，更分不清了。"

根因（已核实）：`5a46c52` 引入 lastAccessAt——openSession 每次点击记录 → setLastAccessAt →
useMemo 依赖命中（`client.js:2422`）→ 模型重建 → `sortSessions` 用 `max(lastAccessAt,
updatedAt)` 把刚点击的行浮到顶部 → **每次点击必重排**；且被点过的会话永久浮在"最近活动
但未点"的会话之上。这是一个交互灾难，决策是**完整回退该特性**，不做修补。

回退后排序语义 = v0.9.7：pinned → manual → updatedAt 降序（保 id tiebreak）。

注意区分（**属预期行为，不在回退范围**）：手风琴展开/收起（`ff648ae` 恢复的 holdsCurrent
切换）与 activityNow 60s 只重着色不重排。

## 证据指针（行号基于 edb7a1d，动手前先 grep 复核，以实际文本为准）

删除清单（`client.js`）：
- `L14-15`：`LAST_ACCESS_KEY` / `LAST_ACCESS_LIMIT` 常量。
- `L1267-1298`：`pruneLastAccessAt` / `recordSessionAccess` / read / write 四个函数。
- `L1340`：模型输入处的 `lastAccessAt` 归一化。
- `L2318`：`useState(readLastAccessAt)`。
- `L2419`：注入模型构建的 `lastAccessAt`。
- `L2422`：useMemo 依赖数组末尾的 `lastAccessAt` 依赖。
- openSession（L2600-2602）：点击记录调用点。
- `L5710-5714` 一带：`__test` 里的 lastAccess 相关导出（保留同处的 `parseTimestamp` 导出）。

排序恢复点：
- `L1379-1388` `sortSessions`：updated 分支当前是 `Math.max(a.updatedAt,
  parseTimestamp(lastAccessAt[a.id]))` 三行（1384-1386），恢复为 v0.9.7 单行比较。

测试（`test/client-sidebar.test.mjs`）：
- `L314-334`：FIFO/prune 相关用例——删除。
- `L336-368`：max(lastAccessAt, updatedAt) 相关断言——改写；**其中 L359-360 的 ISO 字符串
  updatedAt 用例保留**（见下）。
- `L370-378`：点击记录点断言——删除。

## 任务范围

**In：**
1. 按上面删除清单完整移除 lastAccessAt 机制（常量、四函数、状态、注入、依赖、记录点、导出）。
2. `sortSessions` updated 分支恢复单行：`if (a.updatedAt !== b.updatedAt) return b.updatedAt -
   a.updatedAt`（保 id tiebreak 行不变）。
3. 更新测试：删 FIFO 与记录点用例；max 断言改回 updatedAt 降序断言。

**Out（有意保留，写清楚免得回退过头）：**
- **保留** `parseTimestamp`（`client.js:1129-1134`）及其在 rowFor（`L1375`）对 `updatedAt` 的
  防御解析（ISO 字符串兼容）。这是与"完整回退"的唯一有意偏差，理由：防御性、对数值
  零行为变化。
- **保留** 测试 L359-360 的 ISO 用例。
- 不回退手风琴 holdsCurrent 与 activityNow 60s 重着色（预期行为）。
- 不动命名（01 已做）、折叠（03）、动效（04）、Host index.js、版本号（05）。

## 实现要点与已定决策

1. 先 grep `lastAccessAt|LAST_ACCESS` 拿到当前全部出现点，与删除清单逐一对账；多出来的出现点
   停止汇报，漏掉的按清单执行。
2. 删除顺序建议自底向上（先调用点、状态、依赖，再函数与常量），每删一块跑一次 `node --check`。
3. `sortSessions` 目标形态：

       const sortSessions = (rows) => rows.sort((a, b) => {
         const ap = a.pinned ? pinnedOrder.get(a.id) : Number.POSITIVE_INFINITY
         const bp = b.pinned ? pinnedOrder.get(b.id) : Number.POSITIVE_INFINITY
         if (ap !== bp) return ap - bp
         if (orderBy === 'manual') return (manualRank.get(a.id) ?? 0) - (manualRank.get(b.id) ?? 0) || (a.id < b.id ? -1 : 1)
         if (a.updatedAt !== b.updatedAt) return b.updatedAt - a.updatedAt
         return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
       })

4. useMemo 依赖数组（L2422）删掉末尾 `lastAccessAt`，其余依赖一个不动。
5. 测试改写后，排序语义断言须覆盖：updated 模式下 updatedAt 降序、相等时 id tiebreak、ISO
   字符串 updatedAt 被正确解析（保留用例）。
6. 全量测试必须全绿；禁止用 skip 压红。

## 验收标准

**命令：**
- `node --check client.js && node --check index.js` 通过。
- `node --expose-gc --test "test/*.test.mjs"` 全绿。
- `grep -n "lastAccessAt\|LAST_ACCESS" client.js test/client-sidebar.test.mjs` 应为零命中
  （parseTimestamp 命中属正常）。
- `git diff --stat` 只含 `client.js` 与 `test/client-sidebar.test.mjs`。

**GUI 目验（plugin_manager 禁用/启用 + Ctrl+Shift+R 后）：**
- 连续点击多个会话：列表**不因点击重排**，只有选中态迁移与手风琴预期展开/收起。
- 有活动更新的会话仍按 updatedAt 降序自然上浮（这不是乱跳，是 v0.9.7 语义）。

## 约束与汇报

- 最小 diff；不顺手重构；不改与本任务无关的行。
- 所有行号以 `edb7a1d` 为基准，动手前必须 grep 定位实际位置；01 已改文件，行号必有漂移。
- 验收通过后：提交一个独立 fix commit（信息含"回归②/回退 lastAccessAt"关键词），**不推送**。
- 遇到删除清单对不上的现状，停止并汇报，不要自由发挥。
- 汇报内容：改动 hunks 摘要、grep 零命中证据、测试输出尾部、GUI 目验结论、commit hash、
  遗留风险。
