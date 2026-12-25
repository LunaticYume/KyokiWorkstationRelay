# 04 · 统一验收、0.9.8 版本收尾与本地拆分提交

## 你的角色

你是发布收尾工程师。01（回归①手风琴）、02（回归②排序上浮）、03（grip depth=0 命中补偿）已全部落地且未提交，你负责统一 GUI 目验、把版本统一 bump 到 **0.9.8**、更新 CHANGELOG、重建 tgz、全量复核，并做**本地拆分提交（不推送）**，最后更新 TODO/Goal/Done。

## 仓库与环境

- 仓库根：`KyokiWorkstationRelay`
- 起始 HEAD：`aeee3c4`（v0.9.7 发布提交）+ 01/02/03 未提交改动；本地领先 origin/main 3 提交、**全程不推送**
- 客户端单文件：`client.js`（类名前缀 `.kwr-` + 占位词，实际文本以仓库为准）
- DSH 0.3.0-rc.5；GUI http://127.0.0.1:1793；改动经 plugin_manager 禁用/启用 + Ctrl+Shift+R 硬刷新生效
- 常用命令：
  - 语法检查：`node --check client.js && node --check index.js`
  - 全量测试：`node --expose-gc --test "test/*.test.mjs"`（基线 313 tests / 311 pass / 0 fail / 2 skipped；01/02/03 新增用例后总数更多，仍须 0 fail）
  - 打包：`node scripts/pack.mjs`
- 环境注意：本机有"资料网"门禁，pwsh 命令前可能要求先做一次站点检索；`web_search` 余额不足（402）时改用 bing。
- 前置检查：若 01/02/03 任一未落地（工作树没有对应改动或测试缺失），**停止并汇报**，不要代做实现。

## 背景与现状

0.9.7 的 tgz 已产出，不可原地改；本轮三项修复折入新版本 **0.9.8**。版本落点共六处：`package.json` 的 version（`:3`）、`index.js` 的 `const VERSION`（`:31`）、`README.md` 的当前版本号（`:7`）与安装包文件名（`:24`）、`test/ids.test.mjs:71` 的版本断言、`test/pack.test.mjs:47` 与 `:55` 的包名/版本断言（bump 后不同步会导致测试变红）。Goal.md/TODO.md/Done.md 为 local-only（.gitignore），只更新、不强制 add。

## 证据指针（行号为撰写时锚点，以实际文本为准）

- 版本落点：`package.json:3`、`index.js:31`、`README.md:7`/`:24`、`test/ids.test.mjs:71`、`test/pack.test.mjs:47`/`:55`
- CHANGELOG：顶部最新节之前插入 `## 0.9.8`
- 验收相关源码（只读核对，不改）：手风琴 `client.js:1482-1486`/`:2541-2553`；排序 `:1333-1340`；grip `:955`/`:1049-1051`/`:3286-3302`；视图选项菜单 `:3838-3845`

## 任务范围

**In scope**

1. 命令验证：`node --check client.js && node --check index.js`；`node --expose-gc --test "test/*.test.mjs"` 全绿、0 fail。
2. 统一 GUI 目验（plugin_manager 禁用/启用 + Ctrl+Shift+R 后逐项过，结论记入 Done.md）：
   - ① 手风琴：打开会话 A → W1 展开；切到会话 B（W2）→ W1（无显式偏好）自动收起；显式折叠的当前工作区不自动打开。
   - ② 排序：updated 模式下打开工作区内旧会话 → 立即上浮到该工作区内顶部（lastAccessAt）；manual 模式行为不变；视图选项菜单可见当前 sort 模式（`:3838-3845`）。
   - ③ grip：最外层分组行有效命中 ≥24px（沿用 v0.9.7 实测口径，参考 Done.md「v0.9.7」节的 grip 命中实测方法）、视觉缩进基本不变、chevron 无新死区。
   - ④ 回归：折叠菜单/toggle 行为正常；pin/unpin 与排序菜单联动正常；控制台无报错。
3. 版本 bump → 0.9.8：上述六处版本落点全部统一。
4. `CHANGELOG.md` 顶部新增 `## 0.9.8`，汇总：回归①（openSession 不再写 workspaceExpanded，手风琴恢复）、回归②（lastAccessAt 自跟踪，updated 模式 max 取值）、grip depth=0 命中补偿；注明验收记录见 Done.md「v0.9.8」节。
5. `node scripts/pack.mjs` 重建，确认产物为 `local-kyoki-workstation-relay-0.9.8.tgz`、stderr 无异常。
6. 本地拆分提交（**不推送**）：建议拆为 fix(01 手风琴)、feat(02 lastAccessAt 排序)、fix(03 grip 补偿)、chore(release 0.9.8：版本/CHANGELOG/tgz 相关)；commit message 遵循仓库既有风格。
7. 更新 TODO/Goal/Done（local-only，不强制 add）：TODO-005 视 ③ 实测结果关闭或保留残余说明；Done.md 记「v0.9.8」验收节；commit hash 记入。

**Out of scope**

- 不推送 origin；不改代码逻辑（发现 bug 停止并汇报，由 lead 决定追加分支）。
- 不动 TODO-004（维持阻塞）等本包外事项。

## 实现要点与已定决策

- 版本必须六处统一为 0.9.8，先改版本再跑全量测试，最后打包（保证 tgz 内版本与断言一致）。
- 目验任一项"不通过"或"无法验证"：如实记录原因，**不要**为过关而改测试或放宽标准；阻塞时停止并汇报。
- 提交粒度清晰、可回溯；本地已领先 origin/main 3 个历史提交属既知状态，保持不推送。

## 验收标准

1. 全部命令验证通过；测试 0 fail。
2. GUI 目验 ①–④ 逐项有结论（通过 / 不通过 / 无法验证+原因），写入 Done.md。
3. 六处版本落点一致为 0.9.8；CHANGELOG 有 `## 0.9.8` 节；`local-kyoki-workstation-relay-0.9.8.tgz` 产出。
4. 本地拆分提交完成且 `git status` 干净、`git log` 可见新提交、`origin/main` 未被推送。

## 约束与汇报

- 锚点漂移先 grep（`0.9.7`）定位全部版本落点；对不上就停止并汇报。
- 完成后汇报：commit hash 列表、测试总数、目验 ①–④ 结论、TODO-005 处置、遗留风险。
