# 发布指南

适用于 v0.9.13 起的 npm 公共包 `kyoki-workstation-relay`。

## 前置条件

- 已注册 npmjs.com 账号并开启 2FA。
- 首次发布需要在本机登录 npm：

  ```bash
  npm login --registry=https://registry.npmjs.org/
  ```

  按提示在浏览器或终端完成登录与 OTP。不要把 token、`.npmrc` 或 `.env` 写入仓库；`.npmrc`、`.env.*` 等已在 `.gitignore` 中隔离。自动化环境可临时设置仅用于本次发布的 granular access token 环境变量 `NODE_AUTH_TOKEN`。
- 包名为无 scope 公共包 `kyoki-workstation-relay`；发布前应先确认仍未被占用。

## 发布前检查

1. 核对 `package.json`：`name` 为 `kyoki-workstation-relay`、版本与 `index.js`/README 一致、无 `private: true`，`publishConfig` 指向 `https://registry.npmjs.org/` 且 `access` 为 `public`。
2. 运行 `pnpm run check` 与 `pnpm test`，全部通过。
3. 运行 `node scripts/pack.mjs` 生成 GitHub Release 用 `.tgz`，并核对版本与内容清单。
4. 运行 `npm pack --dry-run --json` 或 `npm publish --dry-run --access public`，确认实际打包文件仅包含运行时、locale、icon、README、LICENSE、`docs/DETAIL.md`、`docs/DETAIL.zh.md` 与 `docs/preview.svg`；不得包含 `test/`、`docs/prompts/`、`dist/`、`node_modules/`、`.env`、密钥或本地进度记录。
5. 运行 `npm whoami --registry=https://registry.npmjs.org/` 确认已认证；首次发布前用 `npm view kyoki-workstation-relay version` 确认包名返回未找到（避免撞名）。若包名已被占用，停止并评估替代名称，不擅自改用未授权 scope。

## 首次发布（需要手动认证）

首次发布需要在已登录的终端手动执行：

```bash
npm publish --access public
```

说明：

- 首次发布不能使用 Trusted Publishing 的免密 OIDC；需先有 npm 包并配置受信任发布者，因此第一步必须由账号持有者登录或提供临时 token。
- `prepublishOnly` 会在上传前自动执行语法检查与测试；任何一步失败都不会上传。
- 若 npm 提示需要 OTP，按提示输入当前验证码。

发布后校验：

```bash
npm view kyoki-workstation-relay@0.9.13 version dist.tarball dist.integrity repository
npm pack kyoki-workstation-relay@0.9.13 --pack-destination <临时目录>
```

另外应在隔离的 pnpm profile 中验证 `pnpm add kyoki-workstation-relay` 解析到 0.9.13，并确认从旧 `github:` 依赖迁移后 DSH 判定为单一新包；如使用 DSH 桌面端，先移除旧 `@local/kyoki-workstation-relay` 再安装。

## 后续发布与 Trusted Publishing

1. 每次发布先更新版本号、README、CHANGELOG 与测试断言，重新执行上面的预检。
2. 可选自动化：首次发布后，登录 npmjs.com 打开包 `kyoki-workstation-relay` 的 **Settings → Trusted Publisher**，选择 **GitHub Actions**，填写仓库 `LunaticYume/KyokiWorkstationRelay`、workflow 文件名（例如 `publish-npm.yml`）与可选 environment。
3. 配置完成后，在 GitHub Actions workflow 中设置 `permissions: id-token: write` 与 `contents: read`，使用 Node 24（npm ≥ 11.5.1，以 npm 官方 Trusted Publishing 要求为准），运行 `npm publish --access public`，无需长期 token。该 workflow 尚未加入仓库，应在 npmjs.com 配置完成后再启用，避免在发布时触发未配置的自动发布。
4. 未配置 Trusted Publishing 时，每次发布仍需本地 `npm login` 或临时 granular token 手动执行。

## 安全与回滚边界

- 不要从脏工作树发布；不要在命令行历史、README、`.npmrc` 或提交中留下 token。
- 已发布的版本号不可覆盖；若发布后发现错误，修复后递增 patch 版本重新发布，必要时对问题版本执行 `npm deprecate`。
- 发布前对文档、变更和 tarball 做敏感信息扫描，确认无本机绝对路径或密钥。
