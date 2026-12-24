# MineTool 资源与下载

VitePress 的项目根目录是 `docs/`，页面源目录是 `docs/src/`。推送到 `main` 后，Cloudflare Pages 自动构建并部署。以下命令在仓库根目录运行。

| 命令 | 用途 |
| --- | --- |
| `npm run dev` | 开发时从磁盘直接读取工具原件，默认地址为 `http://localhost:5173/` |
| `npm test` | 检查文件名、切片边界、断点续传和缺片处理 |
| `npm run build` | 在 `docs/.vitepress/dist/` 生成页面、下载资源和 Worker |
| `npm run preview` | 使用 Wrangler Pages 在 4173 端口运行上次构建的 Worker 和资源，首次使用可能需要安装 Wrangler |
| `npm run push` | 手动发布备用命令，日常 Git 推送无需执行 |

## 目录与网址

| 相对 `docs/` 的路径 | 用途 | 访问地址 |
| --- | --- | --- |
| `src/index.md`、`src/sys.md` | 首页与系统镜像 | `/`、`/sys` |
| `src/components/` | Vue 组件 | 随页面打包 |
| `src/json/` | 卡片和镜像数据 | `/json/*.json` |
| `src/img/` | 封面、头像、背景、图标和二维码 | `/img/…` |
| `src/tools/` | 下载原件 | `/文件名` |
| `src/_headers`、`src/_worker.js` | Pages 缓存规则和 Worker 源码 | 构建到发布目录根部 |

## 新增下载

1. 把原文件直接放进 `docs/src/tools/`，例如 `Remote.exe`。无需手工切片，也无需登记即可分享 `/Remote.exe`。文件名区分大小写，网址中的空格写作 `%20`。构建会跳过快捷方式、隐藏文件和常见的临时下载文件。
2. 如需在首页展示，在 `docs/src/json/tool.json` 添加一条记录，使用唯一的 `id`。`url` 填 `/Remote.exe`，`imgName` 填 `src/img/res/` 下的实际文件名。首页默认使用 `type: Tool`、`author: Farewell` 和 `avatarName: Farewell.jpg`，有差异时再单独填写。
3. 运行 `npm run build` 和 `npm run preview`，用 `http://localhost:4173/Remote.exe` 检查发布效果。历史链接 `/tools/Remote.exe` 和 `/src/Remote.exe` 仍可使用。

**放进 tools 的有效文件都会公开发布。** 首页的 VIP 按钮只控制点击行为，知道直链的人可直接下载。

## 切片规则

`docs/.vitepress/downloads.mjs` 在构建阶段处理工具文件。按 [Cloudflare Pages 的单文件限制](https://developers.cloudflare.com/pages/platform/limits/#file-size)，不超过 25 MiB 的文件原样输出到发布目录根部。更大的文件按 24 MiB 切片，分片存入 `_parts/`，完整原件只留在源码目录。分片按内容散列命名，下载清单随 Worker 打包。

Worker 按请求范围顺序读取分片，支持 GET、HEAD、单段 Range 和 If-Range。浏览器只需访问根路径，收到一个按原文件名保存的附件。只运行普通静态服务器无法拼接大文件。下载仍受 [Workers 的子请求与资源配额](https://developers.cloudflare.com/workers/platform/limits/#subrequests)约束，每个涉及的分片需要一次资源读取。
