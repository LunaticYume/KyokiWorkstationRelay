# 01 · pack.mjs 健壮性加固（TODO-006）

## 你的角色

你是 KyokiWorkstationRelay 仓库的执行工程师，负责本轮 v0.9.7 的 `scripts/pack.mjs` 健壮性加固及其测试。只动本文件与对应测试文件，**不碰 client.js**。

## 仓库与环境

- 仓库根：`KyokiWorkstationRelay`
- 运行时：Node（随 DSH 0.3.0-rc.5 环境），打包经 pnpm
- 常用命令：
  - 语法检查：`node --check scripts/pack.mjs`
  - 全量测试：`node --expose-gc --test "test/*.test.mjs"`（当前基线 307 tests / 305 pass / 0 fail / 2 skipped）
  - 打包：`node scripts/pack.mjs`（产物在 `dist/`）
- 环境注意：本机有"资料网"门禁，pwsh 命令前可能要求先做一次站点检索；`web_search` 因余额不足会失败，可改用 bing。本任务基本不需要联网。

## 背景与现状

`scripts/pack.mjs`（共 62 行）是发布打包脚本：读取并校验 package.json 与 index.js 的版本号、解析 pnpm 可执行文件、执行 `pnpm pack` 并打印产物路径。当前能产出 tgz，但存在四处已定要修的健壮性问题（见下）。`test/pack.test.mjs`（37 行）现有 4 个临时夹具用例 + 1 个真实仓库一致性用例（约 39–45 行）。

## 证据指针（行号为撰写时锚点，以实际文本为准）

- `readVersions`（scripts/pack.mjs:16–21）：正则 `/const VERSION = '([^']+)'/` 只认单引号 + 单空格。
- `checkVersions`（23–30）：只比对 package.json ↔ index.js。
- `resolvePnpm`（32–46）：`DSH_PNPM` 只认 `.mjs`（41 行）；win32 回退 `pnpm.cmd` + `shell:true`（45 行）。
- `main`（48–58）：52 行 `execFileSync(pnpm.file, [...args,'pack','--pack-destination','dist'], {stdio:['ignore','pipe','inherit'], shell:true})` → Node 报 **DEP0190**（shell:true 与参数数组并用）；53–54 行取 stdout 末行按 `root/dist/` 拼接，**不校验产物名**。
- 入口守卫（60–62）：`path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)` 字符串比较，未做 realpath 归一。
- 实测：`node scripts/pack.mjs` 能产出 tgz，但 stderr 报 `DEP0190`（Windows pnpm.cmd 回退路径）。

## 任务范围

**In scope**
1. 消除 DEP0190：重构 Windows `.cmd` 回退路径的调用方式，`shell:true` 不再与参数数组并用。
2. 产物 basename 校验：解析 `pnpm pack` 输出得到产物路径后，校验 basename 形态（以 `.tgz` 结尾、与 package.json name/version 推导的期望名一致）并 `existsSync` 检查；不符即非零退出并报错。
3. 入口守卫 realpath 归一：比较两侧前先过 `fs.realpathSync`（建议 `.native`），避免符号链接/大小写导致误判。
4. `readVersions` 正则健壮性：容忍双引号与任意空白，例如 `/const\s+VERSION\s*=\s*['"]([^'"]+)['"]/`。
5. 为以上各项补测试（见验收标准）。

**Out of scope**
- 不改 client.js / index.js / package.json 的版本号（版本统一由 05 做）。
- 不改 `checkVersions` 的比对对象范围（仍 package.json ↔ index.js）。
- **tgz 内容不变**：不得增删被打包文件；除"不再报 DEP0190、产物名校验"外，pack 的可见行为保持一致。
- 不做任何 git 提交/推送。

## 实现要点与已定决策

- DEP0190 根因：`shell:true` 与参数数组并用已被废弃。修法二选一（任选其一并写清注释）：
  a) shell 场景改传**单条命令字符串**（自行做 Windows 引号转义）；或
  b) 显式调用 `process.env.ComSpec || 'cmd.exe'` + `/d /s /c`，去掉 `shell:true`。
  保持 `.mjs` 直连路径（shell:false）不变；`DSH_PNPM` 只认 `.mjs` 的现状不变。
- basename 期望值：按 pnpm pack 命名规则从 package.json 推导（name 中 `@` 去掉、`/` 转 `-`，拼 `-<version>.tgz`），与 stdout 末行 basename 严格比对。
- 测试就近加在 `test/pack.test.mjs`（沿用现有临时夹具风格）：readVersions 双引号/多余空白用例；入口守卫 realpath 用例（可行时）；basename 校验失败用例（伪造 stdout 末行指向错误名）。真实仓库一致性用例保持不动。
- 最小 diff，不重排无关代码。

## 验收标准

1. `node --check scripts/pack.mjs` 通过。
2. `node --expose-gc --test "test/*.test.mjs"` 全绿：总数较基线 307 增加、0 fail（skipped 维持 2）。
3. `node scripts/pack.mjs` 成功产出 tgz，且 **stderr 不再出现 DEP0190**。
4. tgz 内容不变：改动前后各跑一次 pack（先把改动前产物复制到临时目录），`tar -tzf` 文件清单完全一致（版本号未变，文件名相同）。
5. 人为制造一次错误产物名（或由对应测试用例）验证校验会失败并非零退出。
6. GUI 目验：本任务不涉及。

## 约束与汇报

- 只改 `scripts/pack.mjs` 与 `test/pack.test.mjs`；发现锚点与上文不符时先 grep 定位再动手，仍对不上就停止并汇报。
- 完成后汇报：修改点清单、测试总数变化（例：307 → 31x）、DEP0190 消除的实测证据（stderr 摘录）、tar 清单一致性结论、未解决的疑问。
