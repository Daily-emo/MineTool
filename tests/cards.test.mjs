import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { cardDownloads } from '../docs/src/pages/home/card-download.mjs'
import loader, { publicCards } from '../docs/src/pages/home/cards.data.mjs'

const origin = 'https://example.test'
const good = () => Response.json({ ok: true, url: '/sample.exe?ticket=synthetic-test' })
function deferred() {
  let resolve
  const promise = new Promise(r => { resolve = r })
  return { promise, resolve }
}
function ui(issue, timeoutMs) {
  const launches = [], tips = [], pending = []
  const scope = cardDownloads({ issue, timeoutMs, origin: () => origin,
    activate: x => launches.push(x), notify: x => tips.push(x), busy: x => pending.push(x) })
  return { ...scope, launches, tips, pending }
}

test('SSR and hydration use the same public metadata; future private fields are excluded', async () => {
  const catalog = JSON.parse(await readFile(new URL('../docs/src/json/tool.json', import.meta.url), 'utf8'))
  const cards = loader.load()
  assert.deepEqual(cards, publicCards(catalog))
  assert.deepEqual(cards.map(x => x.id), catalog.map(x => x.id))
  assert.deepEqual(cards.map(x => x.isVip), catalog.map(x => x.isVip))
  assert.deepEqual(publicCards([{ id: 9, title: 'sample', url: '/origin.exe', storageKey: 'never send' }]), [{ id: 9, title: 'sample' }])
  for (const item of catalog) assert.equal(JSON.stringify(cards).includes(item.url), false)
})

test('one request even for overlapping actions; only ID and a boolean sent', async () => {
  const wait = deferred(), calls = []
  const c = ui((...args) => { calls.push(args); return wait.promise })
  const a = c.request(1, false), b = c.request(2, true)
  assert.deepEqual(c.pending, [1])
  assert.equal(calls.length, 1)
  const [url, init] = calls[0]
  assert.equal(url, '/api/download')
  assert.equal(init.method, 'POST')
  assert.equal(init.credentials, 'same-origin')
  assert.equal(init.redirect, 'error')
  assert.deepEqual(JSON.parse(init.body), { id: 1, vip: false })
  wait.resolve(good())
  await Promise.all([a, b])
  assert.deepEqual(c.launches, [origin + '/sample.exe?ticket=synthetic-test'])
  assert.deepEqual(c.pending, [1, null])
})

test('page left during request or body parsing: no stale launch, error, or clearing newer request', async () => {
  const body1 = deferred(), req2 = deferred()
  let calls = 0
  const c = ui(() => ++calls === 1 ? { ok: true, status: 200, json: () => body1.promise } : req2.promise)
  const first = c.request(1, false)
  await Promise.resolve()
  c.cancel()
  const second = c.request(2, true)
  body1.resolve({ok:true, url:'/old.exe?ticket=old'})
  await first
  assert.deepEqual(c.pending, [1, null, 2])
  assert.deepEqual(c.launches, [])
  assert.deepEqual(c.tips, [])
  req2.resolve(good())
  await second
  assert.equal(c.launches.length, 1)
})

test('cancel even if an aborted fetch later fails; a subsequent visit can request again', async () => {
  const wait = deferred()
  const c = ui(() => wait.promise)
  const inFlight = c.request(1, true)
  c.cancel()
  wait.resolve(new Response(null, {status: 429}))
  await inFlight
  assert.deepEqual(c.tips, [])
  assert.deepEqual(c.launches, [])
})

for (const [name, result, text] of [
  ['limit', new Response(null, {status:429}), '过于频繁'],
  ['permission', new Response(null, {status:403}), '拒绝'],
  ['failure', new Response(null, {status:503}), '无法下载'],
  ['non JSON', new Response('ok'), '无法下载'],
  ['foreign origin', Response.json({ok:true,url:'https://other.test/x.exe?ticket=T'}), '无法下载'],
  ['scheme-relative', Response.json({ok:true,url:'//other.test/x.exe?ticket=T'}), '无法下载'],
  ['same origin raw path', Response.json({ok:true,url:'/raw.exe'}), '无法下载'],
  ['missing ticket', Response.json({ok:true,url:'/raw.exe?ticket='}), '无法下载'],
  ['other app route', Response.json({ok:true,url:'/api/usage?ticket=T'}), '无法下载'],
  ['malformed response', Response.json({url:'/sample.exe?ticket=T'}), '无法下载']
]) test(name + ' never launches a file or strands pending UI', async () => {
  const c = ui(() => result)
  await c.request(3, false)
  assert.deepEqual(c.launches, [])
  assert.match(c.tips[0], new RegExp(text))
  assert.deepEqual(c.pending, [3, null])
})

test('a timeout is visible and retry remains possible (no automatic POST retry)', async () => {
  let n = 0
  const c = ui((url, {signal}) => ++n === 1 ?
    new Promise((resolve, reject) => signal.addEventListener('abort', () => reject(Error()))) : good(), 8)
  await c.request(1, false)
  assert.deepEqual(c.launches, [])
  assert.match(c.tips[0], /超时/)
  await c.request(1, false)
  assert.equal(n, 2)
  assert.equal(c.launches.length, 1)
})
