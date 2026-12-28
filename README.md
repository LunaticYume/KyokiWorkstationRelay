# KyokiSynchronizationRatio

**KyokiSynchronizationRatio**（`kyoki-workstation-relay`）是面向 DeepSeek Harness（DSH）的工作区同步与侧栏增强插件。它把原生侧栏整理成可折叠、可排序、可复制逻辑分组的工作站视图，并在多台设备之间异步同步选定的工作区目录。

![两台设备通过 KyokiSynchronizationRatio连接，侧栏按分组与最近活动着色](docs/preview.svg)

当前版本：**0.9.13** · [更新日志](CHANGELOG.md) · [MIT License](LICENSE)

> **声明：本项目全部由 DeepSeek 4.1 Flash 生成，主要用途为自用。**
> 名称取自《EVA》的同步率（同调率）概念。

## 美化功能

- **原生侧栏分组**：按「逻辑分组 → 工作区 → 会话」显示真实会话；支持新建子组、加父级、上移/下移、折叠/展开、隐藏整组并在管理面板恢复、拖拽归组以及官方风格的视图选项（分组方式、排序、归档过滤）。同一工作区超过 10 个会话时，只直出前 10 条，其余收纳进「还有 N 个更早会话」可展开容器；展开状态按工作区持久化，搜索时自动展开并命中全部会话，平铺视图仍显示完整列表。
- **快捷会话操作**：每个会话行可置顶、重命名、分叉、归档、打开本地工作区文件夹、登记共享；悬停显示完整标题。
- **最近活动色阶**：逻辑分组与工作区容器行使用暖琥珀/古铜色 16 档，会话行保留蓝色→淡冰白 16 档，三类行易于区分；渐变仅着色行首前半段并随缩进变短，容器行悬停/菜单描边为中性灰。运行中显示与行色系一致的左侧高亮条与从左向右的浪涌，刚完成同向扫过，目标进度条仍按会话的蓝色系显示。可在系统减少动态效果设置下静态显示。
- **接管与偏好**：左侧栏入口可在原生与分组侧栏间切换（见「安装与启用」）；隐藏工作区、折叠和视图偏好只影响呈现，不停止同步或删除数据。

## 安装与启用

1. **推荐（npm）：** 在 DSH 的插件管理页面选择 **添加插件**，填写包名 `kyoki-workstation-relay`（或精确版本 `kyoki-workstation-relay@0.9.13`）。
2. **备用（安装包）：** 从 [Releases](https://github.com/LunaticYume/KyokiWorkstationRelay/releases/latest) 下载 `kyoki-workstation-relay-0.9.13.tgz`，在 DSH 的 **插件 → 添加插件** 中选择该文件；本地开发目录使用构建产物 `dist/kyoki-workstation-relay-0.9.13.tgz` 或本地目录入口。
3. 启用插件后，在管理面板打开 **KyokiSynchronizationRatio**。左侧栏右侧的 `KyokiSynchronizationRatio` 入口可切换到分组侧栏；关闭插件或从菜单恢复原生侧栏会停止接管。
4. 从源码安装依赖：`pnpm install --frozen-lockfile`。要求 Node ≥ 22.19.0、DSH `^0.4.0-rc.1`；本机以 DSH `0.4.0-rc.1` 验收。

### 从 GitHub 仓库安装与升级（已知限制）

DSH `0.3.0-rc.5` 与 `0.4.0-rc.1` 的 `dsh-plugin-manager` 在**已有旧版依赖**时，从同一个 GitHub HTTPS 仓库地址再次安装会报「无法从依赖变更中确定安装了哪一个包」：`pnpm` 已把版本换成新版，但 `package.json` 中的依赖文本仍是 `github:LunaticYume/KyokiWorkstationRelay`，DSH 因未检测到文本变化而回滚安装清单。问题位于 DSH 安装器，无法通过本仓库的 `package.json` 字段修复。

- **全新 profile 首次安装**且尚无本插件依赖时，可直接填写 `https://github.com/LunaticYume/KyokiWorkstationRelay`。
- **已有旧版依赖时不要重复填写同一个 HTTPS 地址。** 请先在 DSH 插件管理中移除旧包，再改用 npm 包 `kyoki-workstation-relay` 或本仓库 Release 的 `.tgz`；仅在移除旧包后才可重新使用 HTTPS 地址。
- 若旧依赖保存为 `github:LunaticYume/KyokiWorkstationRelay`，在 Git 仓库入口填写 `github:LunaticYume/KyokiWorkstationRelay` 可命中 DSH 的回退匹配；后续升级仍建议迁移到 npm 包。

### 从旧包名迁移到 npm 包

v0.9.12 及更早版本的包名是 `@local/kyoki-workstation-relay`；v0.9.13 起通过 npm 发布的包名为 `kyoki-workstation-relay`。两个包不能同时启用（会注册同一个插件行）：

1. 在 DSH 插件管理中先移除旧包 `@local/kyoki-workstation-relay`。
2. 按 DSH 提示重载或重启，再安装 npm 包 `kyoki-workstation-relay`（或安装对应 Release `.tgz`）。
3. 插件数据目录 `storages/kyoki-workstation-relay/`、同步配置、会话归档和本地界面偏好保持不变，无需手动迁移数据。

## 快速使用

1. **配对设备**：在「KyokiSynchronizationRatio → 添加端点」选择“出示配对码（我是主机）”。若开启了同账号校验，需要本机已登录 DeepSeek 账号；否则可暂停校验仅用一次性配对码配对。配对是设备级的，不绑定具体工作区。
2. **登记共享**：在工作区行的快捷菜单或工作区详情登记共享，选择同步方向、端点和目录规则。
3. **同步与检查**：点击「立即同步」或等待周期任务；在面板查看同步状态、冲突收件箱、待映射共享和会话同步状态。
4. **会话范围**：在工作区共享详情选择“只同步工作区内文件”“同步工作区内全部会话”或“部分同步”。只有 LAN 配对端支持后台会话同步，双方需确认工作区映射和范围。

## 传输与冲突

| 传输 | 说明 |
|---|---|
| LAN 直连 | 设备间配对，一次性配对码，令牌只保存摘要；支持 HTTPS |
| 本地路径 | 同一台电脑或其他本机挂载目录，包括 WSL 路径 |
| WebDAV | NAS 或 Docker 提供的 WebDAV 端点 |
| SFTP | 自有 SSH 主机，支持密码或私钥 |

冲突默认保留双份，也可按修改时间或逐条选择；同步不会对工作区执行 Git 合并或强制覆盖。详细规则见 [CHANGELOG](CHANGELOG.md) 和插件内提示。

## 数据、隐私与边界

- 同步会让所选目录内容或所选的会话归档到达你明确配对的设备；请只在可信网络和可信设备间启用。
- 插件默认排除 `.git`、`node_modules` 与 `.env` 文件；可在共享规则中调整。本机绝对路径、令牌和账号 ID 不发布到对端映射元数据。
- 插件自有数据保存在 DSH 的插件存储目录（`storages/kyoki-workstation-relay/`）；启用插件后才启动周期同步和可选 LAN 监听。
- 会话的首次自动物化仅适用于 LAN 对等端且需映射/范围确认；它**不是消息级实时双向合并**。更新和分叉需显式决定，后台不会改写已有 DSH 对话。
- 配对界面展示的账号指纹是 `userId + 本次配对码` 的摘要，不是持久设备指纹。
- 页面视觉、真实鼠标/触屏拖拽与真实双机自动会话物化需在目标 DSH 桌面环境目验；自动化测试覆盖模型、Host API、传输与安全边界，不等同于所有界面组合的实机验收。

## 开发与测试

```bash
pnpm install --frozen-lockfile
pnpm test                 # 真实 Node：--expose-gc --test
pnpm run check            # 入口语法检查
pnpm run pack             # 校验 package/index 版本并产出 dist/*.tgz
```

仓库保留 `pnpm-lock.yaml`；构建产物 `dist/` 与 `node_modules/` 不入库。发布用 tgz 的 `files` 白名单包含运行时、locale、README、LICENSE 与 docs 详情/预览文档；npm 发布仅包含运行时与用户资源，不含测试与内部提示词。发布流程见 [发布指南](docs/PUBLISHING.md)。

## License

[MIT](LICENSE) © 2026 LunaticYume
