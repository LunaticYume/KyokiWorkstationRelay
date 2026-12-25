# KyokiWorkstationRelay v0.9.8 执行提示词包

## 背景

KyokiWorkstationRelay 是 DSH（DeepSeek Harness）的客户端插件，客户端为单文件 `client.js`（5661 行，类名前缀 `.kwr-` + 占位词，下文以 `.kwr-…-` 表示）。当前 HEAD `aeee3c4` 为 v0.9.7 发布提交，本地领先 origin/main 3 个提交、未推送，工作树干净。

v0.9.7 发布后用户报告两项回归（用户要求"只做提示词，不改代码"→ 本包即为执行载体）：

1. **回归① 工作区手风琴折叠失效**：原版工作区内有多个 session 时，切走后旧工作区不再自动收起，「默认折叠 + 仅当前自动展开」的手风琴观感消失。
2. **回归② 按最后访问自动置顶失效**：用户期望"打开旧会话即上浮到工作区内顶部"，实际不动。

另有一项 v0.9.7 遗留的 grip 命中区残余（TODO-005）：最外层分组行（depth=0）有效命中 22.5px < 24px。

本目录收录 5 份自包含执行提示词（本 README + 01–04），每份供一个全新的执行会话独立使用。本轮全部修复折入新版本 **0.9.8**（0.9.7 tgz 已产出，不可原地改）。

## 回归①根因（已核实，主线复核过）

- 机制：`isWorkspaceExpanded`（`client.js:1482-1486`）——显式布尔偏好恒赢；无记录时回落 `holdsCurrent`（当前主视图会话所在工作区，`currentSessionWorkspaceId` `:1512-1520`，经 retainedBy.mainView>0 找会话再映射 workspace）。
- 破坏点：`openSession`（`:2541-2553`）的 `:2548` 对**每次点击会话**调用 `persistWorkspaceReveal`（`:2514-2523`），把工作区永久钉成显式 override=true（写 localStorage + Host saveSidebarPreferences）。显式偏好恒赢 → 碰过的工作区永不自动收起。
- 契约依据（CHANGELOG 0.6.0）：自动展开只应发生在"明确动作"（新建会话、归入分组、新建/移动分组、添加父工作区），**不含打开已有会话**。
- 已定修法：`openSession` 只保留 `revealGroupChain`（揭示分组链），不再写 workspaceExpanded；自动展开交还 holdsCurrent。

## 回归②现状与决策（已核实）

- `sortSessions`（`:1333-1340`）：pinned（pinnedOrder index）→ manual（原生 workspace.sessionIds 序）→ updatedAt 降序 + id tiebreak，与 CHANGELOG 0.7.0 一致，代码自 0.9.3 未变。
- 宿主语义（rc.5 asar 证据）：updatedAt 只在 user-authored durable message 时推进；打开/查看会话不 bump；retainedBy.mainView 是本地引用计数不写 updatedAt。即"按最后访问时间上浮"在当前宿主从未存在。
- 两个候选解释：a) 用户 orderBy 偏好被卡在 'manual'（manual=原生 attach prepend 序，打开旧会话不上浮）；b) 宿主 updatedAt 语义（只读浏览不浮动）。
- 已定决策：实现"打开即上浮"自跟踪——`openSession`（`:2541`）成功打开后在 localStorage 记 `lastAccessAt[sessionId]=Date.now()`（容量上限 200 条 FIFO），`sortSessions` updated 模式用 `max(lastAccessAt[id], updatedAt)` 排序；同时运行时先取证用户 orderBy 偏好（localStorage 'kwr.sidebar.localPrefs.v1' 与 partitions.json view.sidebarView），若偏好是 manual 则记录并在结论中说明。updatedAt 解析兼容 ISO 字符串（Number||Date.parse）做防御。

## grip 残余（TODO-005，用户委托决策，已定）

- 现状：v0.9.7 `b0c0a8a` 给 grip 加了 `position:relative;z-index:1` + `::before{content:"";position:absolute;inset:0 -3px}`（18px 视觉 + 左右各 3px）。实测工作区行有效命中 24.5px（达标）；**最外层分组行（depth=0，行 padding-left=1px）左侧被列表边界裁切，有效命中仅 22.5px**。
- 已定修法：给 depth=0 分组行一个仅用于命中的左缘补偿——渲染处在 depth===0 时加标记（`data-depth-zero` 属性或修饰 class），CSS 对该标记把行 padding-left 从 1px 提到 4px（仅最外层分组行 +3px，视觉几乎不变）；验收以最外层分组行有效命中 ≥24px 的实测为准。备选：把 ::before 改为不对称外扩（左多右少），但若造成 chevron 死区扩大则不采纳。
- 已知取舍保留：::before 右扩 3px 压住 main 左缘（chevron 左缘 ~3px），点击该处触发 grip 拖拽而非折叠——z-index:1 是命中区生效的必要条件，移除则 main 覆盖伪元素导致命中区失效。

## 执行顺序与理由

严格按 **01 → 02 → 03 → 04** 顺序执行，不得并行或跳序：**01/02/03 都改 `client.js`，必须串行**，避免并发改同一文件互相覆盖；04 在三项改动全部落地后做统一验收与提交收尾。

| 提示词 | 内容 | 改动面 |
|---|---|---|
| `01-fold-accordion-restore.md` | 回归①：openSession 移除 persistWorkspaceReveal，手风琴恢复 | client.js + client 测试 |
| `02-session-order-restore.md` | 回归②：lastAccessAt 自跟踪 + updated 模式 max() 排序 | client.js + client 测试 |
| `03-grip-depth0-hitarea.md` | grip：depth=0 分组行命中区左缘补偿 | client.js + client 测试 |
| `04-verify-and-commit.md` | 统一 GUI 目验、bump 0.9.8、CHANGELOG、tgz、本地拆分提交 | 全仓收尾 |

## 总验收清单

- [ ] `node --check client.js && node --check index.js` 通过
- [ ] `node --expose-gc --test "test/*.test.mjs"` 全绿（基线 313 tests / 311 pass / 0 fail / 2 skipped；新增用例后总数增加，仍 0 fail）
- [ ] 手风琴：打开会话 A 的工作区展开，切到会话 B，A 所在工作区（无显式偏好）自动收起；显式折叠的当前工作区不自动打开
- [ ] 排序：updated 模式下打开旧会话立即上浮到工作区内顶部（lastAccessAt）；manual 模式行为不变
- [ ] grip：最外层分组行有效命中 ≥24px、视觉缩进基本不变、chevron 无新死区
- [ ] package.json / index.js VERSION / README（当前版本 + 安装包名）统一为 0.9.8，test/ids.test.mjs 与 test/pack.test.mjs 版本断言同步；CHANGELOG 新增 `## 0.9.8`；0.9.8 tgz 产出
- [ ] git 本地拆分提交完成且**未推送**；TODO/Goal/Done（local-only）更新

## 使用说明

- 每份提示词在**全新会话**中独立执行：把对应 `.md` 全文作为该会话初始指令。
- 提示词中的行号是撰写时的定位锚点（撰写于 HEAD `aeee3c4`），**一律以实际文本为准**；client.js 是单文件大文件，先 grep 锚点定位再动手。
- 执行者如遇与"已定决策"冲突的现实（锚点漂移、宿主行为不符），停止该分支并汇报，不要擅自更改决策。
- 环境注意：本机有"资料网"门禁——pwsh 命令前可能要求先做一次站点检索；`web_search` 余额不足（402）时改用 bing。一般不影响本包任务。
- Goal.md/TODO.md/Done.md 在 .gitignore 中为 local-only：只更新、不强制 add。
