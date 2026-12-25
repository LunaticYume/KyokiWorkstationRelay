# 05 · 统一验收与 0.9.9 发版：版本、CHANGELOG、打包、release commit

## 你的角色

你是 KyokiWorkstationRelay 仓库的发布工程师。01–04 的四个 fix commit 应已落在本地。你负责：
统一回归验收（命令 + GUI 目验）→ 折入 0.9.9 → CHANGELOG → 重建 tgz → release commit →
更新 TODO/Goal/Done。**全程不推送。**

## 仓库与环境

- 仓库根：`KyokiWorkstationRelay`。
- 基线：v0.9.8（HEAD `edb7a1d`）+ 01–04 四个 fix commit；本地原领先 origin/main 7 提交，
  现在应领先 11 个，全部未推送。
- DSH 0.3.0-rc.5；GUI `http://127.0.0.1:1793`；改动经 plugin_manager 禁用/启用 +
  Ctrl+Shift+R 生效。
- 本机"资料网"门禁：pwsh 命令前可能要求先做一次站点检索；web_search 余额不足（402）改用 bing。
- 常用命令：
  - 语法：`node --check client.js && node --check index.js`
  - 测试：`node --expose-gc --test "test/*.test.mjs"`（基线 318 tests / 316 pass / 0 fail / 2 skipped）
  - 打包：`node scripts/pack.mjs`

## 背景与现状

用户在 v0.9.8 上报告三项新回归，根因与修复已全部落地于 01–04：

| # | 回归 | 根因 | 修复 |
|---|------|------|------|
| ① | 无标题会话同名"分不清" | v0.9.6/v0.9.7 引入 displayTitle 回退链 | sessionTitleOf 改 `title →(blank? blankLabel : shortIdOf)`，移除 displayTitle，引入 8 位短 ID |
| ② | 点击必重排"乱跳" | 5a46c52 引入 lastAccessAt 点击记录排序 | 完整回退，恢复 pinned → manual → updatedAt 降序 |
| ③a | 旧工作区不自动收起 | 历史 workspaceExpanded=true 遗留未清 | host + client 两端一次性迁移：删 true 留 false，marker 防重跑 |
| ③b | "呼吸灯"观感 | reduce-motion 静态样式带 3px 环 + 32/36px 光晕 | L1100 一行：reduce 块内只保留左竖条 |

## 证据指针（动手前先 grep 复核，以实际文本为准）

- 版本六处落点（全部从 0.9.8 → 0.9.9）：
  1. `package.json` 的 `version`；
  2. `index.js` 的 `VERSION` 常量；
  3. `README.md` 的"当前版本"表述；
  4. `README.md` 的包名/产物名（含版本号的 tgz 文件名）；
  5. `test/ids.test.mjs` 的版本断言；
  6. `test/pack.test.mjs` 的版本/产物断言。
- `CHANGELOG.md`：顶部新增 `## 0.9.9`（保持既有格式与日期风格）。
- `scripts/pack.mjs`：打包脚本，产物 tgz 需重建。
- 四个 fix commit：`git log --oneline -8` 核对。

## 任务范围

**In：**
1. 前置核对：git log 有 01–04 四个 fix commit；工作树干净；全量测试全绿。
2. 统一 GUI 目验（见验收标准）。
3. 版本六处 0.9.8 → 0.9.9。
4. CHANGELOG 新增 `## 0.9.9`：写明三项回归的根因与修复/回退（对照上表四行）。
5. `node scripts/pack.mjs` 重建 tgz；跑 pack 相关测试确认产物断言通过。
6. release commit（版本 + CHANGELOG + 产物相关改动）。
7. 更新 TODO / Goal / Done（local-only，.gitignore，只更新不强制 add）。

**Out：**
- 不推送任何提交（`git push` 一律禁止）。
- 不再改 01–04 已定的行为；验收发现回归先汇报，不擅自返工。
- 不动 Goal/TODO/Done 之外的 local-only 文件。

## 实现要点与已定决策

1. 先做前置核对再动手：`git status`、`git log --oneline -8`、`node --expose-gc --test
   "test/*.test.mjs"`。任何一项异常，停止并汇报。
2. GUI 目验前用 plugin_manager 禁用/启用插件 + Ctrl+Shift+R，在
   `http://127.0.0.1:1793` 逐项过"验收标准"清单；每一项记录结论。
3. 版本六处逐处 grep `0.9.8` 定位、改为 `0.9.9`，改完全局再 grep `0.9.8` 应只剩历史引用
   （CHANGELOG 旧版本段、注释等属正常）。
4. CHANGELOG 的 `## 0.9.9` 段建议条目：
   - Fixed: 会话命名——移除 displayTitle 回退；无标题非 blank 会话显示 8 位短 ID（tooltip 仍含
     完整 id）；新建会话恢复"新会话"占位，首轮对话后由 Host 自动命名接管（回归①）。
   - Reverted: 点击重排——完整回退 lastAccessAt 点击记录排序（5a46c52），恢复 pinned →
     manual → updatedAt 降序（回归②）。
   - Fixed: 折叠遗留——host + client 一次性迁移清理历史 workspaceExpanded=true（保留 false，
     marker 防重跑）（回归③a）。
   - Fixed: reduce-motion 动效——运行行只保留左竖条，删除静态环与光晕；allow-motion 浪涌不变
     （回归③b）。
5. 打包后核对 tgz 文件名与内容清单，pack 测试必须通过。
6. release commit 信息参照仓库既有发版提交风格（含 0.9.9）。
7. TODO/Goal/Done：把本轮回归修复标记完成，写清四项 fix + 发版结果。

## 验收标准

**命令：**
- `node --check client.js && node --check index.js` 通过。
- `node --expose-gc --test "test/*.test.mjs"` 全绿（含 ids/pack 断言）。
- `node scripts/pack.mjs` 成功重建 tgz。
- `git log --oneline` 呈现：4 个 fix commit + 1 个 release commit；工作树干净；**未推送**。

**统一 GUI 目验（逐项打勾）：**
1. **稳定性**：连续点击多个会话，列表不因点击重排（仅选中态迁移与手风琴预期展开/收起）。
2. **命名**：新建会话显示"新会话"，首轮对话后自动出现总结标题；无标题非 blank 会话显示短 ID
   （如 `7e7709df`），同工作区多条可区分；tooltip 含完整 id。
3. **折叠**：迁移跑一次后历史 true 被清理、false 保留；跨工作区切换时旧工作区自动收起。
4. **动效**：reduce-motion 下运行行只有简洁左竖条、无环无光晕；allow-motion（可临时关闭系统
   设置）浪涌左→右健在。
5. **回归**：pin、视图选项、菜单正常；控制台零报错。

## 约束与汇报

- 全程禁止 `git push`；禁止 force 任何已有提交。
- 目验任一项不通过：停止、记录现象与复现步骤、汇报，不擅自返工 01–04。
- 完成后汇报：目验五项结论、版本六处 diff 摘要、CHANGELOG 新段全文、tgz 文件名与大小、
  release commit hash、TODO/Goal/Done 更新摘要、遗留风险。
