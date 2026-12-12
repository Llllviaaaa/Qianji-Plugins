# 向千机插件市场投稿

官方目录通过 GitHub Pull Request 收录插件和主题。作者提交源码、截图和版本说明，维护者审查并合并到 `main` 后，客户端即可从同一份静态目录读取。投稿无需提供账号密码、令牌或签名密钥。

## 1. 选择起点

Fork [Qianji-Plugins](https://github.com/Llllviaaaa/Qianji-Plugins)，从最新 `main` 新建分支。请在 `extensions/<id>/` 开发，每个插件一个目录。首版官方渠道接收由客户端加载的 TypeScript、TSX 和 CSS。

| 想做的功能 | 参考源码 |
| --- | --- |
| 工具菜单入口和工作台面板 | [表格转换器](extensions/markdown-table) |
| 按工作区保存内容 | [便笺板](extensions/quick-notes) |
| 浅色或暗色主题 | [青瓷](extensions/theme-porcelain)、[夜港](extensions/theme-night-harbor) |

参考[千机插件开发指南](https://github.com/Llllviaaaa/Qianji/blob/master/skills/qianji-plugin-development/SKILL.md)了解公开 SDK、插槽、样式和调试方法。普通投稿通过静态包渠道分发客户端代码，暂不收录 Host 入口、安装脚本、外部依赖和压缩后的不透明代码。维护者发布含 Host 的插件时，请遵循[固定提交发布流程](CATALOG.md#host-插件的固定提交)，单独审查后台执行和数据访问。

## 2. 写好清单与界面

- 将目录名、`package.json` 的 `name` 和 `qianji.id` 设为相同的短英文 ID。用 `qianji.name` 填写界面名称。保持 ID 稳定，避免覆盖已有插件。
- 填写真实作者、功能描述、关键词、适用模式、最低主机版本、版本号、发布日期和本次更新说明。`market.usage` 要从用户点击的入口开始，写清第一步和结果。完整字段见[目录约定](CATALOG.md)。
- 工具使用 `market.kind = "market"`。通过公开 SDK 注册菜单与插槽，声明使用的服务，用 `ctx.styles.inject()` 隔离工具面板样式。
- 主题使用 `market.kind = "theme"`。通过 `ctx.styles.injectGlobal()` 提供可卸载的主题令牌。尽量使用低优先级继承值，保留用户插件的局部样式。避免修改设置、直接改写 DOM、添加 `!important` 或自行切换其他主题。
- 说明本地保存、联网请求、剪贴板和数据删除方式。插件在主界面内运行，未经用户操作不得上传内容。不要添加虚构的 `permissions` 字段。
- 更新已有包时，递增 `version`，更新 `market.changelog` 和 `market.publishedAt`。发布日期可与上次相同。即使只改动包内说明，也要随新包递增版本。只换截图时不用改包。

## 3. 本地试用和截图

1. 在独立测试环境验证清单、TypeScript 类型和客户端编译。可用千机的 `plugin_manager` 执行 `verify`，再在测试工作区安装试用。请勿将未经审查的他人插件装入日常工作区。
2. 走通入口、主要操作、空状态、错误恢复和停用流程。主题还要检查亮暗背景下的正文、输入框、按钮、提示和停用后的还原行为。
3. 用演示数据截取一张真实界面图，存为 `screenshots/<id>.png`。最小尺寸 320 × 200，每张最多 3 MiB。隐藏项目路径、头像、账号、对话记录及其他个人信息。
4. 为格式转换和存储等逻辑补测试。审查依赖人工试用和源代码检查，仓库测试不替代客户端试用。

## 4. 生成安装包并提交 PR

请用 Git 完整克隆仓库并使用 Node.js 22.18 或更新版本。无需安装 npm 依赖。在仓库根目录执行以下命令。

```sh
npm run build
npm run check
npm test
```

`build` 根据源码生成 `plugins/<id>.json` 并更新 `index.json`。`check` 从源码重新计算内容，再与发布文件逐字节比较。不要手动编辑这两类生成文件。新增、修改或删除插件时，请一起提交源码、截图、安装包、索引和相关测试。删除时需手动移除对应包及截图，工具不会自动删除文件。

打开[新建 Pull Request](https://github.com/Llllviaaaa/Qianji-Plugins/compare) 页面，选择自己的分支，目标分支为 `main`。填写模板并附上试用步骤。请确认你有权按本仓库的 [Apache-2.0](LICENSE) 许可提交代码和配图。首次投稿也可先通过 [Issue](https://github.com/Llllviaaaa/Qianji-Plugins/issues/new/choose) 讨论功能。

## 5. 维护者审查和发布

- 检查来源及变更范围，重点审查代码执行、网络与存储访问、依赖、许可和截图隐私。确认功能与说明相符，主题不会改写用户配置。下架、换作者或更名需要在 PR 中说明理由。
- [只读 CI](.github/workflows/catalog.yml) 校验完整目录、运行测试，并在 PR 中与目标分支的索引对照版本及更新说明。可在本地运行 `node scripts/catalog.mjs check --base <目标提交的完整40位SHA>` 复查。
- 建议为 `main` 开启分支保护，要求审核通过且 `catalog-check` 成功。维护者审查后合并，客户端直接读取 `main` 上的静态文件。工作流无需写入仓库、发布 Release 或配置额外密钥。
- 在千机刷新官方来源，核对新版本、详情、截图和安装结果。若缓存短时不同步，等待缓存刷新并重试，保留 SHA-256 检查。
- 需要回退时，以新的更高版本重新发布已验证源码，明确写出回退原因。紧急下架时通过 PR 移除目录条目与对应文件，并通知已安装用户停用。下架不会远程删除用户安装的插件或数据。
