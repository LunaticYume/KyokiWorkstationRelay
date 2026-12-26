# 03 · 统一验收、版本 0.9.10 与本地提交

## 你的角色
你是 KyokiWorkstationRelay（DSH 客户端插件）的发布执行工程师。前两步（01 会话超量收纳、
02 容器色系）的改动已在工作树中（未提交）。你负责统一验收、版本落点、CHANGELOG、打包与本地拆分提交。

## 仓库与环境
- 仓库：`KyokiWorkstationRelay`。
- 客户端单文件：`client.js`（5700+ 行）；类名前缀 `.kwr-`，占位词 `{T}` = `sb`（以实际文本为准）。
- 预期基线：HEAD `fdd5bd6` + 01/02 未提交改动；本地已领先 origin/main 12 提交（已知状态，不推送）。
- 测试：`node --expose-gc --test "test/*.test.mjs"`；语法检查：`node --check client.js && node --check index.js`；
  打包：`node scripts/pack.mjs`。
- GUI：`http://127.0.0.1:12414`（DSH 0.3.0-rc.5）；改动经 plugin_manager 禁用/启用 + `Ctrl+Shift+R` 生效后目验。
- "资料网"门禁：触发时用 bing 做一条简单检索后继续。

## 背景与现状
- 01/02 已完成代码与测试；本步做收口：统一目验 → 版本 → CHANGELOG → tgz → 提交。
- 需求①：同工作区会话 > K(=10) 时超出部分收纳进"还有 N 个更早会话"容器行（渲染层拆分，模型层完整）。
- 需求②：逻辑分组行与工作区行琥珀系 16 档覆盖，会话行保留蓝色 recency 系。

## 任务范围
### In
1. 全量回归：语法检查 + 测试 + 打包。
2. 统一 GUI 目验（清单见下，逐项核）。
3. 版本 0.9.10 六处落点：`package.json`、`index.js` VERSION、`README` 当前版本与包名、
   `test/ids.test.mjs`、`test/pack.test.mjs` 断言。
4. `CHANGELOG` 新增 `## 0.9.10`（写明①②两需求）。
5. 重建 tgz：`node scripts/pack.mjs`。
6. 本地拆分提交（建议至少：①收纳实现、②色系实现、③0.9.10 版本），**不推送**。
7. 更新 TODO / Goal / Done（.gitignore 的 local-only 文件，只更新不强制 add）。

### Out（不要做）
- git push（明确禁止）。
- 0.6.0 契约的工作区手风琴（holdsCurrent + 迁移）任何改动 —— 属附带记录，保留不动；
  如用户后续要求加开关再单独立项。
- K 可调化 / viewOptions 菜单。

## 验收标准
### 命令
- `node --check client.js && node --check index.js` 通过。
- `node --expose-gc --test "test/*.test.mjs"`：0 fail（2 skipped 为基线；01/02 新增测试使总数相应增加）。
- `node scripts/pack.mjs` 成功，产物 tgz 版本号为 0.9.10。
### 统一 GUI 目验（禁用/启用 + Ctrl+Shift+R 生效后逐项）
① 收纳：
- >10 会话工作区只显示前 10 条 + "还有 N 个更早会话"容器行；点击展开完整、再点收起；刷新后状态保持。
- 搜索时容器自动展开且能找到折叠区会话。
- 折叠区里的运行中会话仍可点开。
- flat 视图完整列表不受影响。
② 色系：
- 逻辑分组行与工作区行呈琥珀系、会话行仍蓝色系，三类行一眼可区分。
- 16 档明度渐变仍在；分组色点不变。
- 亮 / 暗两主题对比度记录齐全（深 ≥ 6.63:1、浅 ≥ 8.89:1；引用 02 的测量，必要时复测）。
③ 回归：
- 手风琴（工作区 accordion）行为与 0.9.9 一致；pin、菜单、grip、goal 进度条正常；控制台零报错。

## 约束与汇报
- 提交信息按仓库既有风格；建议语义：`feat: fold overflow sessions into expandable bucket row (K=10)`、
  `style: amber recency palette for workspace/group rows`、`chore: release 0.9.10`。
- 提交前确认目验全过；提交后确认 `git status` 干净、未推送。
- Goal/TODO/Done 为 local-only：只更新，不强制 add。
- 输出终报：六处版本落点 diff 摘要、CHANGELOG 条目文本、tgz 产物路径与版本号、
  本地提交哈希清单、统一目验逐项结果、TODO/Goal/Done 更新摘要、遗留事项（如有）。
