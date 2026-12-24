# 02 · grip 前置到行首 + 会话行快捷按钮精简

## 你的角色

你是一名前端工程师，在一个全新会话中独立完成本任务。你没有既往会话上下文，本提示词已自包含全部所需信息。

## 仓库与环境

- 仓库：`KyokiWorkstationRelay`（DeepSeek Harness 客户端插件）
- 主文件：`client.js`（约 5630 行，单文件；**行号与类名一律以实际文本为准**）
- 测试：`test/client-sidebar.test.mjs`
- 运行环境：DSH 0.3.0-rc.4；GUI 真实页面 http://127.0.0.1:14063
- 命令：语法检查 `node --check client.js && node --check index.js`；测试 `node --expose-gc --test "test/*.test.mjs"`

## 背景与现状

用户反馈两点：
1. 「按住拖动的按钮太靠中间，可不可以提前到首行缩进前的位置，替代部分首行缩进的占位符」——工作区/分组行的 grip 当前是尾部 actions 簇的第一个子元素，簇展开时是离行中心最近的按钮。
2. 「多功能按钮 ⋯ 和归档、置顶按钮太近，这两个也不是常用按钮，容易误触」——会话行 hover 展开 ⋯/archive/pin 三个 28px 相邻按钮。

## 证据指针（行号指 client.js，以实际文本为准）

- 会话行（约 3117–3176）：`session-main` 按钮（branch 图标约 3144、label、run 点约 3146、pin 标约 3147）+ `session-actions` 簇（⋯ 约 3150–3159 → archive 约 3160–3166 → pin 约 3167–3173）。**会话行无 grip、不可拖拽**。
- 工作区行（约 3183–3256）：`main`（chevron 约 3206 → folder → title）+ actions 簇（grip 约 3211–3216 → new → parent → copy-path → ⋯）。
- 分组行（约 3258–3348）：`main`（chevron 约 3282 → dot → title）+ actions 簇（grip 约 3287–3292 → up → down → hide → child → parent → ⋯）。
- 缩进：行级 `padding-left:calc(var(--kwr-depth,0)*7px+1px)`（CSS 约 947），`--kwr-depth` 内联 `min(depth,5)`；工作区/分组 main `padding:0 4px 0 2px`（约 949）；会话 main `padding:0 4px 0 21px`（约 1016，会话行无 grip，不动）。
- actions 显隐：`width:0→auto` on `:hover`/`:focus-within`/`[data-menu-open]`（约 964–965；会话版约 1019–1021）；`@media(hover:none)` 只留 `.primary-action`（⋯ 与 grip），archive/pin `display:none`（约 1100）。
- 拖拽机制：`data-kwr-drag-handle`（约 3202/3278）经全仓库与 DSH 源码核查**无任何读取＝死标记，保留**；真实触发 `onPointerDown → beginLongPress`（约 2958）：主行长按 350ms（约 3107），grip `{immediate:true}` 0ms（约 3215/3291）；grip 样式 `touch-action:none;cursor:grab`（约 1041）。**移动 grip 的 DOM 位置对拖拽逻辑无影响。**
- ⋯ 菜单已含 pin 与 archive 项（菜单模型约 1566/1579；测试 test 约 181–186 断言）→ 行上去掉这两个快捷按钮功能无损。
- `pinBusy`/`archiveBusy`（约 3127–3128）：删除按钮前先 grep 确认无其他使用后一并删除死变量。

## 任务范围

In：
1. 工作区行：把 grip 按钮（约 3211–3216）从 actions 簇剪切到行 children 第一位（main 之前、chevron 左侧），保留 immediate `beginLongPress`、`disabled`、aria-label、className。
2. 分组行：同理（grip 约 3287–3292 挪到 main 约 3275–3285 之前）。
3. 视觉补偿（"替代部分首行缩进占位"）：新增行首 grip 的 CSS 规则把宽度收窄到 ≤20px；工作区/分组 main 左 padding 由 2px 收到 0–2px（约 949），使行首总占位约等于原缩进内空间；会话行 21px 缩进（约 1016）不动。
4. 会话行：删除 archive（约 3160–3166）与 pin（约 3167–3173）快捷按钮，只留 ⋯（约 3150–3159）；按上面确认结果删除 `pinBusy`/`archiveBusy` 死变量。
5. 测试：新增源码结构断言——renderWorkspace 与 renderGroup 源码区间内 grip 先于 main；会话行不再有 `key:'archive'` / `key:'pin'` 的 iconbtn（防回归）。`resolveDragDrop`（test 约 291–315）不动。

Out：
- 标题回退链（属 01）
- 运行特效与进度条（属 03 / 04）
- `data-kwr-drag-handle` 标记的清理（保留，不在本轮）
- 任何无关重构

## 实现要点与已定决策

- 先读再改：通读三种行的完整渲染区间与 CSS 后再动手。
- grip 移出 actions 簇后不再受 `width:0→auto` 显隐控制，**常驻可见**（这是预期效果：不随 hover 展开/收起）。
- 主行长按 350ms 拖拽作为替代入口保留；触屏 `hover:none` 下 ⋯ 与 grip 本就常驻（约 1100），行为保持一致。
- 键盘可达性：grip 仍是 button，Tab 顺序变为行内首个可聚焦元素属预期变化。
- 最小 diff：只动三处 DOM 顺序、两处按钮删除、少量 CSS。

## 验收标准

命令（仓库根目录）：
1. `node --check client.js && node --check index.js` 通过
2. `node --expose-gc --test "test/*.test.mjs"` 全部通过（含新增断言）

GUI 目验（http://127.0.0.1:14063，改动经 plugin_manager 禁用/启用 + Ctrl+Shift+R 生效）：
1. 工作区/分组行 grip 出现在行首 chevron 左侧、常驻不随 hover 展开；depth=5 深层行不拥挤。
2. 会话行 hover 只剩 ⋯；⋯ 菜单内 pin/archive 仍可正常触发。
3. 拖拽双通道回归：拖 grip（ghost、落点高亮、松手生效）与主行长按 350ms 拖拽均可用。
4. 窄侧栏 / 触屏（hover:none）下 ⋯ 与 grip 可见可达；键盘 Tab 顺序与 focus-visible 正常。

## 约束与汇报

- 不破坏既有行为；发现与本文不符的事实，以代码为准并在结果中说明差异。
- 完成后汇报：改动文件与行号、测试输出、GUI 目验结果（含 depth=5 拥挤度结论）、`pinBusy`/`archiveBusy` 处理、遗留问题。
