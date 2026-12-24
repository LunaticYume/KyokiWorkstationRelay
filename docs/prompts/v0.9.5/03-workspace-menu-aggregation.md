# 03 · 工作区三点菜单：原生 + 插件 + 第三方动作聚合

## 你的角色

你是一名熟悉 DeepSeek Harness（DSH）插件体系的前端工程师，在一个全新会话中独立完成本任务。你没有既往会话上下文，本提示词已自包含全部所需信息。

## 仓库与环境

- 插件仓库：`KyokiWorkstationRelay`
- 主文件：`client.js`（约 5639 行，单文件。**具体类名一律以 client.js 实际文本为准**）
- DSH 实现检出（只读参考，monorepo `packages/*` 在 asar 内）：`<DSH 安装目录>/resources/app.asar/dsh/`
- 运行环境：DSH 0.3.0-rc.4；GUI 真实页面 http://127.0.0.1:11385
- 测试：`test/client-sidebar.test.mjs`

## 背景与现状

插件用自己的侧栏遮蔽了原生 WorkspaceBrowser，导致**原生菜单贡献与任何第三方插件贡献在插件侧栏全部丢失**。「恢复原生侧边栏」的入口位置也分散。

## 证据指针（行号指 client.js，以实际文本为准）

- 插件以 `ctx.slots.register('sidebar.workspaces', priority:-10)`（约 5568–5577）遮蔽原生 WorkspaceBrowser
- 原生 `target:'workspace'` 菜单贡献（因此在插件侧栏丢失）：
  - `workspace.rename`（order 100）
  - `open-in-app.workspace`（「在文件管理器中显示」，order 200）
  - `workspace.archiveAllSessions`（「归档所有会话」，order 250）
  - `workspace.delete`（order 300）
- `'sidebar.useNative'`（恢复原生侧边栏）只出现在三处：
  - 顶部工具栏 ⋯ 菜单 renderMoreMenu（约 3851–3861，唯一项；触发约 3997–4002 → openMoreMenu 约 2525–2533）
  - 面板头部按钮（约 5023–5026）
  - 崩溃兜底（约 2175）
- 工作区行三点按钮（约 3172–3182 → openWorkspaceMenu 约 2515–2524 → renderWorkspaceMenu 约 3586–3739）**当前只渲染插件自实现项**
- 行右键未绑定

**已定位结论（请复核）**：工作区行三点走的是插件自实现的 renderWorkspaceMenu，不是工具栏 more；「恢复原生」在工具栏 ⋯ 菜单。

## 公开扩展点（已确认存在且文档化）

- 包：`@deepseek-ai/dsh-client-ui-context-menu`（`packages/client/ui-context-menu`；其 README 明确外部插件可 inject）
- API：`ctx.contextMenus.register({ id, target, order, observe, resolve })`
- target 族可通过 declaration merging 扩展；`dsh-client-ui-workspace` 的 `contract/slots.ts` 约 62–66 已加入 `workspace: { workspaceId, path, displayTitle }`
- `useContextMenu` 经 provideRoot 注入每个 Slot 作用域
- 三点按钮：`renderFactorySlot('contextMenu.button', { target, label, size: 'row', opener })`
- 另有 `contextMenu.content` / `contextMenu.icon` 槽；会话菜单遗留槽 `sidebar.workspaces.session.menu.item` 与 `row.action`
- 文档：`dsh/docs/upgrade-guide/v0.2.1-rc.2/context-menu-services/guide(.zh).md`（在上述 DSH 检出内核对）

## 任务范围

In：
1. 复核「已定位结论」，确认工作区行三点与工具栏 ⋯ 各自的触发链路
2. **推荐方向（已定）**：工作区行改用 `useContextMenu` + `contextMenu.button` 接原生共享菜单；插件自有动作通过 `ctx.contextMenus.register({ target: 'workspace', … })` 注册（对照 renderWorkspaceMenu 现有项：分组 / 同步 / 暂停恢复 / 添加父工作区等），实现**原生 + 插件 + 第三方贡献聚合同一菜单**
3. 注入声明：`package.json` 的 `dsh.client.inject` 需加入 `@deepseek-ai/dsh-client-ui-context-menu`。**确切写法先用 dsh-doc 技能核对**（包级 `dsh.client.inject` 与 / 或 client.js 约 5503 的 inject 数组），不要凭猜测写
4. 「恢复原生侧边栏」保持在工具栏 ⋯ 可达；若自然适合放入工作区菜单也可加，但不得从现有位置移除入口
5. 顺带项（改动小则做，否则记录为后续项）：工作区行右键绑定到同一菜单
6. 验证该包缺失时的行为（优雅降级或明确报错），并在结果中说明

备选方向（仅当注入 / 接线受阻时采用，需说明理由）：维持自绘菜单，用 remote API 自行补「在文件管理器中显示 / 归档所有会话」，并把「恢复原生」聚合进同一菜单。取舍：风险小、无新依赖，但第三方贡献仍缺席、与原生 UX 分叉。

Out：
- PopupMenu 定位修正（属 02；如与其冲突，以最小改动协调，必要时只动本事项相关行）
- 色阶 / 层级样式（属 01 / 04）
- 任何无关重构

## 实现要点与已定决策

- 先读再改：先读 renderWorkspaceMenu（约 3586–3739）、openWorkspaceMenu（约 2515–2524）、slots 注册（约 5568–5577）与 inject 声明（约 5503），再读 DSH 侧的 context-menu 包 README 与升级指南
- 用 dsh-doc 技能核对注入声明与 API 的确切用法
- 最小 diff：不重排菜单信息架构之外的代码
- 保持插件既有动作的行为与快捷键不变

## 验收标准

命令（仓库根目录）：
1. `node --check client.js && node --check index.js` 通过
2. `node --expose-gc --test "test/*.test.mjs"` 全部通过

GUI 目验（http://127.0.0.1:11385）：
1. 客户端插件改动需重载后生效（禁用再启用插件或重启 DSH，随后 Ctrl+Shift+R 硬刷新）；记录实际重载步骤
2. 工作区行三点菜单同时出现：原生项（重命名 / 在文件管理器中显示 / 归档所有会话 / 删除）+ 插件项；顺序合理（order 生效）
3. 各菜单项实际触发对应动作且无报错
4. 「恢复原生侧边栏」仍可从工具栏 ⋯ 触发
5. 若行右键已绑定：右键弹出同一菜单

## 约束与汇报

- 不破坏既有行为；发现与本文不符的事实，以代码 / dsh-doc 文档为准并在结果中说明差异
- 完成后汇报：改动文件与行号、注入声明最终写法及依据、测试输出、GUI 目验结果、采用方向（推荐 / 备选）与理由、遗留问题
