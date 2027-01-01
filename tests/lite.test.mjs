import assert from 'node:assert/strict'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { createGuard } from '../docs/src/cloudflare/download-guard.mjs'
import { planDownload } from '../docs/src/cloudflare/download-http.mjs'

const origin = 'https://lite.test.invalid'
const agent = 'Mozilla/5.0 (Windows NT 6.1; Trident/7.0; rv:11.0) like Gecko'
const formType = 'application/x-www-form-urlencoded'
const file = {id:1, isVip:false, size:8, etag:'rev', title:'Editor <sample>', version:'1.0', desc:'A & B'}

function fixture() {
  let now = 1800000000
  const guard = createGuard([
    ['Sample Tool.exe',file],['locked.exe',{...file,id:2,isVip:true,title:'Private tool'}]
  ],'fixture-secret',[{
    name:'System A',version:'1.0',architectures:['x64'],links:[
      {label:'Official',url:'https://example.invalid/a?a=1&b=2'}, {label:'Invalid',url:'javascript:bad()'}
    ]
  }])
  const call = (path, init={}) => guard(new Request(origin+path,init),{},(_,plan)=>
    new Response(plan.length ? 'abcdefgh'.slice(plan.start,plan.end+1) : null,plan),now)
  const open = async (path='/lite',headers={}) => {
    const r = await call(path,{headers})
    const html = await r.text()
    const cookie = r.headers.get('set-cookie').split(';')[0]
    const grant = html.match(/name="grant" value="([^"]+)"/)[1]
    return {r,html,cookie,grant}
  }
  const post = ({cookie,grant}, headers={}, body='grant='+grant, path='/api/download/lite') =>
    call(path,{method:'POST',headers:{Cookie:cookie,Referer:origin+'/lite','Content-Type':formType,...headers},body})
  return {call,open,post,advance:n=>{now+=n}}
}

test('IE routes render independently of scripts and keep tool URLs and private fields out of HTML',async()=>{
  const {call,open}=fixture()
  assert.equal(await call('/'),null)
  for(const ua of [agent,'Mozilla/4.0 (compatible; MSIE 8.0; Windows NT 6.1)']){
    const {r,html}=await open('/',{'User-Agent':ua})
    assert.equal(r.status,200)
    assert.equal(r.headers.get('X-UA-Compatible'),'IE=edge')
    assert.match(r.headers.get('Cache-Control'),/no-store/)
    assert.match(r.headers.get('Content-Security-Policy'),/form-action 'self'/)
    assert.match(html,/Editor &lt;sample&gt;/)
    assert.match(html,/Private tool/)
    assert.doesNotMatch(html,/\.exe|ticket=|<script[^>]*\bsrc=/i)
    assert.match(html,/class="site-nav"/)
    assert.match(html,/src="\/img\/icon\/favicon.png"/)
    assert.match(html,/src="\/img\/icon\/VIP.svg"/)
    const nonce = html.match(/<script nonce="([a-f0-9]{32})">/)[1]
    const policy = r.headers.get('Content-Security-Policy')
    assert.ok(policy.includes("script-src 'nonce-"+nonce+"'"))
    assert.doesNotMatch(policy,/script-src [^;]*'unsafe-inline'/)
    assert.equal(html.match(/<form /g).length,2)
    assert.equal(html.match(/type="submit"/g).length,1)
    assert.match(html,/name="vipGrant" value="[^"]+" disabled/)
    assert.match(html,/type="button" value="VIP" disabled/)
    assert.match(html,/method="post" action="\/api\/download\/lite"/)
  }
  for(const path of ['/sys','/sys.html','/lite/sys']){
    const r=await call(path,{headers:{'User-Agent':agent}})
    const text=await r.text()
    assert.match(text,/System A/)
    assert.match(text,/a=1&amp;b=2/)
    assert.doesNotMatch(text,/javascript:|<script/i)
  }
  assert.equal((await call('/lite',{method:'HEAD'})).body,null)
  assert.match(await (await call('/lite/usage')).text(),/统计暂不可用/)
  assert.equal((await call('/api/download/lite')).status,405)
})

test('Lite VIP click requires Shift or existing local access, never persists Shift and tolerates blocked storage',async()=>{
  const {html}=await fixture().open()
  const script=html.match(/<script nonce="[^"]+">([\s\S]+?)<\/script>/)[1]
  const button={disabled:true}, proof={name:'vipGrant',disabled:true}, hint={}, badge={style:{}}
  const row={className:'tool private',getElementsByTagName:()=>[hint]}
  let stored=null, sent=0
  const form={parentNode:row,getElementsByTagName:()=>[proof,button],submit(){
    assert.equal(proof.disabled,false)
    sent++
  }}
  const window={localStorage:{getItem(key){
    assert.equal(key,'User')
    if(stored===null)throw Error('Unavailable')
    return stored
  }}}
  const document={forms:[form],getElementById:()=>badge}
  runInNewContext(script,{window,document,clearTimeout(){},setTimeout(){}})
  assert.equal(button.disabled,false)
  row.onclick({target:button})
  assert.equal(sent,0)
  assert.match(hint.innerText,/管理员/)
  window.event={srcElement:button,shiftKey:true}
  row.onclick()
  assert.equal(sent,1)
  assert.equal(proof.disabled,true)
  row.onclick({target:row,shiftKey:false})
  assert.equal(sent,1)
  stored='Farewell'
  row.onclick({target:row,shiftKey:false})
  assert.equal(sent,2)
})

test('VIP grants are scoped, bound to one session and IP, and use the normal one-time exchange',async()=>{
  const {open,post,call,advance}=fixture()
  const page=await open()
  const grant=page.html.match(/name="vipGrant" value="([^"]+)"/)[1]
  const body='vipGrant='+grant
  assert.equal((await post(page,{},'grant='+grant)).status,403)
  assert.equal((await post(page,{},'vipGrant='+page.grant)).status,403)
  assert.equal((await post(page,{},body+'&vip=true')).status,403)
  assert.equal((await post(page,{Cookie:(await open()).cookie},body)).status,403)
  assert.equal((await post(page,{'CF-Connecting-IP':'192.0.2.5'},body)).status,403)
  assert.equal((await post(page,{Origin:'https://other.invalid'},body)).status,403)
  const approved=await post(page,{},body)
  assert.equal(approved.status,303)
  assert.equal(approved.headers.get('X-Download-Limit'),'5')
  const link=approved.headers.get('Location')
  assert.match(link,/^\/locked\.exe\?ticket=/)
  assert.equal((await call('/locked.exe')).status,403)
  assert.equal((await call(link)).status,403)
  assert.equal(await (await call(link,{headers:{Cookie:page.cookie}})).text(),'abcdefgh')
  assert.equal((await post(page,{},body)).status,403)
  const next=await open()
  advance(600)
  assert.equal((await post(next,{},'vipGrant='+next.html.match(/name="vipGrant" value="([^"]+)"/)[1])).status,403)
})

test('IE post with same-origin Referer issues a signed attachment and shares the existing transfer policy',async()=>{
  const {call,open,post}=fixture()
  const page=await open('/',{'User-Agent':agent})
  const r=await post(page,{'User-Agent':agent})
  assert.equal(r.status,303)
  const href=r.headers.get('Location')
  assert.match(href,/^\/Sample%20Tool\.exe\?ticket=/)
  assert.equal(r.headers.get('X-Download-Limit'),'5')
  assert.equal(r.headers.get('X-Download-Expires-At'),'1800001800')
  assert.equal((await call(href)).status,403)
  const partial=await call(href,{headers:{Cookie:page.cookie,Range:'bytes=3-5'}})
  assert.equal(partial.status,206)
  assert.equal(await partial.text(),'def')
  assert.match(partial.headers.get('Content-Disposition'),/filename="Sample Tool\.exe"; filename\*=UTF-8''Sample%20Tool\.exe/)
  assert.equal((await post(page)).status,403)
  assert.equal((await call('/Sample%20Tool.exe')).status,403)
  const headers=planDownload('GET',new Headers(),'工具.exe',8,'"rev"').headers
  assert.match(headers['Content-Disposition'],/filename="MineTool\.exe"; filename\*=UTF-8''%/)
})

test('Forms reject tampering, VIP overrides, other sessions, missing or foreign origins and expired grants',async()=>{
  const {call,open,post,advance}=fixture()
  const page=await open()
  const body='grant='+page.grant
  for(const fields of [body+'&vip=true',body+'&'+body,body.replace('grant=1.','grant=2.'),'id=1','id=2&vip=true','x'.repeat(1025)]) {
    assert.equal((await post(page,{},fields)).status,403)
  }
  for(const headers of [
    {Cookie:''},{Cookie:(await open()).cookie},{'CF-Connecting-IP':'192.0.2.9'},
    {Origin:'https://other.invalid'},{Origin:'null'},{Referer:'https://other.invalid/',Origin:origin},
    {'Sec-Fetch-Site':'cross-site'},{'Content-Type':'application/json'}
  ]) assert.equal((await post(page,headers)).status,403)
  assert.equal((await post(page,{},body,'/api/download/lite?id=2')).status,403)
  const missing=await call('/api/download/lite',{method:'POST',headers:{Cookie:page.cookie,'Content-Type':formType},body})
  assert.equal(missing.status,403)
  advance(600)
  assert.equal((await post(page)).status,403)
  assert.equal((await post(await open(),{Origin:origin})).status,303)
})

test('Public form and JSON API share the same per-IP issuance budget',async()=>{
  const {call,open,post}=fixture()
  for(let i=0;i<11;i++){
    const r=await call('/api/download',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:'{"id":1,"vip":false}'})
    assert.equal(r.status,200)
  }
  assert.equal((await post(await open())).status,303)
  const limited=await post(await open())
  assert.equal(limited.status,429)
  assert.ok(limited.headers.get('Retry-After'))
})
