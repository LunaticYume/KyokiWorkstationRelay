# 04 · 16 档色阶 CSS 缺陷修复、可访问性对比度与光环目验

## 你的角色

你是一名前端工程师，在一个全新会话中独立完成本任务。你没有既往会话上下文，本提示词已自包含全部所需信息。**本事项是阻断性缺陷，优先于其他三个事项执行。**

## 仓库与环境

- 仓库：`KyokiWorkstationRelay`（DeepSeek Harness 客户端插件）
- 主文件：`client.js`（约 5639 行，单文件；CSS 为内联模板字符串，类名前缀 `.kwr-`。**具体类名一律以 client.js 实际文本为准**）
- 测试：`test/client-sidebar.test.mjs`（18 个纯函数经 `module.__test` 导出测试 + 2 个宿主集成测试；recencyTier / rankRecencyTiers 目前只测 10 档，无 16 档断言，无 CSS / 渲染测试）
- 运行环境：DSH 0.3.0-rc.4；GUI 真实页面 http://127.0.0.1:11385

## 背景

CHANGELOG 0.9.4 的设计意图：「16 档绝对年龄色阶、仅以渐变着色行首前半段并随缩进变短、收紧缩进增强三级区分、扩大运行 / 完成光环」。目前已确认该 CSS 因选择器笔误**整段失效**，需修复并真实页面目验。

## 关键缺陷（已用原始字节确认；行号指 client.js，以实际文本为准）

1. 约 1074–1089 的全部 16 条色阶规则，选择器写成了 `.kwr-{…-row[data-recency="N"]` 形态（**多一个 `{`**），外层规则不闭合 → 浏览器丢弃约 1074–1109 整段：
   - 16 档色值
   - 新光环 kwr-halo-breathe / kwr-halo-complete（约 1091–1098）
   - 拖拽落点高亮（约 1099–1105）
   - `.kwr-sr-only`（约 1106）——导致约 4032 的 aria-live 拖拽播报 div 当前**可见**（缺陷外显）
   - hover:none（约 1107）
   - reduce-motion（约 1098 / 1108）
2. 光环 keyframes 内 `inset 4px 0 0 var(--kwr-rec-rgb)` 把 RGB 三元组当颜色用——**即使修好选择器也无效**，需 `rgb()` 包裹（如 `rgb(var(--kwr-rec-rgb) / <alpha>)` 或等价写法）
3. JS 侧按 16 档计算：`recencyTier(…, { tiers: 16 })`（约 3060 会话、约 2335 组 / 工作区），但函数默认 `tiers=10`（约 1466 / 1475）；旧 kwr-row-breathe / kwr-row-complete（约 1064–1067）仍生效但只定义 tier 0–9 的 `--kwr-rec-edge` / `--kwr-rec-glow`
4. `--kwr-rec-rgb` / `--kwr-rec-a` 从未存在 → 约 1073 的 ::before 行首渐变（width: var(--kwr-rec-w) = 50−5×depth%）无效，行背景 = transparent，无色阶可见
5. 亮 / 暗两套：约 1068（light）生效、约 1097（light）被吞
6. 死代码：`--kwr-rec-bg` / `--kwr-rec-fg`（约 1050–1059）无引用；`rankRecencyTiers`（约 1475）仅测试用
7. README 第 16 行描述滞后（仍写「整行蓝 → 淡冰白背景」，与 0.9.4 行首渐变不一致）

## 任务范围

In：
1. 修正 16 条色阶规则选择器（去掉多余 `{`）
2. 光环 keyframes 的 `rgb()` 包裹修正
3. 为 tier 10–15 补齐 `--kwr-rec-edge` / `--kwr-rec-glow`（与新旧光环配套）
4. 补 16 档纯函数测试断言：`recencyTier(…, { tiers: 16 })` 的档位边界 / 单调性、`rankRecencyTiers` 的 16 档行为（加到 test/client-sidebar.test.mjs）
5. 亮 / 暗两模式真实页面目验：16 档色阶可见、行首渐变随缩进变短；色阶行上的文本对比度以 WCAG AA 为参照，不达标则调整透明度 / 色值并记录
6. 光环大小目验（0.9.4 已扩大光环）：运行动效可见、大小合适
7. 确认 `.kwr-sr-only` 修复生效后，约 4032 的 aria-live 播报 div 不可见
8. 处理死代码 `--kwr-rec-bg` / `--kwr-rec-fg`（删除或保留，说明理由）；`rankRecencyTiers` 保留
9. 更新 README 第 16 行的滞后描述，使其与 0.9.4 行首渐变一致

Out：
- 三级层级图标体系（属 01）
- 菜单定位 / 聚合（属 02 / 03）
- 色阶算法本身的重设计（本任务只修缺陷与补齐，不改算法语义）

## 实现要点与已定决策

- 先读再改：先通读约 1040–1110 整段 CSS 与相关 JS（约 1466 / 1475 / 2335 / 3060 / 4032）再动手
- 注意：修复选择器后整段 CSS 会**同时生效**（色阶、新光环、拖拽高亮、sr-only 隐藏、hover:none、reduce-motion），需逐项核对是否符合预期，避免一次性引入多个视觉回归
- 新旧光环并存关系（kwr-row-* 与 kwr-halo-*）需梳理：保留哪套、如何避免双重动效，说明取舍
- 最小 diff：不重排无关 CSS

## 验收标准

命令（仓库根目录）：
1. `node --check client.js && node --check index.js` 通过
2. `node --expose-gc --test "test/*.test.mjs"` 全部通过（含新增 16 档断言）

GUI 目验（http://127.0.0.1:11385）：
1. 客户端插件改动需重载后生效：确认重载方式（通常在 DSH 插件管理中禁用再启用本插件，或重启 DSH），随后硬刷新页面（Ctrl+Shift+R）；记录你实际采用的重载步骤
2. DevTools 验证：
   - 选中带 `data-recency="N"` 的行，确认对应 CSS 规则命中、::before 渐变有实际渲染宽度
   - `--kwr-rec-rgb` / `--kwr-rec-a` 已定义且有值
   - `.kwr-sr-only` 的播报 div 不可见
   - Console 无相关报错
3. 亮 / 暗两主题各检查一遍：16 档色阶可辨、行首渐变随缩进变短、文本对比度以 WCAG AA（正文 4.5:1）为参照
4. 光环：运行 / 完成态动效可见、大小合适；减少动态（reduce-motion）系统设置下动效被抑制

## 约束与汇报

- 不破坏既有行为；发现与本文不符的事实，以代码为准并在结果中说明差异
- 完成后汇报：改动文件与行号、测试输出、GUI 目验结果（含亮 / 暗两模式与对比度结论）、死代码处理决定、README 更新内容、遗留问题
