# 02 · 三点菜单（PopupMenu）底部裁切：测量后上翻 / 滚动修正

## 你的角色

你是一名前端工程师，在一个全新会话中独立完成本任务。你没有既往会话上下文，本提示词已自包含全部所需信息。

## 仓库与环境

- 仓库：`KyokiWorkstationRelay`（DeepSeek Harness 客户端插件）
- 主文件：`client.js`（约 5639 行，单文件；CSS 为内联模板字符串，类名前缀 `.kwr-`。**具体类名一律以 client.js 实际文本为准**）
- 测试：`test/client-sidebar.test.mjs`
- 运行环境：DSH 0.3.0-rc.4；GUI 真实页面 http://127.0.0.1:11385

## 背景与现状

0.9.4 只把小窗口高度下限从 160px 提到约 440px（静态钳制），**未做真正的测量后上翻 / 滚动修正**：窗口较矮或菜单较长时，PopupMenu 仍会在底部被裁切。

## 证据指针（行号指 client.js，以实际文本为准）

- PopupMenu 组件（约 1945–2025）：只有约 1976 的静态钳制（160→440 下限）与约 1982 的 maxMenuHeight；**无测量**（无 scrollHeight / getBoundingClientRect / useLayoutEffect）、**无上翻**
- 5 个调用点的 anchor 仅 `{left, right, bottom}`（约 2522 / 2531 / 2540 / 2867 / 3280）
- 仅在 resize 时关闭菜单（约 1963 / 1966），**不随侧栏滚动重定位**
- FlyoutPanel（约 2040–2088）已实现完整定位：约 2052–2053 实测、2059 向上对齐、2060 clamp、2068–2073 ResizeObserver / resize / scroll 重排——**定位逻辑可复用**
- 死代码线索：renderWorkspaceMenu 的 preview（约 3597–3672）从未传给 PopupMenu（3681 props 无 preview；6 个 h(PopupMenu) 调用点 3449 / 3681 / 3749 / 3771 / 3800 / 3853 均不传）；menu.previewGroups（约 3336）与 stacked / flip / previewOnLeft / pane（约 1977–2013）是 0.7.0 侧预览的遗留（0.8.0 已被级联 Flyout 取代）

## 任务范围

In：
1. 给 PopupMenu 增加测量后定位：
   - 挂载后实测菜单高度（scrollHeight / getBoundingClientRect）
   - 超出视口底部时上翻（向上对齐锚点）或 clamp 到可视区
   - 复用 / 抽取 FlyoutPanel 已有的定位模式，避免两套逻辑漂移
2. 侧栏滚动时正确定位（重定位或关闭，参照 FlyoutPanel 的 scroll 处理）
3. 验证全部 5 个调用点（约 2522 / 2531 / 2540 / 2867 / 3280）在新定位下行为正确；anchor API（`{left,right,bottom}`）如需扩展保持最小
4. 处理 preview 死代码：
   - **先确认是有意下线还是漏传**：默认按「删除死代码」处理，但**删除前向用户确认一次**
   - 若用户要求恢复 0.7.0 侧预览，则改为把 preview 接线传入 PopupMenu，并相应调整本任务的定位实现
5. 保留或改进 resize 时关闭的既有行为（约 1963 / 1966），说明取舍

Out：
- 工作区菜单内容聚合（属 03）
- 色阶 / 层级样式（属 01 / 04）
- 任何无关重构

## 实现要点与已定决策

- 先读再改：通读 PopupMenu（约 1945–2025）与 FlyoutPanel（约 2040–2088）后再动手
- 优先复用 FlyoutPanel 的实测 / 上翻 / clamp / 重排思路；若可抽出共享工具函数则抽出，但不强制
- 最小 diff：不改变菜单的视觉设计与内容结构
- 删除死代码前必须取得用户确认（仅此一处允许中途询问）

## 验收标准

命令（仓库根目录）：
1. `node --check client.js && node --check index.js` 通过
2. `node --expose-gc --test "test/*.test.mjs"` 全部通过

GUI 目验（http://127.0.0.1:11385）：
1. 客户端插件改动需重载后生效（禁用再启用插件或重启 DSH，随后 Ctrl+Shift+R 硬刷新）；记录实际重载步骤
2. 在多种窗口高度（含刻意拉矮的窗口）下打开各三点菜单：底部不裁切，必要时上翻
3. 菜单打开后滚动侧栏：菜单重定位或关闭，行为一致
4. FlyoutPanel（级联菜单）无回归

## 约束与汇报

- 不破坏既有行为；发现与本文不符的事实，以代码为准并在结果中说明差异
- 完成后汇报：改动文件与行号、测试输出、GUI 目验结果、preview 死代码的处理（含用户确认结论）、遗留问题
