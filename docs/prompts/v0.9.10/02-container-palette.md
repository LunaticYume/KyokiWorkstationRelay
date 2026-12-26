# 02 · 容器行色系（琥珀系 16 档覆盖）

## 你的角色
你是 KyokiWorkstationRelay（DSH 客户端插件）的前端执行工程师。你只做本提示词界定的改动，不做范围外重构。

## 仓库与环境
- 仓库：`KyokiWorkstationRelay`。
- 客户端单文件：`client.js`（5700+ 行）；类名前缀 `.kwr-`，占位词 `{T}` = `sb`（以实际文本为准）。
- 预期基线：HEAD `fdd5bd6` + 01 的未提交改动（**工作树含 01 改动属预期，保留之，不要回退**）。
- 测试：`node --expose-gc --test "test/*.test.mjs"`；语法检查：`node --check client.js && node --check index.js`。
- GUI：`http://127.0.0.1:12414`（DSH 0.3.0-rc.5）；改动经 plugin_manager 禁用/启用 + `Ctrl+Shift+R` 生效后目验。
- "资料网"门禁同 01：触发时用 bing 做一条简单检索后继续。

## 背景与现状
- 用户："逻辑分组、工作区分组，重新选定一个色系，与 session 区别开。现在还是太难分辨了。"
- 现状：三类行（会话 / 工作区 / 分组）共用同一套 16 档 `--kwr-rec-rgb` + `--kwr-rec-a`
  蓝色 recency 系，肉眼难以区分容器与会话。

## 证据指针（client.js，基于 fdd5bd6）
- 色阶：16 档 `--kwr-rec-rgb` + `--kwr-rec-a`（1073-1088，alpha 0.520→0.160 步进 0.024），
  选择器 `.kwr-{T}-row[data-recency="N"]` 三类行共用。
- 洗色：`::before`（1072，z-index:-2，宽 var(--kwr-rec-w)）。
- 描边：`--kwr-rec-edge` 默认灰（1053），tier 0-8 亮蓝（1054-1062），tier 9-15 灰（1055 / 1075-1080 一带）；
  hover 描边 1067 用 `--kwr-rec-edge`。
- 联动引用：reduce-motion 静态左竖条 1098、halo 1093-1094、goal 进度条 1092（仅会话行）都用 `--kwr-rec-rgb`。
- 行类：基础 `.kwr-{T}-row`（955）+ `-session-row`（3202）/ `-workspace-row`（3254）/ `-group-row`（3330）；
  bucket-row（3433）不带 data-recency。
- 亮色主题：1068（color:#0b1c2e）+ 1097（color:var(--dsw-alias-label-primary,#111827)）
  —— 只改文字色，色阶变量主题无关。
- 分组色点：渲染 3353、CSS 962（8px 圆点，group.color 内联覆盖）；调色板 5344 共 7 色。
- 对比度记录：Done.md:100 —— 深色最坏 6.63:1（tier 6）、浅色 8.89:1（tier 0），
  方法 = 运行时 20 等分采样 16 档渐变 alpha 合成取最坏。

## 任务范围
### In
1. 新增 16 条容器行色阶覆盖。
2. 容器行 hover edge 中灰重置（一条）。
3. 亮 / 暗两主题对比度重测并记录数值。
4. 测试断言（见下）。

### Out（不要做）
- 既有蓝色梯任何规则的改动（只新增覆盖）。
- 分组色点与调色板（5344）改动。
- recencyTier 逻辑改动。
- 亮色主题文字色（1068 / 1097）改动。
- 版本号、CHANGELOG、提交 —— 由 03 统一处理；本步**不提交**。

## 实现要点与已定决策
- 方案 A（不改既有规则）：新增 16 条
  `:is(.kwr-{T}-group-row,.kwr-{T}-workspace-row)[data-recency="N"]{--kwr-rec-rgb:…}`，
  复用现 alpha 梯（0.520→0.160 步进 0.024），16 档保持与蓝梯相同的明度 ramp。
- 色系：暖琥珀 / 古铜，hue ≈ 35–45，tier0 ≈ `rgb(217,158,64)` 量级；逐档给出 16 个 rgb。
- 联动：1072 / 1092 / 1093-1094 / 1098 经 `var()` 自动跟随 —— 容器 halo 与静态左竖条同 hue 自洽，
  无需改这些规则。
- hover edge：加一条 `:is(...)[data-recency]{--kwr-rec-edge:中性灰}` 重置，
  避免 tier 0-8 容器出现蓝色描边。
- 分组色点（8px，自定义色）不动；与琥珀系 1/7 撞档（#d29922）接受（点只有 8px）。
- bucket-row 不带 data-recency，不受本轮影响（含 01 新增的 overflow 容器行；目验确认其呈现正常即可）。
- 对比度：按 Done.md:100 的方法（运行时 20 等分采样 alpha 合成取最坏）在亮 / 暗两主题重测；
  门槛：深色 ≥ 6.63:1、浅色 ≥ 8.89:1。不达标 → 先调 alpha（保持 ramp 形状）→
  仍不达标再换候选 2（低饱和 taupe，hue ≈ 30）；过程与数值写入汇报与 Done.md。
- 测试：新增 CLIENT 正则断言 —— 容器覆盖恰 16 条、每档容器 rgb ≠ 同档基础 rgb、
  1072 `::before` 仍唯一、中灰 edge 重置存在；recencyTier 不动。

## 验收标准
### 命令
- `node --check client.js && node --check index.js` 通过。
- `node --expose-gc --test "test/*.test.mjs"`：0 fail（2 skipped 为基线），新增断言全绿。
### GUI 目验
1. 分组行 / 工作区行呈琥珀系、会话行仍蓝色系，三类行一眼可区分。
2. 16 档明度渐变仍在（容器行从深到浅）。
3. hover 时容器行描边为中灰，非蓝色。
4. 分组色点颜色不变。
5. 亮 / 暗两主题下文字可读；对比度采样数值记录达标（深 ≥ 6.63:1、浅 ≥ 8.89:1）。
6. halo / 静态左竖条 / goal 进度条表现正常（进度条仅会话行仍蓝）。
7. 控制台零报错。

## 约束与汇报
- 最小 diff；不改既有蓝色梯、不动行类命名约定。
- 不提交、不推送、不动版本号（03 统一做）。
- 完成后输出汇报：16 档最终 rgb/alpha 表、对比度测量过程与最坏值（双主题）、
  是否触发候选 2 回退及原因、改动点 file:line、测试结果、目验逐项结果。
