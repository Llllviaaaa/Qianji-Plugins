# 千机插件与主题

这里维护[千机](https://github.com/Llllviaaaa/Qianji)的官方插件目录。你可以在客户端浏览截图、查看源码和更新说明，确认后安装。开发者可通过 [GitHub 投稿指南](CONTRIBUTING.md) 提交插件或主题。

## 在千机里使用

在线安装需要支持「市场来源」的千机客户端。0.4.1 只有离线市场，仍可下载本仓库并从插件管理中按本地目录安装单个扩展。手动安装主题时，请先停用其他主题。

1. 打开插件市场，在「市场来源」中选择「全部来源」或「官方 · 千机官方插件」。
2. 搜索名称，打开详情，核对作者、版本、使用方法和安装来源。主题在主题页中选择。
3. 确认安装后，从「工具」菜单打开工作台插件。主题切换由千机管理，同一时间启用一款市场主题。

官方源已内置，地址为 [index.json](https://raw.githubusercontent.com/Llllviaaaa/Qianji-Plugins/main/index.json)。选择「仅本地」可查看随附插件与本机安装记录。

### Agent 插件

以下八款是面向千机的 DeepSeek Harness 工作流适配版。在线安装需要千机 0.4.2 或更高版本及本机 Git。选择「官方 · 千机官方插件」后刷新，按名称或 ID 搜索。已有同 ID 本地链接时，市场不会覆盖本地版本。

| 插件 | 用途 | 界面 |
| --- | --- | --- |
| [上下文压缩](host-extensions/billion-context) | 把已完成的对话折叠成摘要，保留有效区间的原文还原入口。 | [示例](screenshots/billion-context.png) |
| [执行前安全网](host-extensions/cc-safety-net) | 在工具执行前检查命令与受保护的文件路径，提示拦截原因。 | [示例](screenshots/cc-safety-net.png) |
| [上下文洞察](host-extensions/dsh-context) | 查看对话用量、请求结构和编队活动，区分估算与模型报告的数据。 | [示例](screenshots/dsh-context.png) |
| [免费搜索](host-extensions/dsh-free-search) | 选择公开网页搜索引擎，按相关性合并结果，支持顺序回退和多引擎查询。 | [示例](screenshots/dsh-free-search.png) |
| [记忆系统](host-extensions/dsh-mnemon) | 按项目和空间整理记忆，查看每次回复引用的来源、版本与回执。 | [示例](screenshots/dsh-mnemon.png) |
| [高性能文件与检索](host-extensions/dsh-ops) | 按文件分配预览空间，批量查看工作区文件，标出搜索未覆盖的内容。 | [示例](screenshots/dsh-ops.png) |
| [Prime Memory](host-extensions/dsh-prime-memory) | 保存项目笔记，根据当前问题召回相关内容，减少无关笔记的干扰。 | [示例](screenshots/dsh-prime-memory.png) |
| [远程工作区](host-extensions/dsh-remote) | 通过本机 OpenSSH 只读浏览远程目录，按文件名筛选并分批搜索文本。 | [示例](screenshots/dsh-remote.png) |

这些插件在千机后台运行，安装时会检出本仓库的固定 Git 提交。记忆和文件内容可能随请求发送给模型。免费搜索需要联网，部分引擎可能收费。远程工作区需要本机 OpenSSH、公钥认证和已核验的主机密钥。截图使用隔离环境及演示数据。上下文压缩的工作流参考 [ranxianglei/billion-context](https://github.com/ranxianglei/billion-context)。

### 工作台工具

| [文本工坊](extensions/text-workshop) | [便笺板](extensions/quick-notes) | [表格转换器](extensions/markdown-table) |
| --- | --- | --- |
| ![按行整理文本，再复制预览结果](screenshots/text-workshop.png) | ![当前工作区的便笺列表和编辑区](screenshots/quick-notes.png) | ![从 CSV 预览出游计划并复制 Markdown](screenshots/markdown-table.png) |
| 去重、排序、清理空行，或格式化 JSON。 | 工作区独立保存，支持搜索、复制和删除。 | 从 Excel 或 CSV 粘贴多列数据，检查预览后复制 Markdown。 |

三个工具均在本机处理内容。便笺存放在千机的本机应用存储中，卸载后仍会保留。若需清除，请在卸载前删除相应便笺。

### 主题

| [青瓷](extensions/theme-porcelain) | [夜港](extensions/theme-night-harbor) |
| --- | --- |
| ![青瓷的温白画布和松绿对话气泡](screenshots/theme-porcelain.png) | ![夜港的深海蓝画布和薄荷青对话气泡](screenshots/theme-night-harbor.png) |
| 浅青灰、温白与深松绿，适合白天阅读。 | 海军蓝、雾蓝与薄荷青，适合夜间工作。 |

## 提交与维护

- [投稿指南](CONTRIBUTING.md) 说明源码、截图和版本的提交步骤。
- [目录约定](CATALOG.md) 说明客户端读取的字段、相对路径与完整性校验。
- [提报问题](https://github.com/Llllviaaaa/Qianji-Plugins/issues/new/choose) 时请隐藏个人信息和项目路径。

请使用 Git 完整克隆仓库以核对固定提交。构建需要 Node.js 22.18 及以上版本，无第三方构建依赖。在仓库根目录执行以下命令即可检查已有内容。

```sh
npm run check
npm test
```

## 信任与许可

启用客户端插件后，代码运行在千机主界面中，可以接触应用数据。插件没有独立沙箱。请只启用你信任的代码。SHA-256 用于确认下载文件和目录里的摘要是否一致，目录来源仍需自行判断。

本仓库采用 [Apache-2.0](LICENSE) 许可，插件目录单独附带的许可和署名以各自的 LICENSE 和 NOTICE 为准。文本工坊和便笺板源自[千机随附插件](https://github.com/Llllviaaaa/Qianji)，这里保留其客户端实现并补充市场字段与截图。
