# MineTool 目录与维护

VitePress 项目位于 `docs/`，源码位于 `docs/src/`。在仓库根目录执行以下命令。推送到 `main` 后，Cloudflare Pages 会自动构建并部署。

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 启动 VitePress 开发服务器，默认地址为 `http://localhost:5173/` |
| `npm test` | 检查首页卡片、下载、拦截及访问统计 |
| `npm run build` | 生成 `docs/.vitepress/dist/` |
| `npm run preview` | 用 Wrangler Pages 在 4173 端口运行上次构建的 Worker 和静态资源 |

## 源码目录

`src/` 根目录的三个 Markdown 文件负责页面路由。每个页面的模板、样式和交互逻辑放在对应的 Vue 组件中。

| 路由 | 入口 | 页面代码 |
| --- | --- | --- |
| `/` | `src/index.md` | `src/pages/home/` 中的首页、卡片数据加载器和下载交互 |
| `/sys` | `src/sys.md` | `src/pages/sys/` 中的系统镜像页面 |
| `/usage` | `src/usage.md` | `src/pages/usage/` 中的统计页面、图标和数据处理 |

| 相对 `docs/` 的路径 | 用途 |
| --- | --- |
| `src/components/` | 跨页面共用的组件，如 `SiteNavigation.vue` |
| `src/cloudflare/` | Worker 入口、缓存规则、下载校验、统计、Range 处理和拦截页面 |
| `src/json/` | 工具清单与系统镜像数据。仅 `sys.json` 作为独立 JSON 文件发布 |
| `src/img/` | 封面、头像、背景、图标及二维码，对应 `/img/…` |
| `src/tools/` | 工具原件，构建时按清单处理 |
| `.vitepress/config.mjs` | 页面配置、静态资源复制及构建入口 |
| `.vitepress/downloads.mjs` | 开发服务器下载处理、清单校验、切片和 Worker 打包 |

## 维护工具卡片

1. 将 EXE 放入 `docs/src/tools/`，将封面放入 `docs/src/img/res/`。
2. 在 `docs/src/json/tool.json` 按展示顺序维护卡片。每张卡片使用唯一的正整数 `id`，`isVip` 使用布尔值。填写实际封面文件名和下载路径，例如 `/Remote.exe`。文件名区分大小写，路径中的空格写作 `%20`。
3. 新增工具或变更编号、权限、路径后，重启开发服务器以重新读取下载清单。运行 `npm test` 和 `npm run build`，用 `npm run preview` 从首页点击卡片验证下载。

`pages/home/cards.data.mjs` 只将展示字段传给页面。点击卡片后，浏览器向 `/api/download` 申请临时下载链接。直接访问根目录下无票据的 EXE 地址会收到 403，旧的 `/tools/` 和 `/src/` 路径返回 404。VIP 沿用本地标记，不能证明用户身份。

## TaskbarMonitor 更新直链

固定地址为 [https://minetool.pages.dev/api/update/TaskbarMonitor.exe](https://minetool.pages.dev/api/update/TaskbarMonitor.exe)。此地址公开提供当前部署的 TaskbarMonitor，免票据、Cookie 和 VIP 校验。它不接受查询参数或其他文件名。

- 用 `HEAD` 获取 `X-Update-Version`、`Content-Length` 和 `ETag`。版本来自 `tool.json`，生产环境的 ETag 是带双引号的文件 SHA-256。
- 用 `GET` 直接下载 EXE，支持单段 Range、If-Range 和 If-None-Match。更新器应核对预期版本和可信发布清单中的摘要，再替换本地程序。
- 每个 IP 每个自然分钟最多 12 次有效请求，累计传输上限为 4 倍文件大小，超限返回 429 和 `Retry-After`。此额度独立于首页下载。统计页按从文件开头成功发起的传输计次。

后续更新时同步替换 `src/tools/TaskbarMonitor.exe` 和卡片版本、日期即可。客户端需要自行配置此下载源。

## 发布目录

构建只处理 `tool.json` 中登记的工具。不超过 25 MiB 的文件写成单片，更大的文件按 24 MiB 切片。所有分片都使用随机文件名存入 `_parts/`，Worker 根据下载清单读取分片并支持单段 Range 请求。

`src/cloudflare/_headers` 复制到发布目录根部，`src/cloudflare/_worker.js` 打包为根部的 `_worker.js`，同时生成 `_routes.json`。无需手动复制源码目录或 EXE。

访问统计由 Worker 从 `DOWNLOAD_DB` 绑定的 D1 数据库读取。未绑定时，`/api/usage` 和 `/api/usage/detail` 会返回 503，页面会提示统计暂不可用。
