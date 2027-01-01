import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { cp, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { test } from 'node:test'
import { buildDownloads } from '../docs/.vitepress/downloads.mjs'
import { createGuard } from '../docs/src/cloudflare/download-guard.mjs'
import { planDownload } from '../docs/src/cloudflare/download-http.mjs'

const MiB = 1024 * 1024

test('single byte ranges and conditional requests', () => {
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
  await cp(new URL('../docs/src/cloudflare/', import.meta.url), join(dir, 'cloudflare'), { recursive: true })
  await writeFile(join(dir, 'json/sys.json'), '[]')
  await writeFile(join(dir, 'json/tool.json'), JSON.stringify([
    { id: 1, isVip: false, url: '/测试.exe' }, { id: 2, isVip: true, url: '/limit.exe' }
  ]))
  const data = Buffer.alloc(25 * MiB + 1, 0x31)
  data.fill(0x32, 24 * MiB)
  await writeFile(join(dir, 'tools/limit.exe'), data.subarray(1))
  await writeFile(join(dir, 'tools/测试.exe'), data)
  await writeFile(join(dir, 'tools/skip.lnk'), 'shortcut')
  await buildDownloads(dir, out)
  assert.equal((await readdir(join(out, '_parts'))).length, 3)
  assert.deepEqual((await readdir(out)).sort(), ['_parts', '_routes.json', '_worker.js'])
  assert.deepEqual(JSON.parse(await readFile(join(out, '_routes.json'), 'utf8')), { version: 1, include: ['/*'], exclude: [] })
  const sizes = await Promise.all((await readdir(join(out, '_parts'))).map(async name => (await stat(join(out, '_parts', name))).size))
  assert.deepEqual(sizes.sort((a,b) => a-b), [MiB+1, 24*MiB, 25*MiB])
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
  const origin = 'https://test.invalid'
  const req = (path, init = {}) => worker.fetch(new Request(origin + path, init), env)
  const issue = (id = 1, vip = false) => req('/api/download', {method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify({id,vip})})
  const session = async () => {
    const r = await issue()
    assert.equal(r.status,200)
    return [(await r.json()).url, r.headers.get('set-cookie').split(';')[0]]
  }
  assert.equal((await req('/测试.exe')).status,403)
  assert.equal((await req('/src/测试.exe')).status,404)
  assert.equal((await req('/tools/limit.exe')).status,404)
  assert.equal((await req('/_parts/test.bin')).status,404)
  assert.equal((await req('/json/tool.json')).status,404)
  assert.equal((await req('/cloudflare/_worker.js')).status,404)
  for (const body of [{id:1}, {id:1,vip:'false'}, {id:1.5,vip:false}, null]) {
    const bad = await req('/api/download', {method:'POST',headers:{'Content-Type':'application/json',Origin:origin},body:JSON.stringify(body)})
    assert.equal(bad.status,400)
  }
  assert.equal((await issue(2)).status,403)
  assert.equal((await issue(2,true)).status,200)
  let [path, cookie] = await session()
  const get = (init = {}) => req(path, {...init, headers:{cookie, ...init.headers}})
  assert.equal((await req(path)).status,403)
  assert.equal((await get({ method: 'HEAD' })).headers.get('content-length'), String(data.length))
  assert.equal(reads, 0)
  const suffix = await get({ headers: { Range: 'bytes=-2' } })
  assert.equal(await suffix.text(), '22')
  assert.equal(reads, 1)
  const part = await get({ headers: { Range: 'bytes=25165822-25165825' } })
  assert.equal(part.status, 206)
  assert.equal(part.headers.get('X-Download-Remaining'), '4')
  assert.equal(await part.text(), '1122')
  const hash = createHash('sha256')
  for await (const bytes of (await get()).body) hash.update(bytes)
  assert.equal(hash.digest('hex'), createHash('sha256').update(data).digest('hex'))
  for (const left of ['3', '2', '1', '0']) {
    const resume = await get({ headers: { Range: 'bytes=0-1023' } })
    assert.equal(resume.headers.get('X-Download-Remaining'), left)
    assert.equal(await resume.text(), '1'.repeat(1024))
  }
  const tail = await get({headers:{Range:'bytes='+(data.length-4096)+'-'}})
  assert.equal(tail.status,206)
  assert.equal(await tail.text(),'2'.repeat(4096))
  env.ASSETS.fetch = async () => new Response(null, { status: 404 })
  assert.equal((await get()).status,403)
  ;[path, cookie] = await session()
  assert.equal((await get()).status,502)
})

// Run the actual D1 statements in SQLite. Two isolated guards share only the DB
// and deployment key, as separate edge instances would. Integration on workerd is
// a separate check, not implied by this adapter.
test('shared counters, expiry, session binding, quotas, and unavailable D1', async t => {
  let DatabaseSync
  try { ({ DatabaseSync } = await import('node:sqlite')) } catch { return t.skip('requires node:sqlite') }
  const store = new DatabaseSync(':memory:')
  t.after(() => store.close())
  function prepared(query, params = []) {
    return {
      query, params, bind: (...args) => prepared(query, args),
      async first() { return store.prepare(query).get(...params) ?? null }
    }
  }
  const db = { prepare: prepared, async batch(items) {
    store.exec('BEGIN')
    try {
      for (const {query, params} of items) store.prepare(query).run(...params)
      store.exec('COMMIT')
    } catch (error) {
      store.exec('ROLLBACK')
      throw error
    }
  } }
  const files = [['demo.exe', { id: 1, isVip: false, size: 8, etag: 'v1' }]]
  const a = createGuard(files, 'fixture-key-only')
  const b = createGuard(files, 'fixture-key-only')
  const origin = 'https://unit.invalid', epoch = 1_800_000_000
  const call = (guard, path, init = {}, now = epoch, database = db) =>
    guard(new Request(origin + path, init), { DOWNLOAD_DB: database }, (_,plan) =>
      new Response(plan.length ? '12345678'.slice(plan.start, plan.end + 1) : null, {status:plan.status, headers:plan.headers}), now)
  const ip = '192.0.2.7'
  const issue = (guard, now = epoch, database = db) => call(guard, '/api/download', {
    method:'POST',headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':ip},
    body:JSON.stringify({id:1,vip:false})
  }, now, database)
  const ticket = await issue(a)
  assert.equal(ticket.status,200)
  const cookie = ticket.headers.get('set-cookie').split(';')[0]
  const {url, expiresAt, maxUses} = await ticket.json()
  assert.equal(maxUses,5)
  assert.equal(ticket.headers.get('X-Download-Expires-At'),String(expiresAt))
  assert.equal(ticket.headers.get('X-Download-Limit'),'5')
  assert.equal(ticket.headers.get('X-Download-Remaining'),'5')
  const hdr = {cookie, 'CF-Connecting-IP':ip}
  assert.equal(expiresAt, epoch + 1800)
  assert.equal((await call(b,url,{headers:{...hdr,'CF-Connecting-IP':'192.0.2.9'}})).status,403)
  const expired = await call(b,url,{headers:hdr},expiresAt)
  assert.equal(expired.status,403)
  assert.equal(expired.headers.get('X-Download-Remaining'),'0')
  assert.equal(expired.headers.get('X-Download-Expires-At'),String(expiresAt))
  const get = await call(b,url,{headers:hdr})
  assert.equal(await get.text(),'12345678')
  assert.equal(get.headers.get('X-Download-Remaining'),'4')
  const handoff = await call(a,url,{headers:hdr})
  assert.equal(handoff.status,200)
  assert.equal(handoff.headers.get('X-Download-Remaining'),'3')
  const resumed = await call(a,url,{headers:{...hdr,Range:'bytes=4-'}},expiresAt - 1)
  assert.equal(resumed.status,206)
  assert.equal(resumed.headers.get('X-Download-Expires-At'),String(expiresAt))
  assert.equal(resumed.headers.get('X-Download-Remaining'),'2')
  assert.equal(await resumed.text(),'5678')
  for(let i=1;i<12;i++) assert.equal((await issue(i%2 ? b:a)).status,200)
  assert.equal((await issue(a)).status,429)
  assert.equal((await issue(b,epoch+60)).status,200)
  const usage = await call(b,'/api/usage')
  const expectedUsage = {date:'2027-01-15',requests:19,blocked:3,downloads:1}
  assert.equal(await usage.text(), JSON.stringify(expectedUsage, null, 2) + '\n')
  assert.equal(usage.headers.get('Content-Type'), 'application/json; charset=utf-8')
  assert.match(usage.headers.get('Cache-Control'), /no-store/)
  const head = await call(a,'/api/usage',{method:'HEAD'})
  assert.equal(head.status,200); assert.equal(head.body,null)
  // In a burst, 20 denied requests add 20 to the persisted count with one
  // scheduled write, not 20 separate D1 writes. Front-end requests don't wait.
  const work = [], context = { waitUntil: p => work.push(p) }
  for (let i = 0; i < 20; i++) {
    const r = await a(new Request(origin + '/src/demo'), { DOWNLOAD_DB: db }, () => assert.fail(), epoch, context)
    assert.equal(r.status,404)
  }
  assert.equal(work.length,1)
  assert.equal((await (await call(b,'/api/usage')).json()).blocked,3)
  await Promise.all(work)
  assert.equal((await (await call(b,'/api/usage')).json()).blocked,23)
  const unavailable = {prepare(){ throw Error('backend unavailable') }}
  assert.equal((await issue(a,epoch+120,unavailable)).status,503)
  assert.equal((await call(a,'/api/usage',{},epoch,unavailable)).status,503)
  assert.equal(await call(a,'/',{},epoch,unavailable),null)
  assert.equal(await call(a,'/img/example.svg',{headers:{'Sec-Fetch-Site':'same-origin'}},epoch,unavailable),null)
})
