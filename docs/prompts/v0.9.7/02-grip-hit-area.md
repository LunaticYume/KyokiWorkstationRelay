# 02 · grip 命中区扩展与动作语文案（TODO-005，方案 b）

## 你的角色

你是 KyokiWorkstationRelay 仓库的执行工程师，负责本轮 v0.9.7 的 grip（拖拽手柄）可达性/触控改造：视觉保持 18px，触控命中区扩到 ≥24px，并为 grip 按钮换上独立的动作语文案。本会话改 client.js，**与 03 严格串行**（不得同时进行）。

## 仓库与环境

- 仓库根：`KyokiWorkstationRelay`
- 客户端单文件：`client.js`（5647 行；类名前缀 `.kwr-` + 占位词，下文以 `.kwr-…-` 表示，实际文本以仓库为准）
- DSH 0.3.0-rc.5；GUI http://127.0.0.1:1581；改动经 plugin_manager 禁用/启用 + Ctrl+Shift+R 硬刷新生效
- 常用命令：
  - 语法检查：`node --check client.js`
  - 全量测试：`node --expose-gc --test "test/*.test.mjs"`（以 01 完成后的实际基线为准）
- 环境注意：本机有"资料网"门禁，pwsh 命令前可能要求先做一次站点检索；`web_search` 余额不足时改用 bing。

## 背景与现状

工作区/分组行首各有一个 grip 按钮用于长按拖拽排序。当前问题：触控命中区仅 18px（小于 ≥24px 的触控目标惯例），且 grip 的 title/aria-label 复用"正在拖动…"状态文案，语义不符。键盘可达性现状：grip 无 onClick/onKeyDown，Enter/Space 无行为——完整键盘拖拽模式**不在本轮**，延后并写入 TODO。

## 证据指针（行号为撰写时锚点，以实际文本为准）

- CSS：
  - `client.js:1043` `.kwr-…-grip{touch-action:none;cursor:grab}`
  - `client.js:1044` `.kwr-…-row>.kwr-…-grip{width:18px}`
  - `client.js:942` `.kwr-…-iconbtn{…width:28px;height:28px}`（参考，不改）
  - `client.js:1099` `@media (hover:none){…iconbtn:not(…-primary-action){display:none}}`（参考，不改）
- grip 按钮：
  - 工作区 grip `client.js:3215–3220`（title 用 `t('drag.pickupWorkspace', {name})`，aria-label 同文案；3219 onPointerDown → beginLongPress immediate）
  - 工作区 main `3221–3230`（350ms 长按）；分组 grip `3290–3295`；分组 main `3296–3306`
- locale：
  - zh `client.js:370` `'drag.pickupWorkspace': '正在拖动工作区 {name}'`、`371` `'drag.pickupGroup': '正在拖动分组 {name}'`
  - en `client.js:769/770` 对应 'Dragging workspace/group {name}'
  - **`client.js:4039` 拖拽状态栏复用同一批 `drag.pickup*` key** → 旧 key 一律不改
- 测试：`client.js:591–609` grip 结构断言；**609 行断言 `/-row>\.kwr-[^`\n]+-grip\{width:18px\}/`**；`__test` 导出面在 `client.js:5626` 附近；测试区文件尾 656 行。
- beginLongPress 区间 `2984–3134`（immediate 分支 2988、3133），仅供理解，不改。

## 任务范围

**In scope**
1. CSS：`.kwr-…-row>.kwr-…-grip` 保持 `width:18px` 不动；新增 `::before` 规则 `{content:"";position:absolute;inset:0 -3px}`（左右各外扩 3px → 命中区 24px，高度不变）；若 grip 尚无定位上下文，补 `position:relative`。
2. locale 新增四个 key（zh/en 各二）：
   - `'drag.gripWorkspace': '按住拖动以移动工作区 {name}'` / `'Drag to move workspace {name}'`
   - `'drag.gripGroup': '按住拖动以移动分组 {name}'` / `'Drag to move group {name}'`
3. grip 按钮换文案：工作区 grip（3215–3220）与分组 grip（3290–3295）的 title 与 aria-label 改用新 key；**`drag.pickup*` 与 4039 状态栏保持原样**。
4. 测试：新增 `::before` 命中区断言（就近插在原 610 行前，或文件尾 656 行前，建议就近）；如现有测试风格允许，补新 locale key 存在性断言；609 行原断言必须继续通过（宽度仍 18px）。
5. 在 TODO 文档追加延后事项：完整键盘拖拽模式（grip 聚焦后 Enter/Space 进入拖拽、方向键移动、Esc 取消）。

**Out of scope**
- 不实现键盘拖拽模式本体。
- 不改 iconbtn、@media(hover:none)、beginLongPress、main 按钮逻辑。
- 不动版本号；不做任何 git 提交/推送（提交由 05 统一做）。

## 实现要点与已定决策

- 方案已定：**b** —— 18px 视觉 + `::before` 外扩命中区；**不要**改成直接加宽 width 或加 padding。
- `::before` 必须无视觉表现（透明背景、无边框），仅扩大指针命中；它属于 grip 元素自身，指针事件天然落在 grip 上。
- 左右各 3px 外扩可能轻微覆盖相邻元素命中区（行首左侧 padding、右侧 main 按钮边缘），属已定可接受折中；如实测影响点击，停止并汇报，不要自行改方案。
- 新 key 只用于 grip 的 title/aria-label；旧 key 文案一个字都不动。
- 最小 diff；类名占位词以实际文本为准。

## 验收标准

1. `node --check client.js` 通过。
2. `node --expose-gc --test "test/*.test.mjs"` 全绿、0 fail；新断言覆盖 `::before` 规则与新 locale key。
3. GUI 冒烟：经 plugin_manager 禁用/启用 + Ctrl+Shift+R 后控制台无报错；grip 视觉宽度不变；悬停 grip 显示新文案"按住拖动以移动工作区 …"。
4. 详细触屏/桌面手感目验由 04 统一执行，本会话不展开。

## 约束与汇报

- 只改 client.js（含其内嵌测试）与 TODO 文档追加；与 03 严格串行。
- 锚点漂移先 grep 定位；对不上就停止并汇报。
- 完成后汇报：diff 摘要、测试总数变化、新增 TODO 条目编号、冒烟结果、遗留风险（如命中区外扩的邻接影响）。
