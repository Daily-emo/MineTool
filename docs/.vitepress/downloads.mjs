import { createHash, randomBytes } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { lstat, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { build } from 'esbuild'
import { createGuard, resourceKind } from '../src/cloudflare/download-guard.mjs'
import { liteRoute } from '../src/cloudflare/lite.mjs'

const LIMIT = 25 * 1024 * 1024
const PART_SIZE = 24 * 1024 * 1024
const secret = () => randomBytes(32).toString('hex')

// 仅发布清单中的文件，不扫描或发布 tools 中的临时文件、备份或未登记的原件。
async function catalog(srcDir) {
  const cards = JSON.parse(await readFile(join(srcDir, 'json/tool.json'), 'utf8'))
  const ids = new Set()
  const files = new Map()
  for (const { id, isVip, url, title, version, date, desc, imgName } of cards) {
    const name = decodeURIComponent(url.slice(1))
    if (!Number.isSafeInteger(id) || id < 1 || ids.has(id) || typeof isVip !== 'boolean' ||
        files.has(name) || !/^[^.][^/\\:%\x00-\x1f]*\.exe$/i.test(name) ||
        !url.startsWith('/') || /[?#]/.test(url) || resourceKind(url) !== 'download') {
      throw Error('tool.json 中的工具 ID、权限或下载路径无效或重复：' + url)
    }
    const source = join(srcDir, 'tools', name)
    const stat = await lstat(source)
    if (!stat.isFile() || !stat.size) throw Error('无效的下载文件：' + name)
    ids.add(id)
    files.set(name, { id, isVip, title, version, date, desc, imgName, size: stat.size, etag: stat.size + '-' + stat.mtimeMs })
  }
  return files
}

export const devDownloads = {
  name: 'minetool-downloads',
  async configureServer(server) {
    const root = server.config.root
    const systems = JSON.parse(await readFile(join(root, 'json/sys.json'), 'utf8'))
    const guard = createGuard(await catalog(root), secret(), systems)
    server.middlewares.use(async (req, res, next) => {
      try {
        const url = new URL(req.url, 'http://' + req.headers.host)
        const kind = resourceKind(url.pathname)
        // Vite 的虚拟模块、热更新及源文件由开发服务器自己处理。
        if (kind === 'download' && !/\.exe$/i.test(decodeURIComponent(url.pathname))) return next()
        if (kind === 'page' && !url.pathname.startsWith('/api/') && !liteRoute(url.pathname, req.headers['user-agent'])) return next()
        const headers = new Headers(req.headers)
        headers.set('CF-Connecting-IP', req.socket.remoteAddress || 'local')
        const init = { method: req.method, headers }
        if (req.method === 'POST') Object.assign(init, { body: Readable.toWeb(req), duplex: 'half' })
        const response = await guard(new Request(url, init), {}, (file, plan) => {
          const { status, headers, start, end, length } = plan
          const body = length ? Readable.toWeb(createReadStream(join(root, 'tools', file.name), { start, end })) : null
          if (!plan.meter) return new Response(body, { status, headers })
          return new Response(body.pipeThrough(new TransformStream({
            transform: (chunk, controller) => plan.meter.send(chunk, part => controller.enqueue(part)),
            cancel: () => plan.meter.cancel()
          })), { status, headers })
        })
        if (!response) return next()
        res.writeHead(response.status, Object.fromEntries(response.headers))
        if (!response.body || req.method === 'HEAD') return res.end()
        await pipeline(Readable.fromWeb(response.body), res)
      } catch (e) {
        if (res.headersSent) res.destroy()
        else next(e)
      }
    })
  }
}

async function publishTool(source, outDir, file) {
  const { size } = file
  const partSize = size <= LIMIT ? size : PART_SIZE
  const hash = createHash('sha256')
  const parts = []
  for (let start = 0; start < size; start += partSize) {
    const end = Math.min(size, start + partSize) - 1
    // 单文件与分片共用私有目录，避免静态服务回退时原始文件名仍然有效。
    const part = randomBytes(20).toString('hex')
    const input = createReadStream(source, { start, end })
    input.on('data', data => hash.update(data))
    await pipeline(input, createWriteStream(join(outDir, '_parts', part + '.bin'), { flags: 'wx' }))
    if (input.bytesRead !== end - start + 1) throw Error('切片长度异常：' + source)
    parts.push(part)
  }
  const current = await lstat(source)
  if (current.size + '-' + current.mtimeMs !== file.etag) throw Error('构建时文件已变更：' + source)
  return { ...file, etag: hash.digest('hex'), parts, partSize }
}

export async function buildDownloads(srcDir, outDir) {
  // Never publish a previous build's residual originals, old chunks, or raw
  // source trees. Abort rather than deleting files from a caller-owned directory.
  for (const entry of await readdir(outDir, { recursive: true, withFileTypes: true })) {
    if (entry.isSymbolicLink() || /\.(?:exe|bin|map)$/i.test(entry.name) ||
        (entry.isDirectory() && /^(?:src|tools|cloudflare|_parts|_worker\.js|\.git|\.vitepress)$/i.test(entry.name))) {
      throw Error('Unexpected protected artifact in build output: ' + entry.name)
    }
  }
  const files = await catalog(srcDir)
  await mkdir(join(outDir, '_parts'), { recursive: true })
  for (const [name, file] of files) {
    if (existsSync(join(outDir, name))) throw Error('下载原件不应出现在发布根目录：' + name)
    files.set(name, await publishTool(join(srcDir, 'tools', name), outDir, file))
  }
  // Force the advanced Worker to handle both public download names and private
  // parts, even when a deployment tool would otherwise optimize static routes.
  await writeFile(join(outDir, '_routes.json'), JSON.stringify({ version: 1, include: ['/*'], exclude: [] }) + '\n')
  await build({
    entryPoints: [join(srcDir, 'cloudflare/_worker.js')],
    outfile: join(outDir, '_worker.js'),
    bundle: true,
    format: 'esm',
    // 仅注入服务器 Worker，每次部署自动轮换，不进入仓库或页面资源。
    define: { __DOWNLOADS__: JSON.stringify([...files]), __TICKET_KEY__: JSON.stringify(secret()) }
  })
}
