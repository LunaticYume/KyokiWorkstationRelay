# 04 · 折叠阈值 K=5 + 详情页自定义控制

## 你的角色

你是 KyokiWorkstationRelay 插件的前端/host 全栈维护工程师。前置状态：
提示词 01、02、03 已完成。你的任务：把分组侧栏"超量收纳"阈值默认从 10
改为 5（折叠条件 >5），并在 RelayPanel 详情页加一个数字控制，让用户自定义
K（3–50）。

## 仓库与环境

- 仓库：`KyokiWorkstationRelay`；
  v0.9.11 代码线，工作树含提示词 01–03 的未提交改动。
- 安装方式：link 源安装——改动直接落源仓，重新启用/重启宿主即可验证。
- 运行时：DSH **0.4.0-rc.1**；GUI http://127.0.0.1:4852。
- 测试：`node --expose-gc --test "test/*.test.mjs"`；
  语法检查：`node --check client.js && node --check index.js`。
- Goal/TODO/Done 为 .gitignore 的 local-only 文件：只更新，不强制 add。
- 本机"资料网"门禁：pwsh 命令前可能要求先做一次站点检索；
  web_search 余额不足（402）时改用 bing。

## 背景与现状

- `client.js:16` `SESSION_OVERFLOW_THRESHOLD = 10`：一个工作区直出会话超过
  10 个才折叠收纳。用户要求默认 >5（K=5）。
- 阈值当前是硬编码常量，用户希望在详情页用独立数字控制自定义。

## 证据指针（file:line）

| 位置 | 现状 | 你要做什么 |
|------|------|-----------|
| `client.js:16` | `SESSION_OVERFLOW_THRESHOLD = 10` | 默认值改 5；使用点改从 sidebarView 读 |
| `client.js:3305-3306` | 拆分逻辑用常量 | 改读 sidebarView.overflowThreshold |
| `client.js:3371` | 容器行用常量 | 同上 |
| `client.js:2579-2582`（isBucketOpen）、`:2567-2574`（toggleOverflow） | 收纳桶开合逻辑 | 随取值来源调整（如需） |
| `index.js:486-491` | host sidebarView base | 加 `overflowThreshold`（默认 5，clamp 3–50，非数回退 5） |
| `index.js:496-504` | host sidebarView 校验 | 同步加 overflowThreshold 校验 |
| `client.js:1683-1691` | 客户端 normalize | 加 overflowThreshold 归一化 |
| `client.js:2422` | 客户端合并（本地覆盖 host 自动生效） | 确认 overflowThreshold 走同一管道 |
| RelayPanel 右侧详情卡"无选中概览卡"（4965-4976，h3+chips+按钮行） | 无阈值控制 | 按钮行内加一个数字控制 |
| `test/client-sidebar.test.mjs:816-833`（:820 断言 `=10`） | 旧阈值断言 | 改为默认 5 的断言，并新增 clamp / 取值 / 控件断言 |

## 任务范围

**In scope**：默认 K=5；host sidebarView 管道扩展；详情页数字控制；
locale 新键；测试更新。

**Out of scope**：文案精简与开关（02 已完成）；README（03 已完成）；
版本 / CHANGELOG / tgz / 提交（05）。

## 实现要点与已定决策

1. **取值来源**：自定义 K 走 sidebarView 管道（探针推荐）：
   - host `index.js:486-491` base 加 `overflowThreshold`
     （默认 5，clamp 3–50，非数回退 5）；校验 `:496-504` 同步扩展。
   - 客户端 normalize（`:1683-1691`）+ 合并（`:2422` 本地覆盖 host 自动生效）。
   - renderWorkspace（拆分 `:3305-3306`、容器行 `:3371`）从 sidebarView 读，
     不再用常量。
2. **UI**：RelayPanel 右侧详情卡"无选中概览卡"（4965-4976）的按钮行内
   加一个数字控制（步进 +/- 或数字输入），写
   `updateSidebarView({overflowThreshold})`，失败回滚并提示。
3. **locale**：新增键，如 `detail.overflowThreshold`：
   zh「每工作区直出会话数」/ en「Sessions shown per workspace」，
   另加单位/范围提示（如「3–50」）。
4. **默认行为**：K=5 时，一个工作区直出会话 >5 即折叠收纳。

## 验收标准

**命令**
- `node --check client.js && node --check index.js` 通过。
- `node --expose-gc --test "test/*.test.mjs"` 0 fail，且覆盖：
  - K 默认 5 的拆分断言；
  - host normalize clamp（<3 → 3、>50 → 50、非数 → 5）；
  - renderWorkspace 从 sidebarView 取值；
  - 控制存在的断言。

**GUI 目验**（http://127.0.0.1:4852）
- 默认状态：>5 折叠生效（6 个会话即出现收纳）。
- 详情页数字控制：调大/调小立即反映到侧栏；输入越界被 clamp；
  刷新后保持（本地覆盖）；host 不可达时回滚并提示。

## 约束与汇报

- 失败回滚与提示是硬约束；clamp 规则（3–50，非数回退 5）不可绕过。
- 不提交、不改版本。
- 汇报：取值链路（UI → updateSidebarView → host 校验 → 渲染）、
  测试摘要、GUI 目验结果、遗留问题。
