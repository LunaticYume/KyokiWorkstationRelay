# 05 · 总验收、版本 0.9.12 与本地提交

## 你的角色

你是 KyokiWorkstationRelay 的发布工程师。前置状态：提示词 01–04 已全部完成
并各自验收。你的任务：做最终全量验收，把版本折入 **0.9.12**，更新 CHANGELOG，
重建 tgz，本地拆分提交（**不推送**），并更新 TODO/Goal/Done。

## 仓库与环境

- 仓库：`KyokiWorkstationRelay`；
  HEAD `2078174`（v0.9.11），本地领先 origin/main 3 个提交、未推送；
  工作树含提示词 01–04 的全部未提交改动。
- 安装方式：link 源安装——改动直接落源仓，重新启用/重启宿主即可验证。
- 运行时：DSH **0.4.0-rc.1**；GUI http://127.0.0.1:4852。
- 测试：`node --expose-gc --test "test/*.test.mjs"`
  （基线 322 tests / 320 pass / 0 fail / 2 skipped，01–04 已同步新增断言）。
- 语法检查：`node --check client.js && node --check index.js`；
  打包：`node scripts/pack.mjs`。
- Goal/TODO/Done 为 .gitignore 的 local-only 文件：只更新，不强制 add。
- 本机"资料网"门禁：pwsh 命令前可能要求先做一次站点检索；
  web_search 余额不足（402）时改用 bing。

## 背景与现状

01–04 的改动都在工作树中、尚未提交。本任务把它们固化：版本折入 0.9.12、
CHANGELOG、重建 tgz、全量验收、本地拆分提交。

## 证据指针（版本锚点，六处，file:line）

| 位置 | 现状 | 你要做什么 |
|------|------|-----------|
| `package.json:3` | `"version": "0.9.11"` | 改 `0.9.12` |
| `index.js:31` | VERSION 常量 | 改 `0.9.12` |
| `README.md:7` 与 `:24` / `:34` | 版本与 tgz 名引用 | 改 0.9.12 / `kyoki-workstation-relay-0.9.12.tgz` |
| `test/ids.test.mjs:71` | 版本断言 | 改 0.9.12 |
| `test/pack.test.mjs:47` / `:55` | 版本断言（`:93-99` 校验 README 含版本+tgz 名） | 改 0.9.12 |
| `CHANGELOG.md` | 无 0.9.12 条目 | 顶部新增 `## 0.9.12` |

## 任务范围

**In scope**：全量验收 → 六处版本锚点 → CHANGELOG → 重建 tgz → 再跑测试 →
GUI 目验 → 本地拆分提交（不推送）→ 更新 TODO/Goal/Done。

**Out of scope**：任何新功能 / 文案改动；推送远端。

## 实现要点与已定决策

1. **CHANGELOG** `## 0.9.12` 条目涵盖：
   - 兼容 DSH 0.4.0-rc.1（engines、workspace-environment v3、服务键冒号迁移、
     archiveAllSessions 替代）；
   - 主页与面板文案精简（zh/en）；
   - 同步/美化双开关；
   - README 重排（美化在前）;
   - 折叠阈值默认 K=5 + 详情页自定义（3–50）。
2. **tgz**：`node scripts/pack.mjs` 重建；
   `test/pack.test.mjs:93-99` 会校验 README 含版本+tgz 名。
3. **提交**：本地拆分提交（建议按 01/02/04 代码改动、03 文档、
   05 版本与构建产物分组），**不推送**。
4. **TODO/Goal/Done**：.gitignore 的 local-only 文件，只更新不强制 add。

## 验收标准

**命令**
- `node --check client.js && node --check index.js` 通过。
- `node --expose-gc --test "test/*.test.mjs"` 全绿。
- `node scripts/pack.mjs` 成功产出 `kyoki-workstation-relay-0.9.12.tgz`。
- `git status` 确认提交完成、无遗漏文件；
  `git log --oneline -5` 可见拆分提交；确认未推送。

**GUI 目验**（http://127.0.0.1:4852）
- 重新启用（disable→enable）后无 `incompatible-version`，rows 非空；
  `Config.listConfigs(name)` 非空。
- 侧栏 / 树 / 同步工作；两个开关互不影响；archive-all 替代路径真实触发。
- 默认 K=5 折叠生效；详情页数字控制可调并持久化。
- 主页文案（zh/en）为短句。

## 约束与汇报

- **不推送**是硬约束（仓库现状：本地领先 origin/main 3 提交未推送，继续保持）。
- 提交信息遵循仓库既有风格，按逻辑拆分。
- 汇报：六处锚点改动清单、CHANGELOG 条目、tgz 产物名、测试与 GUI 目验结果、
  提交列表（hash + 标题）、TODO/Goal/Done 更新摘要、遗留事项。
