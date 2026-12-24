# v0.9.6 执行提示词索引

## 背景

KyokiWorkstationRelay（DeepSeek Harness 客户端插件，仓库目录 `KyokiWorkstationRelay`）在完成 v0.9.5 四项（04→01→02→03）后，用户在真实页面提出三条反馈：

1. 运行中的呼吸光环特效丑，要改成「从左往右的浪涌」，如果可能配合读取时间线的进度条；
2. 会话原来会自动命名，现在只显示 Session ID；
3. 拖拽按钮（grip）太靠中间，想挪到首行缩进前的位置；⋯ 按钮与归档、置顶按钮太近，容易误触。

本目录收录四份**自包含执行提示词**：每份面向一个全新会话（无历史、无本会话上下文），内含角色、仓库路径、现状、证据指针（file:line）、任务范围、实现要点与已定决策、验收标准与约束。

调查阶段已核实的关键事实（各提示词内有详述）：

- 「只剩 Session ID」**不是 v0.9.5 回归**：goal/agent 驱动会话没有 `kind='user'` 消息，DSH 自动命名按设计不生效；原生 summary 带 `displayTitle`（title → 项目目录名 → sessionId），插件此前未读取。
- 确定性进度信号只有 **goal 投影**（`roundsStarted/maxGoalRounds`）在列表行可得；timeline/todos/turnOutline 等投影均 `summary:false` 拿不到；故进度条仅对 goal 会话条件启用。
- grip 移动是纯 DOM 顺序调整：`data-kwr-drag-handle` 全仓库与 DSH 源码均无读取（死标记），真实拖拽由 `onPointerDown → beginLongPress` 触发。

## 四事项与执行顺序

**01 → 02 → 03 → 04**

| 顺序 | 文件 | 事项 | 理由 |
|---|---|---|---|
| 1 | `01-session-title-fallback.md` | 无标题会话回退链（title → displayTitle → 未命名占位，tooltip 保留完整 ID） | 模型层 + locale + 测试，风险最低、见效最快 |
| 2 | `02-grip-and-quick-actions.md` | grip 挪到行首 chevron 左侧；会话行快捷按钮只留 ⋯ | DOM 结构调整，与 01 无依赖 |
| 3 | `03-activity-surge.md` | 呼吸光环 → 左→右浪涌（纯 CSS） | 独立，完成后即可目验 |
| 4 | `04-goal-progress-bar.md` | goal 确定性进度条（条件启用） | 依赖运行时验证 goal 投影是否到达列表行，验证不过则只做汇报不启用 |

## 总验收清单（各提示词内另有细化）

- [ ] `node --check client.js && node --check index.js` 通过
- [ ] `node --expose-gc --test "test/*.test.mjs"` 全部通过（含新增断言）
- [ ] GUI http://127.0.0.1:14063 目验通过（改动经 plugin_manager 禁用/启用重载 + Ctrl+Shift+R 硬刷新生效）
- [ ] 01：无标题会话 label 不再裸奔 UUID，tooltip 含完整 ID；有标题会话零变化
- [ ] 02：grip 在行首、拖拽双通道（grip 即时 + 主行长按）回归通过；会话行只剩 ⋯，菜单内 pin/archive 可用
- [ ] 03：运行行左→右浪涌、无呼吸扩散；reduce-motion 完全静态无残留；亮色模式可读
- [ ] 04：（运行时验证通过才启用）goal 会话行底进度条比例与 `roundsStarted/maxGoalRounds` 一致并随推送更新；非 goal 会话无进度条
- [ ] 最小 diff、无无关重构、既有行为不回归；改动文件仅限 `client.js`、`test/client-sidebar.test.mjs`

## 使用说明

- **每份提示词开一个全新会话执行**，不要在同一会话串行执行多份。
- 提示词中的行号基于 v0.9.5 完成后的 `client.js`（约 5630 行）；类名前缀形如 `.kwr-…-`，**一律以执行时 client.js 实际文本为准**；若有偏差，以代码为准并在结果中说明差异。
- 工作树无 Git 提交；不做 .bak 备份（用户已明确）。
