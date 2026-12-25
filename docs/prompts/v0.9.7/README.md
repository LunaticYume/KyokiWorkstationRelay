# KyokiWorkstationRelay v0.9.7 执行提示词包

## 背景

KyokiWorkstationRelay 是 DSH（DeepSeek Harness）的客户端插件，客户端为单文件 `client.js`（5647 行，类名前缀 `.kwr-` + 占位词）。本轮（v0.9.7）对已定的四条 TODO 分支做实施、验证与收尾：TODO-006（pack.mjs 健壮性）、TODO-005（grip 命中区与文案）、TODO-007（blank 重命名修复）、TODO-002（真实桌面验收），最后由 TODO-003 统一提交收尾。TODO-004（第三方贡献）维持阻塞，不在本包内。

本目录收录 5 份自包含执行提示词，每份供一个全新的执行会话独立使用。

## 分支决策表（已定，执行时不得推翻）

| TODO | 决定 | 对应提示词 |
|---|---|---|
| TODO-002 真实桌面验收记录 | 做。验证专用会话（cua 目验 + 记录入 Done.md），不改代码。 | `04-gui-acceptance.md` |
| TODO-003 提交/推送 | 本地拆分提交，**不推送**（沿用用户一贯确认模式）。 | `05-commit-and-close.md` |
| TODO-005 grip 可达性/触控 | 方案 b：保持 18px 视觉宽度，用 `::before` 伪元素把触控命中区扩到 ≥24px（18+3+3，`inset:0 -3px`）；**新增**动作语 locale key（`drag.gripWorkspace` / `drag.gripGroup`）给 grip 按钮用，旧 `drag.pickup*` key 保留给拖拽状态栏不改；完整键盘拖拽模式延后，执行时写入 TODO。 | `02-grip-hit-area.md` |
| TODO-006 pack.mjs 健壮性 | 做。修 DEP0190（Windows cmd 回退路径 execFileSync shell:true 传参）、产物 basename 校验、入口守卫 realpath 归一、readVersions 正则健壮性；补测试；tgz 内容不变。 | `01-pack-hardening.md` |
| TODO-007 宿主契约三项 | 只修已证实的 #1（blank 遮蔽重命名：sessionTitleOf 顺序对齐原生 displayTitleOf，title/displayTitle 优先，blank 兜底最后）；#2 归档所有会话假设正确，仅做可选增强（识别 WorkspaceArchiveError / workspace/sessions-active 做定向提示）；#3 归档根会话标题机制经证实可靠，不改代码只记录结论。 | `03-blank-rename-fix.md` |
| TODO-004 第三方贡献 | 维持阻塞，不出提示词。 | — |
| 版本号 | 本轮修复折入新版本 **0.9.7**（0.9.6 tgz 已产出不可原地改）：05 收尾统一 bump package.json / index.js VERSION / README → 0.9.7，CHANGELOG 新增 `## 0.9.7` 节，重建 tgz。 | `05-commit-and-close.md` |

## 执行顺序与理由

严格按 **01 → 02 → 03 → 04 → 05** 顺序执行，不得并行或跳序：

1. **01 pack 健壮性** — 只动 `scripts/pack.mjs` 与 `test/pack.test.mjs`，独立于 client.js，先做以隔离风险。
2. **02 grip 命中区** — 改 client.js（CSS / locale / grip 按钮 / 测试）。
3. **03 blank 修复** — 也改 client.js（sessionTitleOf 与归档可选增强），与 02 **必须串行**，避免并发改同一文件互相覆盖。
4. **04 GUI 验收** — 在 01–03 全部落地后做真实桌面目验，逐项结论记入 Done.md；验证专用，不改代码。
5. **05 提交收尾** — 最后统一 bump 0.9.7、更新 CHANGELOG、重建 tgz、拆分本地提交（不推送）、关闭 TODO。

## 总验收清单

- [ ] `node --check client.js && node --check index.js` 通过
- [ ] `node --expose-gc --test "test/*.test.mjs"` 全绿（基线 307 tests / 305 pass / 0 fail / 2 skipped；本轮新增用例后总数增加，仍 0 fail）
- [ ] `node scripts/pack.mjs` 不再报 DEP0190，产物 basename 经校验
- [ ] grip 视觉宽度仍 18px、命中区 ≥24px；新 locale key 生效；旧 `drag.pickup*` 与拖拽状态栏文案不变
- [ ] blank=true 会话被重命名后显示新名；无 title 时仍显示 blankLabel
- [ ] 04 验收清单 ①–⑧ 逐项结论写入 Done.md
- [ ] package.json / index.js VERSION / README 版本与安装包名统一为 0.9.7；CHANGELOG 新增 `## 0.9.7`
- [ ] 0.9.7 tgz 产出；git 本地拆分提交完成且**未推送**；commit hash 记入 TODO-003/Done

## 使用说明

- 每份提示词在**全新会话**中独立执行：把对应 `.md` 全文作为该会话初始指令。
- 提示词中的行号是撰写时的定位锚点，**一律以实际文本为准**；client.js 是单文件大文件，先 grep 锚点定位再动手。
- 执行者如遇与"已定决策"冲突的现实（锚点漂移、宿主行为不符），停止该分支并汇报，不要擅自更改决策。
- 环境注意：本机有"资料网"门禁——pwsh 命令前可能要求先做一次站点检索（如 site:github.com）；`web_search` 因 API 余额不足会失败，需改用其他引擎（如 bing）。一般不影响本包任务。
