import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createGuard } from '../docs/src/cloudflare/download-guard.mjs'
import { blockedResponse } from '../docs/src/cloudflare/access-denied.mjs'
const origin = 'https://example.invalid'
const guard = createGuard([['fixture.exe',{id:1,size:1,etag:'fixture',isVip:false}]], 'fixture-key')
const request = (path, init = {}) => new Request(origin + path, init)
const navigate = { 'Sec-Fetch-Mode':'navigate', 'Sec-Fetch-Dest':'document', Accept:'text/html' }
const call = (path, init) => guard(request(path,init), {}, () => { throw Error('blocked resource was opened') })
test('browser navigation gets branded document with original denial status and no resource leakage', async () => {
  for (const [path,status] of [['/fixture.exe?untrusted=abc123injection',403],['/img/x.webp',403],['/tools/fixture.exe',404]]) {
    const r=await call(path,{headers:navigate})
    assert.equal(r.status,status)
    assert.match(r.headers.get('Content-Type'),/^text\/html; charset=utf-8$/)
    assert.equal(r.headers.get('Cache-Control'),'private, no-store')
    assert.match(r.headers.get('Content-Security-Policy'),/default-src 'none'/)
    assert.match(r.headers.get('Content-Security-Policy'),/img-src 'self'/)
    const body=await r.text()
    assert.match(body,/<html lang="zh-CN">/)
    const title = status === 403 ? '无法直接访问' : '找不到这个页面'
    assert.ok(body.includes('<title>'+status+' · '+title+' · MineTool</title>'))
    assert.ok(body.includes('<h1 id="title">'+title+'</h1>'))
    assert.match(body,new RegExp('<svg [^>]*role="img" aria-label="HTTP '+status+'"'))
    assert.match(body,/<nav\b[^>]*aria-label="网站导航"/)
    assert.match(body,/<a class="nav-left" href="\/"/)
    assert.match(body,/<a class="home" href="\/"/)
    assert.match(body,/返回工具箱<\/a>/)
    assert.equal(r.headers.get('Referrer-Policy'),'no-referrer')
    // Reuse the site's cached background and icon. SVG references stay local.
    const assets = [...body.matchAll(/(?:src|href)="([^"#]+)"/g)].map(m=>m[1])
    assert.deepEqual([...new Set(assets)].sort(), ['/', '/img/icon/favicon.png'])
    assert.deepEqual(body.match(/url\((?!#)[^)]*\)/g), ['url("/img/bg/background.avif")'])
    assert.doesNotMatch(body,/abc123injection|<script|https?:\/\/|http-equiv="refresh"|@import/i)
  }
})
test('HEAD, subresources, API, range and non-HTML clients keep old empty or JSON responses', async () => {
  for(const init of [{method:'HEAD',headers:navigate},{headers:{'Sec-Fetch-Mode':'cors',Accept:'text/html'}},{headers:{'Sec-Fetch-Dest':'image','Sec-Fetch-Mode':'no-cors',Accept:'image/webp'}},{headers:{Accept:'text/html;q=0'}},{headers:{...navigate,Range:'bytes=0-0'}},{}]){
    const r=await call('/fixture.exe',init)
    assert.equal(r.status,403); assert.equal(await r.text(),''); assert.equal(r.headers.get('Content-Type'),null)
  }
  const r=await call('/api/download',{method:'POST',headers:{Origin:'https://other.invalid','Content-Type':'application/json',...navigate},body:'{}'})
  assert.equal(r.status,403); assert.match(r.headers.get('Content-Type'),/^application\/json/); assert.equal((await r.json()).error,'ORIGIN_DENIED')
  const range=blockedResponse(request('/fixture.exe',{headers:navigate}),416,{'Content-Range':'bytes */1'})
  assert.equal(range.status,416); assert.equal(range.headers.get('Content-Range'),'bytes */1'); assert.equal(await range.text(),'')
})
test('older browser Accept fallback works, same-site assets stay unaffected',async()=>{
  const r=await call('/fixture.exe',{headers:{Accept:'text/html,application/xhtml+xml;q=0.9'}})
  assert.equal(r.status,403); assert.match(r.headers.get('Content-Type'),/^text\/html/)
  assert.equal(await call('/img/x.webp',{headers:{'Sec-Fetch-Mode':'no-cors','Sec-Fetch-Site':'same-origin','Sec-Fetch-Dest':'image'}}),null)
})
