import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { buildDownloads } from '../docs/.vitepress/downloads.mjs'
import { downloadName, planDownload } from '../docs/src/download-http.mjs'

const MiB = 1024 * 1024

test('根路径、旧链接和单段 Range', () => {
  for (const prefix of ['/', '/tools/', '/src/']) {
    assert.equal(downloadName(prefix + 'a%20b.exe'), 'a b.exe')
  }
  for (const path of ['/api/health', '/img/a.png', '/a%2fb.exe', '/..%5cx.exe']) {
    assert.equal(downloadName(path), undefined)
  }
  const plan = (Range, extra = {}) => planDownload('GET', new Headers({ Range, ...extra }), 'a.exe', 100, '"v1"')
  assert.equal(plan('bytes=0-0').length, 1)
  assert.equal(plan('bytes=-15').start, 85)
  assert.equal(plan('bytes=97-').length, 3)
  assert.equal(plan('bytes=97-110').end, 99)
  assert.equal(plan('bytes=100-').status, 416)
  assert.equal(plan('bytes=10-1').status, 416)
  assert.equal(plan('bytes=30-', { 'If-Range': '"v0"' }).status, 200)
})

test('25 MiB 边界、跨片下载、忽略 Range 的存储服务与缺片处理', async t => {
  const base = resolve(tmpdir())
  const dir = await mkdtemp(join(base, 'minetool-test-'))
  t.after(async () => {
    assert.equal(dirname(dir), base)
    await rm(dir, { recursive: true, force: true })
  })
  const out = join(dir, 'dist')
  for (const name of ['tools', 'json', 'dist']) await mkdir(join(dir, name))
  for (const name of ['_worker.js', 'download-http.mjs']) await copyFile(join('docs/src', name), join(dir, name))
  await writeFile(join(dir, 'json/tool.json'), '[{"url":"/测试.exe"}]')
  const data = Buffer.alloc(25 * MiB + 1, 0x31)
  data.fill(0x32, 24 * MiB)
  await writeFile(join(dir, 'tools/limit.exe'), data.subarray(1))
  await writeFile(join(dir, 'tools/测试.exe'), data)
  await writeFile(join(dir, 'tools/skip.lnk'), 'shortcut')
  await buildDownloads(dir, out)
  assert.equal((await stat(join(out, 'limit.exe'))).size, 25 * MiB)
  assert.equal((await readdir(join(out, '_parts'))).length, 2)
  assert.deepEqual((await readdir(out)).sort(), ['_parts', '_worker.js', 'limit.exe'])

  // Node 不提供 workerd 的 FixedLengthStream。这里用 Web Streams 验证内容和读取范围。
  const source = await readFile(join(out, '_worker.js'), 'utf8')
  const shim = 'class FixedLengthStream extends TransformStream { constructor(){super()} }\n'
  const { default: worker } = await import('data:text/javascript;base64,' + Buffer.from(shim + source).toString('base64'))
  let reads = 0
  const env = { ASSETS: { async fetch(req) {
    reads++
    const body = await readFile(join(out, new URL(req.url).pathname))
    return new Response(body, { headers: { 'Content-Length': String(body.length) } })
  } } }
  const get = (init = {}) => worker.fetch(new Request('https://test.invalid/测试.exe', init), env)
  assert.equal((await get({ method: 'HEAD' })).headers.get('content-length'), String(data.length))
  assert.equal(reads, 0)
  const suffix = await get({ headers: { Range: 'bytes=-2' } })
  assert.equal(await suffix.text(), '22')
  assert.equal(reads, 1)
  const part = await get({ headers: { Range: 'bytes=25165822-25165825' } })
  assert.equal(part.status, 206)
  assert.equal(await part.text(), '1122')
  const hash = createHash('sha256')
  for await (const bytes of (await get()).body) hash.update(bytes)
  assert.equal(hash.digest('hex'), createHash('sha256').update(data).digest('hex'))
  env.ASSETS.fetch = async () => new Response(null, { status: 404 })
  assert.equal((await get()).status, 502)
})
