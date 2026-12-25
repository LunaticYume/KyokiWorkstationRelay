# 03 · grip 残余：最外层分组行（depth=0）命中区左缘补偿

## 你的角色

你是 KyokiWorkstationRelay 仓库的执行工程师，负责本轮 v0.9.8 的 grip 命中区残余修复（TODO-005）：v0.9.7 已把 grip 命中区扩到 24px，但**最外层分组行**因左侧被列表边界裁切，有效命中仅 22.5px。修法方向已定，你负责落地最小 diff、配套测试与命中实测准备。本会话改 `client.js`，**与 01/02 严格串行**（不得同时进行）。

## 仓库与环境

- 仓库根：`KyokiWorkstationRelay`
- 当前 HEAD：`aeee3c4`（v0.9.7 发布提交），本地领先 origin/main 3 提交、未推送，工作树干净
- 客户端单文件：`client.js`（5661 行；类名前缀 `.kwr-` + 占位词，下文以 `.kwr-…-` 表示，实际文本以仓库为准）
- DSH 0.3.0-rc.5；GUI http://127.0.0.1:1793；改动经 plugin_manager 禁用/启用 + Ctrl+Shift+R 硬刷新生效
- 常用命令：
  - 语法检查：`node --check client.js && node --check index.js`
  - 全量测试：`node --expose-gc --test "test/*.test.mjs"`（基线 313 tests / 311 pass / 0 fail / 2 skipped）
- 环境注意：本机有"资料网"门禁，pwsh 命令前可能要求先做一次站点检索；`web_search` 余额不足（402）时改用 bing。

## 背景与现状

v0.9.7（`b0c0a8a`）给 grip 加了 `position:relative;z-index:1` + `::before{content:"";position:absolute;inset:0 -3px}`（18px 视觉 + 左右各 3px 命中外扩）。实测：

- 工作区行有效命中 **24.5px**（达标）；
- **最外层分组行（depth=0）有效命中仅 22.5px**（<24px）——原因：行 `padding-left = calc(var(--kwr-depth,0) * 7px + 1px)`，depth=0 时仅 1px，`::before` 左扩的 3px 中约 2px 被列表边界裁切。

附带已知取舍（保留，不在本轮处理）：`::before` 右扩 3px 压住 main 左缘（chevron 左缘 ~3px），点击该处触发 grip 拖拽而非折叠；`z-index:1` 是命中区生效的必要条件，移除则 main 覆盖伪元素导致命中区失效。

## 证据指针（行号为撰写时锚点，以实际文本为准）

- 行基础 CSS：`client.js:955` `.kwr-…-row{…padding-left:calc(var(--kwr-depth,0) * 7px + 1px);…}`
- grip CSS：`:1049-1051`（`:1050` `width:18px`；`:1051` `::before{…inset:0 -3px}`）
- 分组行渲染：`:3286` `renderGroup`；行容器 `:3294-3302`（`style` 里已有 `'--kwr-depth': Math.min(depth, 5)`，`aria-level: depth + 1`）；分组 grip 按钮 `:3303-3308`
- 对照（不改）：工作区 grip `:3229` 附近
- 测试现状：`test/client-sidebar.test.mjs:609-641`（CSS 断言 `:627-629`、locale 断言 `:638-641`）——现有断言必须继续通过

## 任务范围

**In scope**

1. 分组行渲染处（`:3294-3302`）：当 `depth === 0` 时给行容器加命中补偿标记——`'data-depth-zero': depth === 0 ? 'true' : undefined`（或等效修饰 class，二选一，以最小 diff 为准）。**不做全局缩进改动**。
2. CSS 新增一条针对该标记的规则（就近放在 `:955` 行规则之后或 grip 规则组内）：把最外层分组行的 `padding-left` 从 1px 提到 4px，等效写法如
   `.kwr-…-group-row[data-depth-zero="true"]{padding-left:calc(var(--kwr-depth,0) * 7px + 4px)}`
   （depth=0 时即 4px；仅最外层分组行 +3px，视觉几乎不变，其他行与其他深度不受影响）。
3. 允许按实测微调（如 +2px 即达标则保持最小补偿）；备选方案是把 `::before` 改为不对称外扩（左多右少）——但若造成 chevron 死区扩大则**不采纳**，回退到主推方案。
4. 补测试（`test/client-sidebar.test.mjs`，就近 `:609-641` 区）：
   - 断言 depth=0 分组行渲染带新标记/新 CSS 规则存在；
   - 断言工作区行与非零深度分组行不携带该标记、不受新规则影响（源码级断言即可）；
   - 现有 `:627-629`（18px 宽度、z-index 定位上下文、`::before` 外扩）断言必须原样通过。

**Out of scope**

- 不改 grip 视觉宽度 18px；不动 `::before` 的现有外扩（除非走备选且实测通过）。
- 不动工作区行、非零深度分组行、session 行的 padding 与结构。
- 不改 beginLongPress、main 按钮、chevron 行为；不处理"右扩压 main 左缘"的已知取舍。
- 不处理回归①②（01/02 负责）。
- 不动版本号；不做任何 git 提交/推送（提交由 04 统一做）。

## 实现要点与已定决策

- 已定修法：**仅给 depth=0 分组行做左缘命中补偿**（+3px padding），不做全局缩进调整；验收以最外层分组行有效命中 ≥24px 的实测为准（04 统一实测，本会话先按计算核对：grip 起点 4px → `::before` 左延至 1px，不再被裁切，18+3+3=24px）。
- 新规则必须只命中 `.kwr-…-group-row` + 标记，选择器特异性足以覆盖 `:955` 基础规则。
- 视觉回归红线：最外层分组行标题/chevron 的视觉缩进变化应 ≈3px 以内，不得出现明显跳动；如目测明显，减小补偿并按实测复核对。
- 最小 diff；类名占位词与行号以实际文本为准。

## 验收标准

1. `node --check client.js && node --check index.js` 通过。
2. `node --expose-gc --test "test/*.test.mjs"` 全绿、0 fail；`:627-629` 原断言继续通过；新增标记/规则断言生效。
3. GUI 冒烟：经 plugin_manager 禁用/启用 + Ctrl+Shift+R 后控制台无报错；最外层分组行视觉缩进基本不变；grip 悬停文案不变。
4. 命中实测（≥24px、chevron 无新死区）由 04 统一执行并记入 Done.md，本会话在汇报中给出计算核对结论。

## 约束与汇报

- 只改 `client.js` 与 `test/client-sidebar.test.mjs`；与 01/02 严格串行。
- 锚点漂移先 grep（`renderGroup`、`--kwr-depth`、`-grip::before`）定位；对不上就停止并汇报。
- 如遇与"已定决策"冲突的现实（例如补偿后 chevron 死区实测扩大），停止该分支并汇报，不要擅自更改决策。
- 完成后汇报：diff 摘要、测试总数变化、新增用例名、冒烟观察、计算核对结论、遗留风险。
