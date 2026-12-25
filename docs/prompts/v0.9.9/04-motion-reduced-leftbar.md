# 04 · 动效修复：reduce-motion 运行行只保留左竖条（回归③b）

## 你的角色

你是 KyokiWorkstationRelay 仓库的修复工程师。本任务是一次**一行 CSS + 测试断言**的精准修复：
只改 `client.js` 的 reduce-motion 媒体块一行，并更新 `test/client-sidebar.test.mjs`。
你只做本文件规定的范围。

## 仓库与环境

- 仓库根：`KyokiWorkstationRelay`。
- 客户端单文件：`client.js`（类名前缀 `.kwr-`；占位词以实际文本为准）。
- 基线：v0.9.8（HEAD `edb7a1d`）+ 01、02、03 的 fix commit。开工先 `git status` / `git log
  --oneline -5` 确认；异常则停止汇报。
- DSH 0.3.0-rc.5；GUI `http://127.0.0.1:1793`；改动经 plugin_manager 禁用/启用 +
  Ctrl+Shift+R 生效。
- 本机"资料网"门禁：pwsh 命令前可能要求先做一次站点检索；web_search 余额不足（402）改用 bing。
- 常用命令：
  - 语法：`node --check client.js && node --check index.js`
  - 测试：`node --expose-gc --test "test/*.test.mjs"`（基线 318 tests / 316 pass / 0 fail / 2 skipped）

## 背景与现状

用户报告："现在的动效怎么没有浪涌了，怎么又改回丑的要死的旋转呼吸灯。"

核实结论（已核实，不要再怀疑）：
- **浪涌没有丢**：allow-motion 下 `client.js:1095` running::after 渐变 +
  `animation:kwr-halo-surge 2.3s linear infinite`；`1097-1098` keyframes；`1096` completed
  sweep forwards，全部健在。grep 无 breathe/pulse/glow 残留。
- 用户系统启用了"减少动态效果"（v0.9.7 验收记录证实），实际渲染的是 `L1100` 的
  reduce-motion 静态样式：左竖条 + **整行 3px 内嵌描边环 + 32/36px 内发光晕**——这正是旧
  "呼吸灯"观感的静态残影，也是用户真正嫌丑的东西。
- 决策：只改 `L1100` 一行，reduce 块内 running/completed `::after` 只保留左竖条
  `box-shadow`，删除环与光晕。allow-motion 部分**一行不动**。

## 证据指针（行号基于 edb7a1d，动手前先 grep 复核，以实际文本为准）

- `client.js:1095`：allow-motion running::after（浪涌）——只读，禁止改。
- `client.js:1096`：completed sweep——只读，禁止改。
- `client.js:1097-1098`：`@keyframes kwr-halo-surge`——只读，禁止改。
- `client.js:1100`：**本任务唯一改动行**。当前全文（占位词以实际文本为准）：

      @media (prefers-reduced-motion:reduce){.kwr-sb-row[data-activity]::after{animation:none;background:none}.kwr-sb-row[data-activity="running"]::after{box-shadow:inset 5px 0 0 rgb(var(--kwr-rec-rgb)),inset 0 0 0 3px rgb(var(--kwr-rec-rgb)),inset 0 0 32px rgba(var(--kwr-rec-rgb),.42)}.kwr-sb-row[data-activity="completed"]::after{box-shadow:inset 4px 0 0 rgb(var(--kwr-rec-rgb)),inset 0 0 0 3px rgb(var(--kwr-rec-rgb)),inset 0 0 36px rgba(var(--kwr-rec-rgb),.5)}}

- `client.js:1110`：另一个 reduce 块（actions/chev 的 transition:none）——与本任务无关，禁止改。
- `test/client-sidebar.test.mjs:746`：正则锁 `.kwr-...-row[data-activity]::after{animation:
  none;background:none}` 基础规则——**该规则文本必须逐字保留**。

## 任务范围

**In：**
1. 把 `L1100` 改为（占位词与类名以实际文本为准，结构必须一致）：

       @media (prefers-reduced-motion:reduce){.kwr-sb-row[data-activity]::after{animation:none;background:none}.kwr-sb-row[data-activity="running"]::after{box-shadow:inset 5px 0 0 rgb(var(--kwr-rec-rgb))}.kwr-sb-row[data-activity="completed"]::after{box-shadow:inset 4px 0 0 rgb(var(--kwr-rec-rgb))}}

   即：running::after 只保留 `inset 5px 0 0`；completed::after 只保留 `inset 4px 0 0`；
   删除 `inset 0 0 0 3px` 环与 `inset 0 0 32px` / `inset 0 0 36px` 光晕。
2. 测试：保留 746 行正则断言；**新增断言**——reduce 块内 running::after 不含 `0 0 0 3px`
   （先用正则切出 reduce 媒体块，再对 running::after 段做否定断言）。

**Out：**
- allow-motion 的 1095/1096/1097-1098 一行不动。
- 1110 的 transition reduce 块不动。
- 不改任何 JS 逻辑、activity 判定、颜色变量。
- 不动命名（01）、排序（02）、折叠（03）、Host index.js、版本号（05）。

## 实现要点与已定决策

1. 先 grep `prefers-reduced-motion` 与 `kwr-halo-surge` 定位当前行号；01–03 已改文件，行号必
   有漂移。
2. 这是单行替换：用 edit 精确替换整行，替换前把原行复制到汇报里留证。
3. 基础规则 `{animation:none;background:none}` 逐字保留——746 行的正则锁的就是这段，改一个
   字符都会红。
4. 新断言写法建议：从客户端文本中截取 `@media (prefers-reduced-motion:reduce){...}` 第一个块，
   断言其中 `data-activity="running"` 段不包含 `0 0 0 3px` 且不包含 `32px`；再断言
   `data-activity="completed"` 段不包含 `0 0 0 3px`。
5. 全量测试必须全绿；禁止用 skip 压红。

## 验收标准

**命令：**
- `node --check client.js && node --check index.js` 通过。
- `node --expose-gc --test "test/*.test.mjs"` 全绿（含 746 旧断言 + 新断言）。
- `git diff --stat` 只含 `client.js` 与 `test/client-sidebar.test.mjs`，且 `client.js` 仅 1 行
  变更（+1/-1）。

**GUI 目验（plugin_manager 禁用/启用 + Ctrl+Shift+R 后）：**
- 系统"减少动态效果"开启（用户环境即如此）：运行中的行只有简洁左竖条，**无整行描边环、无
  光晕**；completed 行同样只有左竖条。
- 如可临时关闭系统"减少动态效果"（可选验证）：浪涌动画左→右健在，与改动前一致。

## 约束与汇报

- 严格单行替换；任何额外改动都属越界。
- 所有行号以 `edb7a1d` 为基准，动手前必须 grep 定位实际位置。
- 验收通过后：提交一个独立 fix commit（信息含"回归③b/reduce-motion/左竖条"关键词），
  **不推送**。
- 遇到 L1100 文本与本文不一致（占位词不同不算），停止并汇报，不要自由发挥。
- 汇报内容：原行与新行全文、测试输出尾部、GUI 目验结论、commit hash、遗留风险。
