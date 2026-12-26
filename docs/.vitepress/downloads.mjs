import { createHash } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync } from 'node:fs'
import { copyFile, lstat, mkdir, readdir, readFile, rename } from 'node:fs/promises'
import { join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { build } from 'esbuild'
import { downloadName, planDownload } from '../src/download-http.mjs'

const LIMIT = 25 * 1024 * 1024
const PART_SIZE = 24 * 1024 * 1024
const ignored = name => name.startsWith('.') ||
  /\.(?:lnk|url|crdownload|part|tmp)$/i.test(name) ||
  /^(?:desktop\.ini|thumbs\.db)$/i.test(name)

// 开发时只映射 tools 中真实存在的文件，普通页面和 /api/ 继续交给 VitePress。
export const devDownloads = {
  name: 'minetool-downloads',
  configureServer(server) {
    const dir = join(server.config.root, 'tools')
    server.middlewares.use(async (req, res, next) => {
      let url
      try { url = new URL(req.url, 'http://localhost') } catch { return next() }
      const name = downloadName(url.pathname)
      if (!name || ignored(name)) return next()
      const file = join(dir, name)
      let stat
      try {
        stat = await lstat(file)
      } catch (error) {
        return next(error.code === 'ENOENT' ? undefined : error)
      }
      if (!stat.isFile()) return next()
      const etag = '"' + stat.size + '-' + stat.mtimeMs + '"'
      const plan = planDownload(req.method, new Headers(req.headers), name, stat.size, etag)
      res.writeHead(plan.status, plan.headers)
      if (!plan.length) return res.end()
      const { start, end } = plan
      await pipeline(createReadStream(file, { start, end }), res).catch(error => res.destroy(error))
    })
  }
}

// 每次只读取一个分片，文件内容变化后分片地址也随之改变。
async function publishTool(source, outDir, name) {
  const { size, mtimeMs } = await lstat(source)
  const hash = createHash('sha256')
  const parts = []
  if (size <= LIMIT) {
    await copyFile(source, join(outDir, name))
    for await (const data of createReadStream(join(outDir, name))) hash.update(data)
  } else {
    const dir = join(outDir, '_parts')
    await mkdir(dir, { recursive: true })
    for (let start = 0; start < size; start += PART_SIZE) {
      const end = Math.min(size, start + PART_SIZE) - 1
      const partHash = createHash('sha256')
      const input = createReadStream(source, { start, end })
      input.on('data', data => { hash.update(data); partHash.update(data) })
      const temp = join(dir, 'writing.tmp')
      await pipeline(input, createWriteStream(temp))
      if (input.bytesRead !== end - start + 1) throw new Error(name + ' 在切片时发生变化')
      const id = partHash.digest('hex')
      await rename(temp, join(dir, id + '.bin'))
      parts.push(id)
    }
    console.log('[tools] ' + name + ' → ' + parts.length + ' 个分片')
  }
  const current = await lstat(source)
  if (current.size !== size || current.mtimeMs !== mtimeMs) {
    throw new Error(name + ' 在构建过程中已被修改，请重新构建')
  }
  return { size, etag: hash.digest('hex'), parts, partSize: PART_SIZE }
}

export async function buildDownloads(srcDir, outDir) {
  const tools = join(srcDir, 'tools')
  const downloads = new Map()
  for (const entry of await readdir(tools, { withFileTypes: true })) {
    const { name } = entry
    if (ignored(name)) continue
    if (!entry.isFile() || !name.includes('.') || existsSync(join(outDir, name)) ||
        /^(?:_worker\.js|_routes\.json|(?:index|sys|404)\.html)$/i.test(name)) {
      throw new Error('下载文件名无效或与站点路径冲突：' + name)
    }
    downloads.set(name, await publishTool(join(tools, name), outDir, name))
  }
  const cards = JSON.parse(await readFile(join(srcDir, 'json/tool.json'), 'utf8'))
  for (const { url } of cards) {
    if (!url.startsWith('/') || !downloads.has(decodeURIComponent(url.slice(1)))) {
      throw new Error('tool.json 中的下载地址没有对应的 tools 文件：' + url)
    }
  }
  await build({
    entryPoints: [join(srcDir, '_worker.js')],
    outfile: join(outDir, '_worker.js'),
    bundle: true,
    format: 'esm',
    define: { __DOWNLOADS__: JSON.stringify([...downloads]) }
  })
}
