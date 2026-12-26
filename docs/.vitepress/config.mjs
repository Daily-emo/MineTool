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
    server: { watch: { ignored: ['**/src/tools/**'] } },
    plugins: [devDownloads]
  },
  // 只将指定目录和 Pages 配置原样发布，页面和组件由 VitePress 构建。
  async buildEnd({ srcDir, outDir }) {
    for (const entry of ['img', 'json', '_headers']) {
      await cp(join(srcDir, entry), join(outDir, entry), { recursive: true })
    }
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
  themeConfig: {
    darkModeToggle: false,
    search: false,
    font: false
  }
})
