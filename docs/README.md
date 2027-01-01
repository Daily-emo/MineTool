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

## IE 与无脚本简版

Cloudflare Worker 在 `src/cloudflare/lite.mjs` 中生成纯 HTML。IE 和 Edge 的 IE 模式访问原网址时由服务端识别，禁用 JavaScript 或不支持模块的浏览器由页面入口跳转。标准版可从「关于」进入简版。

| 地址 | 功能 |
| --- | --- |
| `/lite` | 工具图标、版本、体积、公开下载和 VIP 快捷下载 |
| `/lite/sys` | 系统镜像和外部下载链接 |
| `/lite/usage` | 按北京时间统计的今日汇总，可手动刷新 |

简版不加载 Vue 或外部样式，沿用原站导航栏、站标和 VIP 皇冠。工具图标复用现有封面，旧浏览器可以回退到通用图标。没有图片和脚本时仍能阅读清单、下载公开工具。客户端仍需能与站点建立 HTTPS 连接，下载时需启用 Cookie。系统镜像的第三方下载页面有各自的兼容性要求。

启用脚本时，按住 Shift 点击 VIP 工具行或下载按钮可单次下载，不写入本地 VIP 标记。已在标准版获得本地 VIP 标记的同源浏览器也可直接点击。Shift 和本地标记均为界面控制，不能作为服务端身份证明。

简版使用原生表单向 `POST /api/download/lite` 提交单个签名字段，公开工具用 `grant`，VIP 工具用 `vipGrant`。凭据绑定用途、本站、当前会话、出口 IP 和工具编号，10 分钟内只可使用一次。两类凭据不可互换，不接受裸编号、外部链接或 `vip=true`。服务端验证同源 Origin，旧浏览器缺少该头时使用同源 Referer。通过后以 303 跳转到原有临时下载链接。

两个入口共用每个 IP 每分钟 12 次的签发上限。调整工具权限时请检查 `tool.json` 中的 `isVip`，并重新构建。简版的工具及系统数据随构建更新，开发时更改清单后重启开发服务器。

## 维护工具卡片

1. 将 EXE 放入 `docs/src/tools/`，将封面放入 `docs/src/img/res/`。
2. 在 `docs/src/json/tool.json` 按展示顺序维护卡片。每张卡片使用唯一的正整数 `id`，`isVip` 使用布尔值。填写实际封面文件名和下载路径，例如 `/Remote.exe`。文件名区分大小写，路径中的空格写作 `%20`。
3. 新增工具或变更编号、权限、路径后，重启开发服务器以重新读取下载清单。运行 `npm test` 和 `npm run build`，用 `npm run preview` 从首页点击卡片验证下载。

`pages/home/cards.data.mjs` 只将展示字段传给页面。点击卡片后，浏览器向 `/api/download` 申请临时下载链接。直接访问无票据的 EXE 地址会收到 403，旧的 `/tools/` 和 `/src/` 路径返回 404。VIP 沿用本地标记，不能证明用户身份。

### 下载链接有效期

每条链接从签发起有效 30 分钟，最多下载 5 轮。到期或用完额度后，重新点击卡片可申请新链接。链接仍绑定当前会话 Cookie、出口 IP、文件和部署签名密钥。

- 32 个互不重叠的 Range 请求拼成一个文件，合计使用 1 轮。完整 GET 或从第 0 字节重新开始计作新一轮，非零分段先到也能正常下载。第 5 轮的剩余分段可继续获取，第 6 次从头下载会被拒绝。
- 每条链接最多发起 320 个数据请求，累计字节额度为文件大小的 5 倍。剩余轮数按从头请求次数和已预留的文件份数中较大者计算。重复传输相同字节也会占用流量额度。对于只指定起点的请求，按传输进度分批预留，连接中断时退还未写出的预留字节。
- HEAD、304、无效范围和首片打开失败不扣次数。续传不会延长到期时间。并行下载应拆成单独的 Range 请求，每个请求指定一个连续区间。
- 签发响应的 JSON 包含 `url`、`expiresAt` 和 `maxUses`。签发和文件响应头中的 `X-Download-Expires-At` 为 Unix 秒，`X-Download-Limit` 为上限，`X-Download-Remaining` 为本次请求后剩余的次数。
- 额度由服务端校验。访问统计仍按票据去重，同一链接多次传输只记一次下载。

## 发布目录

构建只处理 `tool.json` 中登记的工具。不超过 25 MiB 的文件写成单片，更大的文件按 24 MiB 切片。所有分片都使用随机文件名存入 `_parts/`，Worker 根据下载清单读取分片并支持单段 Range 请求。

`src/cloudflare/_headers` 复制到发布目录根部，`src/cloudflare/_worker.js` 打包为根部的 `_worker.js`，同时生成 `_routes.json`。无需手动复制源码目录或 EXE。

访问统计由 Worker 从 `DOWNLOAD_DB` 绑定的 D1 数据库读取。未绑定时，`/api/usage` 和 `/api/usage/detail` 会返回 503，页面会提示统计暂不可用。
