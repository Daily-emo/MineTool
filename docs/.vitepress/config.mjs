import { cp } from 'node:fs/promises'
import { join } from 'node:path'
import { defineConfig } from 'vitepress'
import { buildDownloads, devDownloads } from './downloads.mjs'

export default defineConfig({
  srcDir: 'src',
  // /img/ 下的原始文件统一发布，避免图标重复内联到每张卡片。
  vue: {
    template: { transformAssetUrls: { includeAbsolute: false } }
  },
  vite: {
    publicDir: false,
    // 工具按请求从磁盘读取，避免 Windows 在复制大文件时因监听被锁的 EXE 退出。
    server: { fs: { deny: ['.env', '.env.*', '*.{crt,pem}', '**/.git/**', '**/src/tools/**'] }, watch: { ignored: ['**/src/tools/**'] } },
    plugins: [devDownloads]
  },
  // 只将指定目录和 Pages 配置原样发布，页面和组件由 VitePress 构建。
  async buildEnd({ srcDir, outDir }) {
    for (const entry of ['img', 'json/sys.json']) {
      await cp(join(srcDir, entry), join(outDir, entry), { recursive: true })
    }
    await cp(join(srcDir, 'cloudflare/_headers'), join(outDir, '_headers'))
    await buildDownloads(srcDir, outDir)
  },
  title: "密码的工具箱",
  description: "常用电脑工具与资源下载",
  lang: "zh-CN",
  base: "/",
  head: [
    ['link', { rel: "icon", href: "/img/icon/favicon.png" }],
    ['style', {}, ':root{--site-background:url("/img/bg/background.avif")}']
  ],
  // VitePress's first-paint theme script reads localStorage before Vue mounts.
  // Preserve its normal saved/system preference, even when storage is blocked.
  transformHead({ head, page }) {
    // 无脚本和不支持模块的浏览器也能进入纯 HTML 页面，避免卡片只有文字却无法操作。
    const lite = { 'index.md': '/lite', 'sys.md': '/lite/sys', 'usage.md': '/lite/usage' }[page]
    if (lite) {
      head.unshift(['noscript', {}, `<meta http-equiv="refresh" content="0;url=${lite}">`],
        ['script', { nomodule: '' }, `if (!('noModule' in document.createElement('script'))) location.replace('${lite}')`])
    }
    const i = head.findIndex(([tag, attrs]) => tag === 'script' && attrs.id === 'check-dark-mode')
    if (i >= 0) {
      const [tag, attrs, check] = head[i]
      head[i] = [tag, attrs, `try { ${check} } catch { if (window.matchMedia('(prefers-color-scheme: dark)').matches) document.documentElement.classList.add('dark') }`]
    }
  },
  themeConfig: {
    darkModeToggle: false,
    search: false,
    font: false
  }
})
