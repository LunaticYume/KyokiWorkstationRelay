# Changelog

## 0.9.13

- 包身份迁移：npm 公共包名改为无 scope 的 `kyoki-workstation-relay`，版本升至 0.9.13；从 `@local/kyoki-workstation-relay` 迁移前须先在 DSH 中移除旧包，两个包不能同时启用。存储目录 `storages/kyoki-workstation-relay/`、RPC 命名空间 `relay`、界面偏好 key 与 LAN 协议标识保持不变；插件行 `name`、Host 导出名与客户端模块注册 `id` 同步更新。
- npm 发布配置：移除 `private`，补齐 `repository`/`homepage`/`bugs`、`publishConfig`（公共 registry，`access: public`）与 `prepublishOnly` 检查；`files` 白名单收窄为运行时与用户资源，不再将内部 `docs/prompts/` 打入 npm 包。
- 文档：更新 README 安装说明，明确 DSH 0.3.0-rc.5 与 0.4.0-rc.1 均存在的 GitHub HTTPS 重复安装缺陷（根因在 DSH 安装器），推荐使用 npm 或 Release `.tgz`；新增 [发布指南](docs/PUBLISHING.md)。

## 0.9.12

- 兼容 · DSH 0.4.0-rc.1：`engines.dsh` 改为 `^0.4.0-rc.1`；工作区目录统一经 `ctx.workspaceRegistry.environments.mainDirectory(ws.defaultEnvironmentId)` 获取，工作区状态改用插件本地 `fs` 检查（存在且可读）；客户端 `remote:desktopFiles`、`uiSession:sessionStatus` 迁移到冒号服务键；宿主 relay 命名空间新增 `archiveAllSessions({workspaceId})` 调 `workspaceRegistry.archiveAllSessions`，并识别 0.4 的 `WorkspaceActiveSessionsError`，保留活跃会话定向提示与失败回退。
- 面板 · 文案精简与双开关：zh/en 主页描述压缩为一句功能短句（27/57 字符），面板内嵌 19 处文案重写并保留 key/插值；RelayPanel 头部新增「同步引擎」「分组美化」两个独立 `role=switch` 开关。同步开关经 `saveSettings({patch:{enabled}})` 持久化、tree 回传 `enabled`，关闭即停止周期同步与监听并空转 `syncNow`，失败回滚并提示；分组美化开关复用 `sidebarPref` 管道，两开关互不影响。
- 文档 · README 先美化后同步：将美化能力（分组、快捷操作、活动色阶、接管与偏好）置于安装之前，同步能力置于安装之后；原安装与 GitHub 升级说明保留，DSH 要求同步为 `^0.4.0-rc.1`（本机按 0.4.0-rc.1 验收）。
- 折叠阈值 · 默认 K=5 与详情页自定义：`sidebarView.overflowThreshold` 默认 5、clamp 3–50、非数回退 5，宿主校验、客户端归一化与合并链路贯通；`renderWorkspace` 从 sidebarView 读取每工作区直出数。RelayPanel 无选中概览卡新增数字控件（± 步进与 number 输入，越界 clamp，宿主保存失败回滚并提示）；本地覆盖刷新后保持。
- 发布：六处版本锚点统一为 0.9.12（package.json、index.js VERSION、README 当前版本与两处包名、test/ids 与 test/pack 断言），重建 `dist/local-kyoki-workstation-relay-0.9.12.tgz`；全量测试 332 tests / 330 pass / 0 fail / 2 skipped。提交按 05 建议分组（代码、README、发布收尾），均本地提交、未推送；`dist/` 与 `*.tgz` 按 `.gitignore` 不入库。

## 0.9.11

- 新功能 · 同工作区会话超量收纳（K=10）：`renderWorkspace` 的 children 只在渲染层拆分 `visible = sessions.slice(0,10)` 与 `rest = sessions.slice(10)`；`rest.length > 0` 时在末尾追加一行复用 `renderBucket` 的 overflow 容器（key `bucket:overflow:<workspaceId>`，文案 zh「还有 {count} 个更早会话」/ en「{count} earlier sessions」）。模型层与 `filterWorkspaceSidebarModel` 绝不截断，因此搜索可命中折叠区会话；`overflowExpanded` 为独立 Set 状态，默认空即折叠，用独立 localStorage 数组持久化，`searching` 时短路强制展开；legacy `bucket:unassigned` 等既有 bucket 的 collapsed 语义不变，flat 视图仍直出完整列表。
- 样式 · 容器行琥珀/古铜色系 16 档：仅对逻辑分组行与工作区行新增 16 条 `:is(.kwr-{T}-group-row,.kwr-{T}-workspace-row)[data-recency="N"]` 覆盖，使用 hue≈38° 的暖琥珀色 ramp（tier0 `rgb(224,167,70)` → tier15 `rgb(248,243,236)`）；会话行保留原 16 档蓝色 recency 系，既有蓝色规则与 `::before` 洗色、running/completed halo、静态左竖条、goal 进度条均通过 `--kwr-rec-*` 变量自动联动。容器行 hover/menu-open edge 重置为中灰 `rgba(152,160,172,.55)`；分组色点与调色板未改。对比度按运行时 20 等分 alpha 合成采样：直接用蓝梯 alpha 时深色最坏 5.29:1 不达标，故按回退决策先只调容器 alpha（0.75×蓝梯、形状不变，0.390→0.120）；复测真实令牌深色最坏 **7.13:1**（tier0）、浅色最坏 **13.80:1**（tier0），均高于门槛（深 ≥6.63:1、浅 ≥8.89:1），未启用候选 2 taupe。
- 发布：版本统一为 0.9.11（package.json、index.js VERSION、README 当前版本与包名、test/ids 与 test/pack 断言），重建 `local-kyoki-workstation-relay-0.9.11.tgz`；全量测试 322 tests / 320 pass / 0 fail / 2 skipped。说明：v0.9.10 已先行作为 GitHub 仓库直装说明的纯文档/版本发布（`58fa874`，含 tag 与 origin/main），因此 `docs/prompts/v0.9.10/` 原定的收纳与色系功能改为紧随其后的 0.9.11 发布，不改写既有提交与 tag。

## 0.9.10

- 文档 · GitHub 仓库直装与升级：说明 DSH 0.3.0-rc.5 在已有旧版时重复使用同一 HTTPS 仓库地址，`pnpm` 虽已更新版本，但依赖文本仍保持 `github:LunaticYume/KyokiWorkstationRelay`，导致 DSH 报「无法从依赖变更中确定安装了哪一个包」；补充 Release 安装包、GitHub 简写与先移除旧版后重装三种方式。问题位于 DSH 的安装识别逻辑，插件仓库字段无法绕过。
- 发布：版本统一为 0.9.10（package.json、index.js、README 与测试断言），重建 `local-kyoki-workstation-relay-0.9.10.tgz`；运行时代码与 0.9.9 相同，仅文档与版本元数据变化。

## 0.9.9

- Fixed · 回归① 会话命名：`sessionTitleOf` 回退链改为 `title →（blank ? blankLabel : shortIdOf(sessionId)）`，完全移除 `displayTitle` 回退（v0.9.6/v0.9.7 引入后导致同工作区无标题会话全部同名为目录名）；新增 `shortIdOf`（去 `session-` 前缀取 UUID 首段 8 位），新建会话恢复「新会话」占位，首轮对话后由 Host 自动命名接管，tooltip 仍含完整 session id。
- Reverted · 回归② 点击重排：完整回退 `5a46c52` 引入的 `lastAccessAt` 点击记录排序（常量、读写/剪枝函数、状态注入、useMemo 依赖、openSession 记录点与导出全部移除），恢复 v0.9.7 的 pinned → manual → updatedAt 降序；仅保留 `parseTimestamp` 对 updatedAt 的 ISO 防御解析。
- Fixed · 回归③a 折叠遗留：host（`index.js` 新增 `tryWorkspaceExpandedTrueClearedMigration`，marker `view.workspaceExpandedTrueCleared`）与 client（模块加载期一次性清理，localStorage 标记 `…trueCleared.v1`）两端各跑一次性迁移——删历史 `workspaceExpanded=true` 键、保留显式 `false`、丢弃脏数据，marker 防重跑；`persistWorkspaceReveal` 的合法 true 写入不受影响。
- Fixed · 回归③b 动效观感：`prefers-reduced-motion:reduce` 块内 running/completed `::after` 只保留左竖条 `box-shadow`（`inset 5px 0 0` / `inset 4px 0 0`），删除整行 3px 内嵌描边环与 32/36px 内发光晕；`{animation:none;background:none}` 基础规则逐字保留，allow-motion 浪涌（`kwr-halo-surge`/`kwr-halo-sweep`）一行不动。
- 发布：版本统一为 0.9.9（package.json、index.js、README 与测试断言），重建 `local-kyoki-workstation-relay-0.9.9.tgz`；全量测试 318 tests / 316 pass / 0 fail / 2 skipped。真实桌面验收记录见 [Done.md](Done.md) 的「v0.9.9」节。

## 0.9.8

- 回归① · 工作区手风琴恢复：`openSession` 不再调用 `persistWorkspaceReveal` 写入 `workspaceExpanded`，只保留 `revealGroupChain`；打开已有会话后旧工作区交还 `holdsCurrent` 自动折叠，显式偏好仍优先。新增源码级与模型层回归断言。
- 回归② · 会话“打开即上浮”：打开会话成功后在独立的本机 `lastAccessAt` 存储中记录访问时间（独立 localStorage key，上限 200 条，按时间戳 FIFO 剪枝）；`updated` 模式改用 `max(lastAccessAt, updatedAt)` 排序，兼容 ISO 字符串与异常时间值，`manual` 与 pinned 语义保持不变。运行时取证宿主 `view.sidebarView.orderBy=updated`，本地无 `orderBy` 覆盖。新增写入/剪枝、排序与接线测试。
- grip 最外层分组行命中补偿：depth=0 分组行新增 `data-depth-zero` 标记，CSS 仅将该行 `padding-left` 从 1px 提到 4px（+3px），其他行不受影响。真实桌面渲染页以 `document.elementFromPoint` 每 0.25px 扫描 9 条最外层分组行，有效命中宽度均为 **24.75px**（≥24px）；视觉缩进仅 +3px，chevron 中心仍命中 main，已知左缘重叠与工作区/非最外层分组一致（1.25px）。完整键盘拖拽模式仍留在 TODO-005。
- 发布：版本统一为 0.9.8（package.json、index.js、README 与测试断言），重建 `local-kyoki-workstation-relay-0.9.8.tgz`；全量测试 318 tests / 316 pass / 0 fail / 2 skipped。真实桌面验收记录见 [Done.md](Done.md) 的「v0.9.8」节。

## 0.9.7

- `scripts/pack.mjs` 发布打包加固：读取 `index.js` 版本常量时容忍双引号与任意空白；入口判断先对两侧路径做 `fs.realpathSync.native` 归一；Windows 的 `pnpm.cmd` 回退路径改为显式调用 `cmd.exe /d /s /c`（不再把参数数组与 `shell:true` 并用，消除 Node DEP0190）；校验 `pnpm pack` 末行产物的 basename 必须等于由包名与版本推导的期望名并确认文件存在，否则非零退出。
- grip 可达性（方案 b）：保持 18px 视觉宽度，用自身 `::before`（`inset:0 -3px`）扩到约 24px 命中区，并加 `z-index:1` 让外扩区盖在相邻 main 按钮之上。新增 `drag.gripWorkspace` / `drag.gripGroup` 动作语 locale 专供 grip 的 `title`/`aria-label`；旧 `drag.pickup*` 仍用于拖拽进行中状态栏。实测工作区行有效命中宽度 24.5px；最外层分组行左侧受列表边界裁切为 22.5px，完整键盘拖拽模式延后到 TODO-005。
- blank 空会话重命名修复：`sessionTitleOf` 的回退顺序对齐原生 `displayTitleOf`，改为 `title → displayTitle（≠ sessionId）→ blankLabel（仅 blank）→ 未命名占位`；尚没有任何消息但已手动改名的空会话会显示新标题，tooltip 仍带完整 Session ID。
- 「归档所有会话」定向错误提示：`WorkspaceArchiveError` 或 `workspace/sessions-active` 时提示「有活跃会话未归档，请先结束或暂停正在运行的会话」，其他错误保留通用描述；归档返回值数组契约经宿主源码核实无需改主流程。
- 真实桌面验收记录见 [Done.md](Done.md) 的「v0.9.7」节：正常/减少动态效果下的浪涌与完成态、工作区右键菜单、goal 进度条、16 档色阶对比度、grip 命中实测、blank 会话重命名与层级回归逐项记录；触屏硬件、系统鼠标手感与截图受环境限制的项明确标注未验证。

## 0.9.6

- 适配 DSH 0.3.0-rc.5。
- 无标题会话不再只显示完整 Session ID：标题回退链改为 title → displayTitle（项目目录名，非空且不等于 sessionId 才采用）→ 本地化「未命名会话 / Untitled session」；悬停 tooltip 恒含完整 Session ID 以便区分同名会话。此前 goal/agent 驱动会话因没有 user 消息拿不到原生自动命名，只能显示 UUID。
- 工作区/分组行的拖拽手柄挪到行首 chevron 左侧（收窄至 18px 并收掉 main 左 padding，替代部分首行缩进占位）；主行长按拖拽保留。
- 会话行快捷按钮只保留 ⋯，归档/置顶收进 ⋯ 菜单（菜单项原本就有），消除相邻误触。
- 运行中特效由呼吸光环改为左→右浪涌（渐变 background-position 平移 + 静态左边条）；完成态为同向单次扫过；reduce-motion 下完全静态且无残留；删除旧 kwr-row-breathe/complete 死代码与只定义未使用的 --kwr-rec-glow 变量。
- goal 驱动会话运行中行底显示确定性进度条（roundsStarted/maxGoalRounds，来自 goal 投影；列表行取不到 goal 值时安静不渲染；timeline/todos 等投影列表行不可得，不做近似）。
- 收尾修复：统一 `index.js` 的 `VERSION` 与 README 版本/安装包名（恢复可打包）；`/relay/peer/hello` 与后台会话导出元数据改用统一的 `appVersion`；完成态扫过动画结束后不再残留半条渐变；`goalProgressOf` 对空 `roundsStarted` 安静降级；`shareId`/`peerId` 增加白名单校验与存储路径 containment 防护。

## 0.9.5

- 修复 16 档活动色阶整段失效：色阶规则选择器多写一个 `{` 导致整段 CSS（色阶、新光环、拖拽高亮、sr-only 等）被浏览器丢弃；同时修正光环 keyframes 把 RGB 三元组当颜色用的问题，补齐 tier 10–15 变量并补 16 档测试断言。
- 分组/工作区/会话三级行层级：分组字重 600 + 彩色圆点 + chevron，工作区字重 400 + 文件夹图标，会话字重 300 + branch 图标；桶行改为短横样式，不再与分组雷同。
- 三点菜单（PopupMenu）真正的视口定位：挂载后实测高度，超底上翻或限高内滚；随滚动/resize 重定位，触发源离开视口自动关闭；清理 0.7.0 侧预览遗留的死代码。
- 工作区三点菜单补齐原生等价动作「在文件管理器中显示 / 归档所有会话」并绑定行右键，菜单内加入「恢复原生侧边栏」。共享 contextMenus 聚合方案已实际尝试，但因原生重命名/删除对话框依赖被遮蔽的原生 WorkspaceBrowser 而回退；第三方 target:'workspace' 贡献暂不可见，待 DSH 上游解耦。

## 0.9.4

- 可见名称改为 KyokiSynchronizationRatio（取自 EVA 同调率）；README 增加 AI 生成与自用声明。
- 活动色改为 16 档绝对年龄色阶，仅以渐变着色行首前半段并随缩进变短；缩进与标题布局收紧，增强分组/工作区/会话区分；扩大运行/完成光环。
- 修复面板新建分组等使用浏览器 prompt 在 Electron 无效的问题；继续完善菜单与发布材料。

版本说明按发布时间倒序排列。较早版本保留原始措辞；当前安装、配置和安全边界请看 [README](README.md)。

## 0.9.3 变化

- 色阶恢复为按**绝对年龄**的 10 档（蓝→淡冰白），同工作区内的每个 **session 行**也独立按自身 `updatedAt` 着色；工作区/逻辑分组行仍取其后代中最晚活动。最远档恢复为淡冰白 50% 背景，避免 0.9.2 的位次色阶在同龄行间看起来比旧版更差。
- 运行/完成仍保留左侧高亮竖条与高光呼吸；会话行也有独立色阶。

## 0.9.2 变化

- 修复 PairingGuide 的 `sameAccountRequired is not defined`：解构改名后两处引用未更新，组件首次渲染即抛 ReferenceError 并被 PanelBoundary 捕获；现在传参、初始状态与 effect 都使用同一 `requiredProp`，真实点击“添加端点”可进入配对向导并正常返回。
- 色阶从按绝对年龄改为主按**当前可见行的最近时间位次**分 10 档（最新最蓝，越远越淡/越暗），避免同龄行全部同档；无活动项始终落在最末档。蓝底档 0–4 用白字，浅档 5–9 用深海军蓝字，浅色主题仍用深色文字，透明 0.55 → 0.08。
- 运行中/刚完成的动效从整行弱描边改为**左侧高亮竖条 + 高光呼吸**：无动画时也始终有静态 3px 左条与边缘描边，完成脉冲 5 次后停止；`prefers-reduced-motion` 保留左条与静态强描边。

## 0.9.1 变化

- 修复点击“添加端点”可能整页白屏：`remote()` 现在捕获同步抛出的传输错误并转为 rejected Promise，避免从 React effect 冒泡；管理面板新增独立 `PanelBoundary`，任何渲染异常只在面板内显示原因与“返回总览”，点击后以全新状态重建面板，不再拖死整个页面。
- 移除工作区行右侧重复的 `>` 快捷按钮；折叠仍由最左箭头/整行主按钮完成，`⋯` 菜单的折叠文字项保留给键盘与触屏。
- 活动色阶改为**整行背景**：工作区与逻辑分组标题行使用对应色阶的 `rgba(…, 0.5)` 覆盖从缩进到行尾；会话行不染色。暗色主题 recent 蓝底白字、浅档淡蓝底深海军蓝字，浅色主题使用深色文字；不靠降低整行 opacity。运行慢呼吸与完成短脉冲只改变内描边/光晕，不闪标题文字；减少动态效果下为静态描边。

## 0.9.0 变化

### 可读性、自定义分组与隐藏
- 会话悬停显示完整标题；只有标题缺失时才回退 Session ID。会话菜单仍可复制 ID。
- 工作区快捷区和 `⋯` 菜单新增真实本机文件路径显示及复制；无本机挂载时禁用并说明。远端相对目录不冒充本机路径。
- 分组悬停快捷区和菜单新增上移/下移、折叠/展开、隐藏其工作区；上移/下移只交换同一父级中相邻可见兄弟，保留所有后代和成员，边界禁用。
- 隐藏是本地呈现偏好：`localPrefs.hiddenGroups` 记稳定组 ID，递归隐藏后代组及其工作区，不影响文件/会话同步；插件总览“已隐藏的工作区组”列出隐藏组、涉及工作区数量并支持恢复。恢复父组不会误清子组的独立隐藏标记。
- 工作区快捷区与菜单新增折叠/展开。折叠、展开、视图选项改为**本地优先**：立即写浏览器本地偏好，Host 保存 best-effort，不因 403/网络失败回滚。旧 Host `collapsed/workspaceExpanded` 在无本地明确选择时继续作为底值。

### 拖动与错误体验
- 分组、工作区新增常驻可见的 `grip` 拖拽柄：按下即捕获 pointer，移动后立即可拖；保留主行长按辅助。触屏拖拽柄 `touch-action:none`，不会误触折叠；仍支持 ghost、落点高亮、自动展开/滚动、Esc/取消/失焦、失败提示及菜单上移下移等价操作。
- RelayPanel 操作错误 8 秒自动过期并可手动关闭；Sidebar 提示同样自动消失。宿主轮询失败不再作为每 3 秒复活的阻塞 Alert；单个离线对端属于预期，不应阻断其他对端或全局界面（真实多端离线仍需实机验收）。
- 说明：`saveSidebarPreferences` 的 HTTP 403 根因需要实际响应头/DSH 访问策略确认；本地优先确保它不再破坏折叠，但排序、映射等其他 Host 业务写仍如实报失败。

### 最近活动色阶
- 工作区与逻辑分组行新增细竖条指示器：按最晚 `session.updatedAt` 分五档，≤15 分钟明亮天蓝、≤1 小时蓝、≤1 天浅蓝、≤7 天淡蓝、更早或无活动低饱和淡冰白（低透明度，避免在暗色下比蓝色更抢眼），浅色主题仍用正常标题对比色。
- 子树有运行中 session 时显示约 2.2 秒慢呼吸光晕；有 `completionUnread` 时播放约 0.55 秒脉冲 5 次后停止并保留静态高亮，不永久快闪；`prefers-reduced-motion` 使用静态轮廓。颜色不是唯一信号：悬停标题含最近活动时间/运行中/刚完成。
- 活动时间不改原生数据、不入库；前端每分钟刷新。默认推荐 5 档；若嫌噪声可后续降为三档或仅运行/完成动效。

### 缺陷审计修复
- 修复设置树规则后调用未定义 `setData` 导致“后端成功、前端报错且不刷新”。
- 修复新建映射分组时校验读旧磁盘导致必然失败；清理新建选择防重复建组；忽略映射可从面板恢复；映射写入前校验本地组并回滚新建 share。
- 修复后台会话同步：发送端从真实工作区计算相对目录/物理叶名（不再发空字段）；归档 diverged 不再误推旧 canonical；接收端 `autoError`/未映射不再被发端记为 synced；默认仅文件模式不接收自动物化；防回环排除派生会话的后代；缺少 eventCount 时指纹包含 revision/更新时间。
- 种子会话 `createdAt` 使用数字 epoch 匹配 DSH；监听失败清空 server 以便真实重试；配对不再把 `0.0.0.0` 或未监听回环地址存为可达端点；账号总超时预算共享 deadline。
- 修复 PairingGuide 旧状态回写、阻塞暂停后不生成、加入指纹旧值/不匹配仍可点；会话范围保存失败回滚；树键盘不再吞内嵌 switch/按钮；InlineInput 输入法组合 Enter 不提交；flyout 第一层 Esc 可关闭；拖拽无关滚轮取消/自动展开重入/卸载清理。
- 0.8.0 自动会话物化仍未经真实双机验收，测试仅覆盖可自动化的部分；详见测试说明，不把静态检查当作全量保证。

## 0.8.1 变化

### 配对码与账号指纹为什么之前不生成
- 旧版在 `verifySameAccount` 开启但本机 DeepSeek 账号未登录/无账号 ID 时，于生成配对码前直接失败；可选账号开关把基础 LAN 配对锁死。
- 配对码和账号指纹是**内存临时值**：码默认 2 分钟有效，重新生成会作废旧码；只有设备 UUID/标签属于持久安装信息。磁盘仅出现 `device.json` 是正常现象，不代表生成成功。
- 账号指纹是 `sha256(DeepSeek userId + NUL + 本次配对码)`，不是设备 UUID，也不是长期设备指纹；没有可用账号身份时不会伪造。

### 0.8.1 修复
- 账号状态显式区分 `ready / signed-out / identity-missing / unavailable / error / timeout`，每个探测有界超时；公开 DTO 不暴露 userId。
- 校验关闭时，`pairingOpen` 立即生成码、地址和有效期，不再等待账号探测；主机卡异步补上账号指纹，若身份未就绪则显示不可用原因。
- 校验开启但身份未就绪时显示明确阻塞卡和“暂停同账号校验并生成配对码”动作；未确认暂停前不生成、不兑换。暂停后保存 `false` 并原位生成码。
- `saveSettings({verifySameAccount:true})` 只在账号状态 `ready` 时成功；旧坏设置不会自动静默降级。监听关闭/绑定失败、生成失败与账号原因显示在主机/监听卡内。
- 配对页显示真实设备 UUID 并注明“设备标识（非指纹）”；顶栏“本机”显示的是设备名称/标签。配对码、账号指纹、设备标识均提供复制反馈。
- 加入端输入配对码后可看到本机对该码算出的账号指纹并复制，可粘贴主机指纹得到一致/不一致提示。
- **安全加固**：`verifySameAccount:true` 时服务端对缺失、错误、无账号身份的指纹一律 403 拒绝，不再被旧 `accountMismatch:warn` 削弱；本地 `claimPairing` 同样严格。失败不创建 peer、不发放 token。升级后旧弱配置也会被强制校验。

## 0.8.0 变化

### 更紧凑可读的侧栏
- 行缩进只计算一次：`2px + min(depth,5)×10px`，会话标题不再叠加两次缩进；深度超过 5 使用固定缩进避免挤没标题。
- 隐藏的快捷按钮默认宽度为 0，不再占用标题宽度；悬停/键盘聚焦/菜单打开时展开。触屏只常驻 `⋯`，其余动作保留在菜单中。
- 分组/工作区/会话热区保持 ≥28px；分组用色点粗体、工作区用文件夹图标、会话用更小字重与固定 30px 内距区分。

### 文件夹与共享快捷操作
- 客户端正式注入 DSH `remote` 与 `remote.desktopFiles`（package 声明 api-remotes、api-workspace-files）；会话 `⋯` 菜单“打开本地工作区文件夹”恢复可用，失败时显示宿主原因。
- 会话 `⋯` 菜单新增“登记为共享”：所属工作区尚未登记时一键登记并刷新；已登记或无工作区时禁用并说明。

### 逐层悬停的分组选择
- 移除单窗全展开与可见表头；工作区 `⋯ → 归入分组…` 悬停后只打开**第一层顶层逻辑分组**。
- 有直属子组的行尾部有独立箭头，悬停约 140ms 或方向键 → 才在右侧打开下一层，仅列直接子组，可逐层进入任意深度；主行点击/Enter 直接把工作区移入该组。
- 每层独立测量尺寸定位：右侧不足翻左，底部不足向上对齐并按剩余高度滚动，窄屏夹紧到视口；滚动/缩放只重算不关闭。hover 延迟与安全走廊防止斜移误关，点击箭头可固定展开链。
- 键盘 ↑↓/Home/End 当前层移动，← 返回上一层，Esc 逐层收起，最终还焦 `⋯`；每层可内联新建子组并归入。

### 会话同步范围（LAN 对等端）
- 工作区共享详情新增“会话同步范围”：只同步工作区内文件（默认）／同步工作区内全部会话／部分同步（勾选会话）。范围与选择仅本机保存、不发布、不覆盖对端策略；组级共享（无具体工作区）保持仅文件。
- 后台 `sessionSync` 随同步周期按 share×peer 方向运行：`all` 取工作区全部根会话，`selected` 与当前工作区根会话求交，祖先已选则由 bundle 带入后代；运行中等待静默，归档会话包含在内。仅 LAN 对等端支持，其他端点文件同步不受影响。
- 出站按事件数指纹避免重复导出，失败指数退避、每轮限额、逐根隔离；附件仍受 32 MiB 限制。会话归档更新不阻塞文件同步。
- 入站先验证显式 `kyoki-session-sync/v1` 信封与来源共享方向，再写入 Relay 归档。首次收到根会话且对端映射已确认到本机工作区时，通过公开 `sessionData.create` 自动新建一个 `session-<uuid>`（只含根会话，子代理留归档）。后续 fast-forward 只更新归档并标记待应用，分叉只存分支待显式选择；不会追加或覆盖已有 DSH 会话，不传播删除。
- 自动物化的会话标记 `origin:'relay-sync'`，后台出站始终排除，防止 all 回传或经其他 peer 级联。其本地继续对话不会自动合并回源。旧对端/未映射只归档，不自动进入 DSH。
- 说明：这是“首次自动进入 DSH 列表 + 归档增量追平”，不是消息级实时双向合并。

### 跨设备分组/工作区映射
- 新增本地专用 `mappings.json` 档案（`peerOffers` + `profiles`），按 peer 独立保存；不发布、不参与 canonical `mergeDoc`。旧 pending 继续兼容。
- LAN 元数据增加 `workspaceOffers`：每个共享只发布 `relativeDir`（相对共享根的规范 POSIX 目录，空串表示根）、`leafName`（真实物理叶子目录名）、显示标题和分组 id；不发布 `rootPath`、绝对路径或本机 workspaceId。匹配以完整相对目录 + 实际叶子名 + 来源共享为准，同名 basename 不足以匹配。
- 对等端详情新增“同步映射”：为远端逻辑组选择复用本机已有分组、新建同名分组或忽略，并选择保持本机组名或跟随对端名（仅本机显示别名，不改 canonical 组名）；为远端工作区选择本机已登记工作区作为落点。确认前不创建共享/不写入；忽略状态保留。
- 已确认的映射优先用于侧栏/树的显示归组；名称别名不覆盖本地组 canonical title。若选择的本地工作区已有不同 shareId 的共享，本版只建立分组/显示与会话落点映射，不复制或合并该文件共享关系，避免双同步。

## 0.7.0 变化

### 官方级顶部工具栏与视图选项
- 顶部恢复官方布局：标题、展开式搜索、视图选项（滑块）、添加工作区；按钮约 28px、栏高 36px、使用 DSH tokens。
- 视图选项完整列出官方分组方式（按工作区、按工作区树、平铺）、排序（手动、最近更新）、归档（隐藏、显示、仅归档），并在底部增加 **“Kyoki 工作站——启用分组侧边栏”** 复选项。
- Kyoki 勾选时使用插件逻辑分组；取消或点选官方分组方式后在当前 occupant 内渲染对应的官方自绘视图，菜单始终留在原地。真正卸载回原生组件仍由管理面板/更多菜单的“恢复原生侧边栏”提供。
- 视图偏好保存在自有 `partitions.json` 的 `view.sidebarView`，仅本地、重启保留；非法值整次拒绝。原生 `ViewOptionsMenu` 是 rc.4 私有组件且无工具栏扩展槽，因此这是在其只读限制下最接近原生的实现，不会自动聚合未知第三方顶部按钮。
- `manual` 读取原生 `workspace.sessionIds` / 未归组顺序；`updated` 置顶优先再按更新时间；`flat` 会话平铺。搜索仍为本地标题/路径/完整 ID 过滤。

### 添加父工作区、父逻辑分组与路径嵌套
- 工作区行 `＋`/`⋯` 同级的父目录快捷按钮与菜单项“添加父工作区”：对权威 `workspace.path` 取立即父目录，盘根/UNC 共享根禁用；已登记则定位，不重复创建；否则调用原生 `workspaces.create({path})` 由 Host realpath 校验，成功后继承子工作区逻辑组、写展开偏好并刷新。不移动文件、不改现有 path。
- 已有已登记祖先按原生 `workspace-tree` 规则（盘符/UNC 统一斜线、去尾斜杠、严格目录前缀、最近最长匹配、不扫盘）自动嵌套；仅在**同一逻辑容器**内嵌套（同组或都未分组）。不同组的父子各自留在本组根，移入同组后自动嵌套。
- 分组行新增“添加父逻辑分组”快捷按钮与菜单项；Host `addParentGroup({groupId,title})` 原子插入新父，占据原组在原父级的位置，原组成为其子组 order 0，全部后代与归属保留。成功后自动展开新父链。

### 归入分组的侧边多层预览
- 修复旧版把全部分组塞进单层滚动菜单导致子组落在视口外/仅见父组并列：工作区 `⋯ → 归入分组…` 悬停约 140ms 在主菜单侧边打开完整展开树，颜色点、层级引导线、`aria-level`、当前勾选、子组数量；`collapsed` 逻辑组及其所有后代一次可达。
- 点击任意分组即归入并关闭；顶部有“未分组”；每行 `＋` 可新建子组并把当前工作区移入，底部可新建根组并移入；InlineInput 内 Esc 只取消输入，不误关菜单。键盘方向键移动、Home/End、Enter 选组；空间不足自动翻到左侧或窄屏堆叠，独立滚动与视口夹紧。

### 长按拖拽快捷分组
- 分组行、工作区行主区域长按约 350ms 启动拖拽；移动超过 6px、松手、取消、失焦或滚轮/触摸滚动会取消未激活的拖拽。激活后显示跟随标签、`aria-live` 播报、阻止文本选择和误触 click；Esc、pointercancel、blur 可取消；菜单/按钮仍全功能可用。
- 工作区拖到分组→归入该组；拖到另一工作区→归入其所在组（未分组则移出）；拖到底部投放区→移出分组。分组拖到另一分组：上/下 25% 插入前后，中间 50% 成为子组；拖到投放区→移到顶层末尾。自身、后代、当前归属等无效目标不高亮。
- 折叠目标悬停约 600ms 本地预览展开，drop 成功后持久展开目标父链；列表边缘自动滚动。操作复用 `assignGroup`/`moveGroup` 单飞提交并刷新，失败提示且不乐观改树；拖拽只改变逻辑归属，不改变真实文件或父工作区路径关系。

### 短名称
- 侧栏面板入口及页面标题改为中文 **“Kyoki 同步”**、英文 **“Kyoki Sync”**；package 名、插件 id、RPC namespace、数据目录均保持原样。

## 0.6.0 变化

### 会话行恢复快捷工具栏与 `⋯` 菜单
- 每个会话行在 hover、键盘聚焦或菜单打开时显示快捷按钮：`⋯` 菜单、归档/取消归档、置顶/取消置顶（归档行不显示置顶）；工具条与打开会话的主按钮是兄弟元素，点击动作不会误打开会话。
- `⋯` 菜单按 DSH 原生顺序提供：置顶/取消置顶、重命名会话、标为已读/未读（宿主能力可用时）、分叉会话、复制 Session ID、**打开本地工作区文件夹**、归档/取消归档。操作走公开的 `uiWorkspace` / `sessions.using` / `uiSession.sessionStatus` 服务，不依赖被遮蔽的原生私有对话框。
- 重命名与会话运行中归档使用自绘轻量对话框；归档运行中会话会明确说明将停止其活动，确认后调用 `archiveSession(id,{stopActivity:true})`，成功后可取消归档。
- “打开本地工作区文件夹”只取会话所属原生工作区的 `path`（未归组会话才回退 `cwd`），调用 DSH `remote.desktopFiles.open({path})` 由 Host 校验后交给系统文件管理器；没有桌面能力时给出说明，不调用 shell。
- 本轮仍不注册全局键盘热键。

### 工作区恢复默认折叠
- 未记录偏好时工作区默认折叠；只有当前主视图会话所在工作区自动展开。用户显式展开/折叠优先，手动关闭的当前工作区不会被自动打开。
- 偏好保存在插件自有 `partitions.json` 的 `view.workspaceExpanded`（仅本地，不随分组发布到其他设备），通过 `saveSidebarPreferences` 写入，刷新/重启保留。
- 0.4.0 升级时若旧 homepage 的 `view.expanded` 尚在，会单独一次性迁回其中的显式布尔值，之后不再读取旧文件；旧浏览器 localStorage 仅保留未分组桶的折叠偏好，不再决定工作区展开。
- 新建会话、归入分组、新建/移动分组等明确动作会自动展开目标工作区与分组父链，结果立即可见。分组本身仍按已同步的 `group.collapsed` 折叠。

### 任意深度分组：创建、换父、归入与登记
- 修正“无法创建子分组”：Host 原本支持任意深度，但侧栏没有入口、管理面板创建后又不展开父组导致看似失败。现在侧栏分组行提供 `＋`（就地新建子组，任意深度）与 `⋯`（新建子组、重命名、移动到…、登记共享、删除）；管理面板“添加子分组”改为就地输入并在成功后展开父链。
- 工作区 `⋯ → 归入分组…` 改为分层 `GroupPicker`：直接显示所有存活分组（含空组/子组/孙组）的颜色点、层级缩进与当前勾选；点击任意组即移动，另可移出为未分组；每个组可“在此组下新建子组并归入…”，底部可新建根组并归入。新建不再依赖 `window.prompt`。
- 新增原子 RPC `moveGroup({groupId,parentId,beforeId})`：换父时保留全部后代，校验禁止自身/后代作父；只需移动一个组，Host 自动重排新旧同级 `order` 为连续整数。管理面板上下移只在同父兄弟内操作。新组默认追加到同级末尾。
- `groupShareCandidate` 递归统计后代分组的有效归属工作区（无直属成员的父组也可登记）；与已有共享重叠时界面阻止确认。带 `groupId` 的 `createShare` 成功后会把新 share 写入 `members[shareId]`，使其真正绑定到该分组并随分组同步。
- 已登记共享的工作区本地归组时同时镜像 `workspaceMembers`；移除共享登记前把最后有效组冻结到本地，避免旧组或空归属重现。
- 跨设备合并：墓碑永久优先，不再被更高 rev 的活记录复活；合并/投影后缺失父组归顶层，环内按字典序最小 id 断开父边直到无环，两棵客户端树采用同一规则。

## 0.5.0 变化

### 真正接管 DSH 原生左侧工作区/会话栏
- 通过 DSH 原生 Client Slot 注册 `sidebar.workspaces` occupant（priority `-10`），保留 shell 的全局「新会话」、左侧面板入口、折叠轨道和设置；不替换应用根节点，不调用或依赖 homepage 运行时。
- 树为 **分组 → 工作区 → 会话**：分组层级、颜色、顺序来自插件自有 `partitions.json`，空组与子组照常显示；未分组的工作区与未归入任何工作区的本地会话分别收在树底部的「未分组」「未归入工作区」桶中，不再有单独的顶层「会话同步」列。
- 会话只挂在其所属工作区下，标题取 DSH 原生实时状态中的真实标题；没有标题时回退**完整 session ID**（当前选中的空白会话按原生语义显示本地化「新会话」，同样悬停完整 ID）；悬停始终显示完整 ID。运行状态仅是独立小圆点，不拼接进标题；归档默认隐藏，可在右上「⋯ → 显示已归档会话」中置灰查看。
- 工作区行 hover / 键盘聚焦时显示 `＋` 与 `⋯`：`＋` 在该工作区新建会话；`⋯` 提供新建会话、归入分组（含新建分组并归入）、重命名工作区、登记为共享、立即同步、暂停/恢复同步、删除未登记共享的工作区（只注销注册，不删文件或会话）。已登记共享的工作区需先在中继面板移除共享登记再删除，避免孤立登记。
- 原生 Client 服务提供工作区与会话订阅，本机操作即时反映；插件分组状态由面板与侧栏共用一个 `RelayTreeStore`，带请求序号防旧响应覆盖，并在写操作成功后立即刷新。跨设备合并来的分组以 3 秒轮询与窗口重新聚焦刷新兜底。
- 失败不锁死导航：RPC 不可用时仍显示原生未分组工作区/会话并给出重试；渲染异常会自动注销本插件 occupant，回到 DSH 原生侧栏。中继管理面板顶部可手动「恢复原生侧边栏 / 启用分组侧边栏」，偏好只存当前浏览器本地。
- 原生侧栏被替换后，DSH 自带的列表内搜索/添加工作区全局快捷键可能不再有效；本插件不注册全局热键，使用侧栏顶部按钮（本地搜索、添加工作区、更多）。拖拽排序、全文搜索和多视图模式不在本轮范围。

### Host 归组与同步修正
- 对已登记为共享的工作区执行归组时，Host 自动解析到 `members[shareId]`，不会写进永远读不到的本地镜像；客户端同时显式走 share 通道。
- 分组折叠状态 `collapsed` 现在会持久化并随元数据同步。
- `syncNow` 不再假报成功：目标共享不存在返回错误，共享暂停/宿主禁用或引擎正在同步时如实返回 `{ ran:false, reason:'disabled'|'busy' }`，真正执行才返回 `ran:true`。两处界面的提示据此区分。
- 中继管理面板的树移除会话分支；原会话导出、推送、拉取、分支裁决与接管迁入顶部「会话归档」视图，仍使用原 `sessionList` RPC，不丢功能。

## 0.4.0 变化

### 配对只匹配设备，不绑定任何共享
- 打开「出示配对码（我是主机）」立即生成本机配对码，不需要先选共享工作区；没有任何共享也能配对。
- 一个已配对设备可访问本机当前登记的全部共享；哪些目录真正同步由共享×端点的方向与启停开关决定，不再按工作区配置不同配对码。
- 同一时刻只有一个有效码，重新生成或开关「同账号校验」会让旧码立即失效。
- 局域网监听默认关闭；若未开启，配对页会直接提示并提供「开启局域网配对」一键按钮。

### 分组完全自带；homepage 只做一次性数据移交
- 插件**不再调用 dsh-homepage 的任何服务或接口**，也不依赖它运行。树中 `ctx.get('homepage')` / `sidebarLayout()` 调用全部移除。
- 首次加载时若 `partitions.json` 还没有分组，插件只读一次旧 homepage 保存的 `storages/dsh-homepage/sidebar-layout.json`（纯 JSON 数据导入，忽略其 `mode` 值，`native` 下同样导入 groups/members），将全部组（含空组、颜色、图标、顺序）与成员写入自有 `partitions.json` 并记下迁移标记。之后永不再读该文件；删除或修改旧文件、卸载 homepage 都不影响已导入的分组。
- 分组完全由 Relay 自己管理：新建/重命名、配色、上移/下移、创建子分组、删除（只写墓碑）、把工作区或共享移入分组。已分组的工作区登记为共享时，其分组自动继承到可跨设备同步的成员键。
- 跨设备按 `shareId` 同步分组与成员（`members[shareId]`），未登记为共享的工作区只在本地（`workspaceMembers`）。Lamport 版本 `{c,d}`、墓碑与确定性合并，与到达顺序无关。
- 树的详情区支持「把此分组登记为共享」：仅在存在真实共同父目录且不嵌套时给出候选路径，需再次确认。

### DeepSeek 账号状态与「同账号校验」
- **不需要也不需要再次登录**：直接读取你在 DSH 已登录的 DeepSeek 账号（`deepseekAccount.getState()`，账号 ID 必要时经 `getProfile()` 解析）。页头不再常驻灰色的「未登录」；已登录才显示绿色「DeepSeek 已登录」。
- 「同账号校验（可选）」在配对页以开关说明：开启后只允许登录同一 DeepSeek 账号的设备与本机配对，复用已有登录；两端用 `sha256(账号ID ‖ 配对码)` 交换摘要，账号 ID 不出设备。默认关闭；宿主不支持账号服务时如实提示，不阻塞普通设备配对。

### 会话同步（Session）
0.5.0 起该工具位于中继管理面板的「会话归档」视图，不再作为工作区树中的单独会话列。会话行使用原生真实标题，悬停显示完整 ID。
1. 归档视图列出本机会话（经 `sessionPersistence` 只读）与已归档会话；本机标题取自 DSH 原生会话状态，不再显示截断 ID。
2. 选中一个**已结束**（非运行中）的会话，点「导出到会话归档」：连同全部子代理/派生会话与被引用附件，打成校验过的 bundle 存入插件自有只读归档。运行中的会话、导出期间发生变化的会话会被拒绝。
3. 选中归档单元可「推送到对端」（LAN 已配对端点）；归档视图头部可刷新列表，归档单元详情提供分支、推送与接管操作。
4. 两端对同一会话的日志是严格前缀关系时自动 fast-forward 追加；出现同序号不同事件的分叉时整单元进入隔离分支，由你显式选择「采用远端分支 / 保留本地 / 另存为新单元」，不会按时间自动选。
5. 「接管为新的 DSH 会话（fork）」会用归档事件作为种子，在目标目录创建一个**新的** DSH 会话；原归档单元保持只读，不会被 resume。

边界：不做活跃会话实时双写/事件级合并；不写 DSH 原生存储文件，只通过公开服务读取与创建新会话；LAN 会话包附件传输上限 32 MiB；归档只保留已被显式导出的会话。DSH 侧的真实 `sessionData.create` 签名与页面交互需在目标机联调确认。

### 数据安全加固（0.3.0）
- 扫描不完整（子目录不可读、stat 失败、截断）时本轮不产生任何删除与墓碑，界面显示 incomplete。
- 远端列举不完整时禁止删除类操作。
- 写入前阻断大小写/Unicode 归一化碰撞、Windows 保留名、尾点/尾空格，进入收件箱。
- WebDAV 用临时名 + MOVE 原子替换；SFTP 临时名 + rename；失败保留旧文件。
- `hydrate` 文件哈希改为流式，不再整文件读入内存。
- 批量删除（>20 项且 >10%，或远端清单突然为空）暂停并要求在横幅里确认后才继续。
