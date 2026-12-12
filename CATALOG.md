# 千机官方目录约定 v1

千机读取 [主分支的 index.json](https://raw.githubusercontent.com/Llllviaaaa/Qianji-Plugins/main/index.json)。安装包和截图地址均以该文件所在目录为基准。仓库中的 [实际索引](index.json)、[插件清单](extensions/markdown-table/package.json) 和 [生成包](plugins/markdown-table.json) 是可运行的完整示例。

## 客户端静态包的文件结构

| 相对路径 | 内容 | 谁维护 |
| --- | --- | --- |
| `extensions/<id>/package.json` | 应用清单、作者和市场说明 | 作者 |
| `extensions/<id>/client.tsx` 或 `client.ts` | 客户端入口 | 作者 |
| `extensions/<id>/*.ts`、`*.tsx`、`*.css` | 同一目录中的辅助源码和样式 | 作者 |
| `screenshots/<id>.png` | 真实截图，每项一张 | 作者 |
| `plugins/<id>.json` | 包含该插件的全部清单与源码 | 生成工具 |
| `index.json` | 目录中全部可选插件与主题 | 生成工具 |

ID 以小写英文字母开头，仅含小写字母、数字、短横线，最长 80 个字符。禁用 Windows 设备名、路径分隔符、重名文件和符号链接。源目录为单层，最多 200 个文件。除 `package.json` 外，仅收录 `.ts`、`.tsx` 和 `.css`。避免使用 `index.ts`，它会被宿主自动识别为 Host 入口。

## 静态包清单到索引的映射

顶层对象包含 `schemaVersion: 1`、`name: "千机官方插件"` 和按 ID 排序的 `items` 数组。官方渠道要求每一项具备以下字段。索引最多 1,000 项，总大小不超过 3 MiB。

| 索引字段 | 值来自清单或生成规则 | 要求 |
| --- | --- | --- |
| `id` | `qianji.id` | 与目录名和包名 `name` 相同 |
| `name` | `qianji.name` | 界面显示名称，最多 256 个字符 |
| `author` | `author` | 可公开的署名，最多 256 个字符 |
| `version` | `version` | 三段非负整数，形如 `1.2.3`，各段最多 9 位 |
| `description` | `description` | 与 `qianji.description` 相同，最多 4096 个字符 |
| `category` | `market.category` | 分类名称 |
| `keywords` | `keywords` | 1 至 32 个搜索词，每项最多 1024 个字符 |
| `capabilities` | `market.capabilities` | 1 至 32 项具体功能，每项最多 1024 个字符 |
| `targets` | `qianji.targets` | `["agent"]`、`["bot"]` 或两者 |
| `minHostVersion` | `market.minHostVersion` | 最低兼容千机版本，三段数字 |
| `kind` | `market.kind` | 工作台等插件用 `market`，主题用 `theme` |
| `usage` | `market.usage` | 使用步骤，最多 8192 个字符 |
| `publishedAt` | `market.publishedAt` | 公历日期 `YYYY-MM-DD` |
| `changelog` | `market.changelog` | 当前版本的变化，最多 8192 个字符 |
| `sourceUrl` | 仓库 `main` 分支下的源码目录 | 指向 `extensions/<id>` |
| `screenshots` | `["./screenshots/<id>.png"]` | PNG，至少 320 × 200，最多 3 MiB |
| `source` | 从生成包计算 | 见下文 |

不提供估算的下载次数。安装包内保留 `market.kind`，使客户端离线时仍可识别插件类型。入口由 `qianji.client` 显式指定为 `./client.ts` 或 `./client.tsx`。千机没有 `permissions` 权限字段，清单不接受此字段、Host 入口、安装脚本或运行时依赖。

## 静态包生成与完整性

1. 将各源文件按文件名升序读取成 UTF-8 字符串，移除开头的 BOM，把 CRLF 统一为 LF。
2. 组装 `{ "files": { "package.json": "清单原文", "client.ts": "客户端原文" } }`。每个值都是文件的文本内容，包括清单。
3. 使用 `JSON.stringify(payload, null, 2) + "\n"` 编码为 UTF-8，写入 `plugins/<id>.json`。整个包最大 8 MiB。
4. 对这份文件的完整字节计算 SHA-256，转换为 64 位小写十六进制。生成 `source.type = "bundle"`、`source.url = "./plugins/<id>.json"` 和 `source.sha256`。
5. 客户端按索引中的摘要验证下载包，然后检查包内清单的 ID、版本、运行模式和入口，编译客户端。若缓存返回新旧不同步的内容，请刷新目录后重试。

源文件与市场说明共同决定安装包的摘要。更改包时递增版本、更新说明并保持发布日期不早于上一版。每次 PR 都提交生成结果，合并后通过公开 HTTPS 路径提供，无需上传额外发布附件。

## Host 插件的固定提交

含 Host 入口的插件走独立的 GitHub 来源。千机 0.4.2 起使用 Git 检出指定提交并安装指定子目录，再按清单执行预检。静态包和主题仍只允许客户端代码。Host 与界面均为受信任代码，没有独立沙箱，须审阅完整目录、来源、网络行为、数据访问和确认流程。

1. 维护者把每个插件的运行源码、说明、署名和许可放入 `host-extensions/<id>/`。入口固定为 `./index.ts`，可选 `./client.tsx`。使用 `market.kind = "market"`。不得引入依赖、安装脚本、凭据、二进制、软链接、测试数据或开发机配置。市场文本和截图要求与静态包相同。
2. 先提交源码。在后续提交中，将 `host-releases.json` 中对应 ID 的值设为该源码提交的完整 40 位哈希。未改动的插件保留原值。更新插件时同时递增版本并更新发布日期和变更说明。
3. 准备 `screenshots/<id>.png`，运行 `npm run build`、`npm run check`、`npm test`。校验器使用 Git 对照固定提交中的全部文件和模式，生成 `source.type = "github"`，仓库固定为 `Llllviaaaa/Qianji-Plugins`，路径固定为 `host-extensions/<id>`。详情页链接指向同一提交，不生成静态包。
4. 在独立千机环境从市场安装，确认来源、版本、启停、界面加载、拒绝行为与重启恢复。合并时须保留源码提交历史，使用合并提交，不能压缩或变基改写固定提交。若已改写，重新固定源码提交并重新验证。
