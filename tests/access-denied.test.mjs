import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createGuard } from '../docs/src/download-guard.mjs'
import { blockedResponse } from '../docs/src/access-denied.mjs'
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
    assert.match(body,new RegExp('HTTP '+status))
    assert.doesNotMatch(body, /<a\b|href="\/"|http-equiv="refresh"/)
    assert.ok(body.includes('MineTool'))
    assert.ok(body.includes('/img/bg/background.avif'))
    assert.ok(body.includes('/img/icon/favicon.png'))
    assert.ok(body.includes('border-radius:18px'))
    assert.ok(body.includes('\u6743\u9650\u4e0d\u8db3'))
    assert.ok(body.includes('\u5411\u7ba1\u7406\u5458\u7533\u8bf7\u6743\u9650'))
    assert.doesNotMatch(body,/class="action"/)
    assert.doesNotMatch(body,/abc123injection|<script|https?:\/\//)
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
