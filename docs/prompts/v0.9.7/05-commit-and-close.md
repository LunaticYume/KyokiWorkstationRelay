# 05 · 版本收尾、重建与本地拆分提交（TODO-003）

## 你的角色

你是发布收尾工程师。本轮 v0.9.7 所有改动（01–03）与验收（04）已就位，你负责把版本统一 bump 到 0.9.7、更新 CHANGELOG、重建 tgz、全量复核，并做**本地拆分提交（不推送）**，最后关闭 TODO-003。

## 仓库与环境

- 仓库根：`KyokiWorkstationRelay`
- 命令：
  - 语法：`node --check client.js && node --check index.js`
  - 测试：`node --expose-gc --test "test/*.test.mjs"`
  - 打包：`node scripts/pack.mjs`（产物在 `dist/`）
- 工作树现状：含**未提交的 v0.9.6 收尾改动**（版本统一/元数据/客户端 P2P3/安全 ids）+ Goal/TODO/Done 三份进度文档，本次提交一并处理
- 环境注意：本机有"资料网"门禁，pwsh 命令前可能要求先做一次站点检索；`web_search` 余额不足时改用 bing。

## 背景与现状

0.9.6 的 tgz 已产出，不可原地改；本轮全部修复折入**新版本 0.9.7**。版本落点共四处：`package.json` 的 `version`、`index.js` 的 `const VERSION`、`README` 的当前版本号与安装包文件名。

## 证据指针（以实际文本为准）

- `package.json`：顶部 `"version"` 字段
- `index.js`：顶部 `const VERSION = '...'`（`scripts/pack.mjs:16–21` 的 readVersions 会同时读这两个文件，改完必须一致）
- `README.md`：当前版本号与安装包名出现处（先 grep `0.9.6` 定位）
- `CHANGELOG.md`：顶部最新节，新增 `## 0.9.7` 插在其前
- 测试基线：以 01–03 完成后的实际结果为准（原基线 307 tests / 305 pass / 0 fail / 2 skipped）

## 任务范围

**In scope**
1. 版本统一：`package.json` version、`index.js` `const VERSION`、README 当前版本与安装包名 → `0.9.7`。
2. CHANGELOG 新增 `## 0.9.7` 节，汇总本轮：01 pack 健壮性（四项）、02 grip 命中区与文案、03 blank 修复与归档定向提示、04 验收结论（引用 Done.md 落点）。
3. 全量复核：`node --check client.js && node --check index.js`；`node --expose-gc --test "test/*.test.mjs"` 0 fail。
4. `node scripts/pack.mjs` 产出 0.9.7 tgz；确认 stderr 无 DEP0190、产物名为 0.9.7。
5. git 本地拆分提交（按届时 `git status` 调整，建议）：
   a) 上一批未提交的 v0.9.6 收尾（版本统一/元数据/客户端 P2P3/安全 ids）；
   b) 本轮 01–03 改动（scripts/pack.mjs、test、client.js 的 grip 与 blank）；
   c) 文档台账（Goal/TODO/Done/CHANGELOG）与 `docs/prompts/`。
6. 更新 TODO-003 → Done，记录各 commit hash。

**Out of scope**
- **不推送**（沿用用户一贯确认模式，用户明确要求时才推送）。
- 不再改功能代码；发现功能问题只汇报，不夹带修复进提交。

## 实现要点与已定决策

- 先 `git status` 全量盘点，再决定三个提交的文件划分；上表是建议，允许按实际归属微调，但"功能改动"与"文档台账"必须分开。
- 提交信息沿用仓库既有风格（先 `git log --oneline -10` 观察）。
- tgz 产物是否纳入提交以仓库惯例为准（看 .gitignore 与历史）。
- 最终 HEAD 必须测试全绿。

## 验收标准

1. 四个版本落点一致为 0.9.7；CHANGELOG 有 `## 0.9.7` 节。
2. 语法 + 全量测试通过（0 fail）；tgz 产出且 stderr 无 DEP0190。
3. `git log` 可见三个本地提交，`git status` 干净（或仅剩有意保留项），**远端无新提交**。
4. TODO-003 已关闭并记录 commit hash。

## 约束与汇报

- 严禁 `git push` 及任何远端写操作。
- 完成后汇报：三个 commit hash 与各自内容摘要、测试与打包结果、TODO-003 关闭落点、遗留事项。
