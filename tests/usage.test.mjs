import assert from 'node:assert/strict'
import { test } from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import { build } from 'esbuild'
import { fileURLToPath } from 'node:url'

/*
 * Run the production Worker entry with an artificial 8-byte file and real SQL.
 * Independent of schema/table names, source implementations and test stubs that
 * merely return the expected counter values. Never contacts a live deployment.
 */
const marker = '12345678'
const file = {id:1,isVip:false,size:marker.length,etag:'test-revision',parts:['fixture'],partSize:marker.length}
const entry = fileURLToPath(new URL('../docs/src/_worker.js',import.meta.url))
const fixtureCode = (await build({
  entryPoints:[entry],bundle:true,write:false,format:'esm',
  define:{__DOWNLOADS__:JSON.stringify([['fixture.exe',file],['vip.exe',{...file,id:2,isVip:true}]]), __TICKET_KEY__:JSON.stringify('unit-test-key')}
})).outputFiles[0].text
const shim = 'class FixedLengthStream extends TransformStream { constructor(length) { let seen=0; super({transform(chunk,ctl){seen+=chunk.byteLength;ctl.enqueue(chunk)},flush(){if(seen!==length)throw Error("fixture truncated")}}) } }\n'
let instance = 0
async function worker() {
  return (await import('data:text/javascript;base64,'+Buffer.from(shim+fixtureCode+'\n// instance '+ ++instance).toString('base64'))).default
}
function fixtureDb(t) {
  const sqlite = new DatabaseSync(':memory:')
  sqlite.exec('PRAGMA foreign_keys=ON')
  sqlite.exec('PRAGMA busy_timeout=1000')
  function read(query,args,kind) {
    const stmt=sqlite.prepare(query)
    if (kind==='first') return stmt.get(...args) ?? null
    if (kind==='all') return {success:true,results:stmt.all(...args)}
    const meta=stmt.run(...args)
    return {success:true,results:[],meta:{changes:meta.changes,last_row_id:Number(meta.lastInsertRowid)}}
  }
  function prepare(query,args=[]) {
    return {query,args,bind:(...next)=>prepare(query,next),
      async first(col){const r=read(query,args,'first');return col?r?.[col]??null:r},
      async run(){return read(query,args,'run')}, async all(){return read(query,args,'all')}}
  }
  return {
    prepare, close:()=>sqlite.close(),
    async batch(items) {
      assert.ok(items.length<=50,'fixture enforces at most 50 statements per usage batch')
      assert.ok(items.every(x=>x.args.length<=100),'fixture enforces at most 100 bound parameters per statement')
      sqlite.exec('BEGIN')
      try {
        const results=items.map(({query,args})=> {
          const stmt=sqlite.prepare(query)
          if (stmt.columns().length) return {success:true,results:stmt.all(...args)}
          const meta=stmt.run(...args)
          return {success:true,results:[],meta:{changes:meta.changes,last_row_id:Number(meta.lastInsertRowid)}}
        })
        sqlite.exec('COMMIT')
        return results
      } catch(e) {sqlite.exec('ROLLBACK');throw e}
    },
    async exec(query) { sqlite.exec(query);return {count:1,duration:0} }
  }
}
const origin='https://usage.test.invalid'
async function lab(t) {
  const db=fixtureDb(t), [a,b]=await Promise.all([worker(),worker()])
  const jobs=[]
  const ctx={waitUntil(p){jobs.push(p)}}
  let broken=false, openWait=null
  const env={
    DOWNLOAD_DB:db,
    ASSETS:{async fetch(req){
      const pathname=new URL(req.url).pathname
      if(pathname==='/_parts/fixture.bin') {
        if(openWait) {const wait=openWait;openWait=null;wait.enter();await wait.promise}
        return broken?new Response(null,{status:404}):new Response(marker,{headers:{'Content-Type':'application/octet-stream','Content-Length':String(marker.length)}})
      }
      if(pathname==='/not-found') return new Response('',{status:404})
      return new Response('fixture page',{headers:{'Content-Type':'text/plain'}})
    }}
  }
  const req = (w,path,init={},e=env)=>w.fetch(new Request(origin+path,{...init,headers:{'CF-Connecting-IP':'192.0.2.17',...init.headers}}),e,ctx)
  async function drain() {
    while(jobs.length) await Promise.all(jobs.splice(0))
  }
  async function stat(expected,w=b) {
    await drain()
    const r=await req(w,'/api/usage'); assert.equal(r.status,200)
    assert.match(r.headers.get('content-type'), /^application\/json(?:;|$)/i)
    const raw=await r.text()
    assert.deepEqual(JSON.parse(raw),expected)
    assert.equal(raw,JSON.stringify(expected,null,2)+'\n')
  }
  async function issue(w=a,id=1,vip=false,ip='192.0.2.17') {
    const r=await req(w,'/api/download',{method:'POST',headers:{Origin:origin,'Content-Type':'application/json','CF-Connecting-IP':ip},body:JSON.stringify({id,vip})})
    assert.equal(r.status,200)
    return {url:(await r.json()).url,cookie:r.headers.get('set-cookie').split(';')[0],ip}
  }
  async function download(w,ticket,init={},e=env) {
    return req(w,ticket.url,{...init,headers:{Cookie:ticket.cookie,'CF-Connecting-IP':ticket.ip,...init.headers}},e)
  }
  function failStorage(value){broken=value}
  function holdOpen() {
    let enter, release
    const ready=new Promise(r=>enter=r), promise=new Promise(r=>release=r)
    openWait={enter,promise}
    return {ready,release}
  }
  t.after(async()=>{await drain();db.close()})
  return {env,a,b,req,drain,stat,issue,download,failStorage,holdOpen}
}
const beginning = new Date('2026-12-26T15:59:00Z')
async function within(promise,ms=3000) {
  let timer
  try {
    return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Expected fixture event not reached')),ms)})])
  } finally {clearTimeout(timer)}
}

test('Usage exact contract, observers excluded, page and static/API requests counted, guard denials counted', async t => {
  const l=await lab(t), {a,b,req,stat,drain}=l
  t.mock.timers.enable({apis:['Date'],now:beginning})
  const date='2026-12-26'
  await stat({date,requests:0,blocked:0,downloads:0},a)
  await stat({date,requests:0,blocked:0,downloads:0},b)
  const head=await req(b,'/api/usage',{method:'HEAD'})
  assert.equal(head.status,200);assert.equal(head.body,null)
  assert.equal((await req(a,'/')).status,200)
  assert.equal((await req(b,'/img/icon/test.svg',{headers:{'Sec-Fetch-Site':'same-origin'}})).status,200)
  assert.equal((await req(a,'/api/health')).status,200)
  assert.equal((await req(a,'/not-found')).status,404) // missing page is not a policy denial
  assert.equal((await req(b,'/fixture.exe')).status,403)
  assert.equal((await req(a,'/src/private')).status,404)
  await stat({date,requests:6,blocked:2,downloads:0})
  await drain()
  await stat({date,requests:6,blocked:2,downloads:0},a)
})

test('Only a ticket whose stream opened successfully counts once: HEAD, 304, failed first open, range, full and replay', async t => {
  const l=await lab(t), {a,b,stat,issue,download,failStorage}=l
  t.mock.timers.enable({apis:['Date'],now:beginning})
  const date='2026-12-26'
  const ticket=await issue(a)
  await stat({date,requests:1,blocked:0,downloads:0})
  assert.equal((await download(b,ticket,{method:'HEAD'})).status,200)
  assert.equal((await download(a,ticket,{headers:{'If-None-Match':'"test-revision"'}})).status,304)
  failStorage(true)
  const unavailable=await download(b,ticket,{headers:{Range:'bytes=0-1'}})
  assert.equal(unavailable.status,502)
  await unavailable.text()
  await stat({date,requests:4,blocked:0,downloads:0},a)
  failStorage(false)
  const part=await download(a,ticket,{headers:{Range:'bytes=0-1'}})
  assert.equal(part.status,206);assert.equal(await part.text(),'12')
  await stat({date,requests:5,blocked:0,downloads:1},b)
  const tail=await download(b,ticket,{headers:{Range:'bytes=6-7'}})
  assert.equal(tail.status,206); assert.equal(await tail.text(),'78')
  const full=await download(b,ticket)
  assert.equal(full.status,200); assert.equal(await full.text(),marker)
  assert.equal((await download(a,ticket)).status,403)
  await stat({date,requests:8,blocked:1,downloads:1},a)
})

test('Concurrent requests on separate isolates aggregate in one daily DB; one ticket contributes at most one download', async t=>{
  const l=await lab(t),{a,b,req,stat,issue,download}=l
  t.mock.timers.enable({apis:['Date'],now:beginning})
  const date='2026-12-26'
  const ticket=await issue()
  // Independent ranges both start before either first-download update is visible.
  const replies=await Promise.all([download(a,ticket,{headers:{Range:'bytes=0-3'}}),download(b,ticket,{headers:{Range:'bytes=4-7'}})])
  assert.deepEqual(replies.map(x=>x.status),[206,206])
  assert.deepEqual(await Promise.all(replies.map(x=>x.text())),['1234','5678'])
  const n=20
  await Promise.all(Array.from({length:n},(_,i)=>req(i%2?a:b,i%2?'/':'/src/private')))
  await stat({date,requests:n+3,blocked:n/2,downloads:1})
})

test('Date uses China midnight not UTC; issued ticket can cross midnight; resumed ticket never increments twice', async t=>{
  const l=await lab(t),{a,b,req,stat,issue,download,drain}=l
  const day='2026-12-26', next='2026-12-27', midnight=new Date('2026-12-26T16:00:00Z').getTime()
  t.mock.timers.enable({apis:['Date'],now:midnight-3_000})
  const old=await issue(a), unconsumed=await issue(b)
  const first=await download(a,old,{headers:{Range:'bytes=0-1'}})
  assert.equal(first.status,206);await first.text()
  await stat({date:day,requests:3,blocked:0,downloads:1})
  await req(a,'/src/private')
  // Leave old day's work pending across midnight. Subsequent query should still see only its own day.
  t.mock.timers.setTime(midnight+1)
  const tail=await download(b,old,{headers:{Range:'bytes=6-7'}})
  assert.equal(tail.status,206);await tail.text()
  const started=await download(b,unconsumed)
  assert.equal(started.status,200);await started.text()
  await stat({date:next,requests:2,blocked:0,downloads:1})
  await drain()
  t.mock.timers.setTime(midnight-1)
  await stat({date:day,requests:4,blocked:1,downloads:1})
})

test('No bound/shared DB or DB outage never masquerades as a valid site-wide all-zero counter',async t=>{
  const {a,req,env}=await lab(t)
  t.mock.timers.enable({apis:['Date'],now:beginning})
  const {DOWNLOAD_DB,...unbound}=env
  const offline={...env, DOWNLOAD_DB:{prepare(){throw Error('D1 unavailable')}}}
  assert.equal((await req(a,'/api/usage',{},unbound)).status,503)
  assert.equal((await req(a,'/api/usage',{},offline)).status,503)
  assert.equal((await req(a,'/',{},offline)).status,200)
})

test('Deliberate policy denials counted, invalid input and unsupported methods not counted as blocks', async t=>{
  const {a,b,req,stat,issue,download}=await lab(t)
  t.mock.timers.enable({apis:['Date'],now:beginning})
  const date='2026-12-26'
  assert.equal((await req(a,'/api/usage')).status,200)
  assert.equal((await req(b,'/api/usage/',{method:'POST'})).status,405)
  const post=(path,body,from=origin)=>req(a,path,{method:'POST',headers:{Origin:from,'Content-Type':'application/json'},body:JSON.stringify(body)})
  assert.equal((await req(a,'/api/download')).status,405)
  assert.equal((await post('/api/download',{id:1})).status,400)
  assert.equal((await post('/api/download',{id:1,vip:false},'https://example.invalid')).status,403)
  assert.equal((await post('/api/download',{id:2,vip:false})).status,403)
  assert.equal((await req(b,'/img/icon/test.svg',{headers:{'Sec-Fetch-Site':'cross-site'}})).status,403)
  const ticket=await issue(a)
  assert.equal((await download(b,ticket,{headers:{Range:'bytes=100-'}})).status,416)
  for(let n=0;n<11;n++) await issue(n%2? a:b)
  assert.equal((await post('/api/download',{id:1,vip:false})).status,429)
  await stat({date,requests:19,blocked:5,downloads:0})
})

test('Out-of-order cross-isolate midnight writes attribute a resumed ticket once to its original day',async t=>{
  const {a,b,req,stat,issue,download,drain,env}=await lab(t)
  const day='2026-12-26',next='2026-12-27', midnight=new Date('2026-12-26T16:00:00Z').getTime()
  t.mock.timers.enable({apis:['Date'],now:midnight-2_000})
  const old=await issue(a)
  await stat({date:day,requests:1,blocked:0,downloads:0})
  let announce, release
  const waiting=new Promise(r=>announce=r), held=new Promise(r=>release=r)
  const delayed={...env,DOWNLOAD_DB:{...env.DOWNLOAD_DB,async batch(statements){announce();await held;return env.DOWNLOAD_DB.batch(statements)}}}
  // The first response's old-day counter flush is delayed, but the response is not.
  try {
    const first=await download(a,old,{headers:{Range:'bytes=0-1'}},delayed)
    assert.equal(first.status,206); await first.text()
    await within(waiting)
    t.mock.timers.setTime(midnight+1)
    const resumed=await download(b,old,{headers:{Range:'bytes=6-7'}})
    assert.equal(resumed.status,206);await resumed.text()
    let fresh
    for(let i=0;i<30;i++){
      await new Promise(r=>setTimeout(r,25))
      fresh=await (await req(b,'/api/usage')).json()
      if(fresh.requests===1)break
    }
    assert.deepEqual(fresh,{date:next,requests:1,blocked:0,downloads:1})
  } finally {release()}
  await stat({date:next,requests:1,blocked:0,downloads:0})
  t.mock.timers.setTime(midnight-1)
  await stat({date:day,requests:2,blocked:0,downloads:1})
})

test('Request entered before midnight but first actual response begins after midnight',async t=>{
  const {a,b,stat,issue,download,holdOpen}=await lab(t)
  const day='2026-12-26',next='2026-12-27', midnight=new Date('2026-12-26T16:00:00Z').getTime()
  t.mock.timers.enable({apis:['Date'],now:midnight-1000})
  const ticket=await issue(a)
  await stat({date:day,requests:1,blocked:0,downloads:0})
  const hold=holdOpen()
  const pending=download(b,ticket)
  let r
  try {
    await within(hold.ready)
    t.mock.timers.setTime(midnight+1000)
  } finally {hold.release()}
  r=await pending
  assert.equal(r.status,200);await r.text()
  await stat({date:next,requests:0,blocked:0,downloads:1})
  t.mock.timers.setTime(midnight-1)
  await stat({date:day,requests:2,blocked:0,downloads:0})
})


test('Batched valid transfers respect SQL binding limits and count every distinct issued fixture',async t=>{
  const {a,b,issue,download,stat}=await lab(t)
  t.mock.timers.enable({apis:['Date'],now:beginning})
  const date='2026-12-26'
  await stat({date,requests:0,blocked:0,downloads:0})
  // 63 independent synthetic clients at one moment, not traffic to an external server.
  const n=63
  const tickets=await Promise.all(Array.from({length:n},(_,i)=>issue(a,1,false,'198.51.100.'+(i+1))))
  await stat({date,requests:n,blocked:0,downloads:0})
  const replies=await Promise.all(tickets.map(ticket=>download(b,ticket,{headers:{Range:'bytes=0-0'}})))
  assert.ok(replies.every(r=>r.status===206))
  assert.ok((await Promise.all(replies.map(r=>r.text()))).every(text=>text==='1'))
  await stat({date,requests:2*n,blocked:0,downloads:n})
})

test('Pre-existing UTC block-counter rows are preserved and not mislabelled as new China-day usage',async t=>{
  const {env,stat,req,a}=await lab(t)
  t.mock.timers.enable({apis:['Date'],now:beginning})
  const date='2026-12-26'
  await env.DOWNLOAD_DB.exec("CREATE TABLE mt_blocks(day TEXT,reason TEXT,n INTEGER NOT NULL,PRIMARY KEY(day,reason)); INSERT INTO mt_blocks VALUES('2026-12-26','blocked',17)")
  await stat({date,requests:0,blocked:0,downloads:0})
  await req(a,'/src/private')
  await stat({date,requests:1,blocked:1,downloads:0})
  const old=await env.DOWNLOAD_DB.prepare('SELECT day,reason,n FROM mt_blocks').first()
  assert.deepEqual({...old},{day:'2026-12-26',reason:'blocked',n:17})
})

test('Failed known counter flush does not invent or silently claim success during outage; normal page stays available',async t=>{
  const {env,a,req,drain,stat}=await lab(t)
  t.mock.timers.enable({apis:['Date'],now:beginning})
  const date='2026-12-26'
  await stat({date,requests:0,blocked:0,downloads:0},a)
  let writesFail=true
  const impaired={...env,DOWNLOAD_DB:{...env.DOWNLOAD_DB,async batch(items){if(writesFail)throw Error('simulated write outage');return env.DOWNLOAD_DB.batch(items)}}}
  assert.equal((await req(a,'/',{},impaired)).status,200)
  await drain()
  assert.equal((await req(a,'/api/usage',{},impaired)).status,503)
  writesFail=false
  assert.equal((await req(a,'/',{},impaired)).status,200)
  await drain()
})

const typeNames=['page','asset','download','api','private']
const reasonNames=['private','asset','download','ticket','range','replay','origin','vip','rate']
function breakdown(date, {requests=0,blocked=0,downloads=0,types={},reasons={},unclassified={requests:0,blocked:0},unclassifiedBlocked=0}={}) {
  return {
    date,requests,blocked,downloads,
    types:Object.fromEntries(typeNames.map(type=>[type,types[type]||{requests:0,blocked:0}])),
    reasons:Object.fromEntries(reasonNames.map(reason=>[reason,reasons[reason]||0])),
    unclassified,unclassifiedBlocked
  }
}
async function detail(l, expected, worker=l.b) {
  await l.drain()
  const r=await l.req(worker,'/api/usage/detail')
  assert.equal(r.status,200)
  assert.equal(r.headers.get('content-type'),'application/json; charset=utf-8')
  assert.match(r.headers.get('cache-control'),/no-store/)
  assert.equal(r.headers.get('x-usage-consistency'),'best-effort-persisted')
  const raw=await r.text()
  assert.deepEqual(JSON.parse(raw),expected)
  assert.equal(raw,JSON.stringify(expected,null,2)+'\n')
}

test('Usage details classify mutually exclusive requests and every policy reason, observers excluded',async t=>{
  const l=await lab(t),{a,b,req,issue,download,stat}=l
  t.mock.timers.enable({apis:['Date'],now:beginning})
  const date='2026-12-26'
  await detail(l,breakdown(date))
  for (const path of ['/usage','/usage/','/usage.html','/api/usage','/api/usage/detail/']) {
    assert.equal((await req(a,path)).status,200)
  }
  const head=await req(b,'/api/usage/detail/',{method:'HEAD'})
  assert.equal(head.status,200);assert.equal(head.body,null)
  assert.equal((await req(a,'/api/usage/detail',{method:'POST'})).status,405)
  await detail(l,breakdown(date))
  assert.equal((await req(a,'/')).status,200)
  assert.equal((await req(b,'/not-found')).status,404)
  assert.equal((await req(a,'/assets/styled.js')).status,200)
  assert.equal((await req(b,'/favicon.ico')).status,200)
  assert.equal((await req(a,'/robots.txt')).status,200)
  assert.equal((await req(b,'/img/icon/test.svg',{headers:{'Sec-Fetch-Site':'cross-site'}})).status,403)
  for (const path of ['/src/private','/_parts/fixture.bin','/json/tool.json']) {
    assert.equal((await req(a,path)).status,404)
  }
  assert.equal((await req(b,'/fixture.exe')).status,403)
  assert.equal((await req(b,'/api/health')).status,200)
  assert.equal((await req(b,'/api/download')).status,405)
  const post=(body,from=origin)=>req(a,'/api/download',{method:'POST',headers:{Origin:from,'Content-Type':'application/json'},body:JSON.stringify(body)})
  assert.equal((await post({id:1})).status,400)
  assert.equal((await post({id:1,vip:false},'https://other.invalid')).status,403)
  assert.equal((await post({id:2,vip:false})).status,403)
  const ticket=await issue(a)
  assert.equal((await download(b,ticket,{method:'HEAD'})).status,200)
  assert.equal((await download(a,ticket,{headers:{Range:'bytes=100-'}})).status,416)
  assert.equal((await download(b,ticket,{headers:{'CF-Connecting-IP':'198.51.100.17'}})).status,403)
  const full=await download(a,ticket)
  assert.equal(full.status,200);assert.equal(await full.text(),marker)
  assert.equal((await download(b,ticket)).status,403)
  for(let i=0;i<11;i++) await issue(i%2?a:b)
  assert.equal((await post({id:1,vip:false})).status,429)
  await detail(l,breakdown(date,{
    requests:33,blocked:11,downloads:1,
    types:{
      page:{requests:2,blocked:0},asset:{requests:4,blocked:1},
      download:{requests:6,blocked:4},api:{requests:18,blocked:3},private:{requests:3,blocked:3}
    },
    reasons:{private:3,asset:1,download:1,ticket:1,range:1,replay:1,origin:1,vip:1,rate:1}
  }))
  await stat({date,requests:33,blocked:11,downloads:1})
})

test('Legacy day and concurrent old-deployment increments remain accurate unclassified history',async t=>{
  const l=await lab(t),{a,b,env,req,stat}=l
  t.mock.timers.enable({apis:['Date'],now:beginning})
  const date='2026-12-26'
  // Existing production schema and daily totals, before any detail-table migration.
  await env.DOWNLOAD_DB.exec("CREATE TABLE mt_usage(day TEXT PRIMARY KEY,requests INTEGER NOT NULL DEFAULT 0,blocked INTEGER NOT NULL DEFAULT 0,downloads INTEGER NOT NULL DEFAULT 0); INSERT INTO mt_usage VALUES('2026-12-26',100,27,8)")
  await detail(l,breakdown(date,{requests:100,blocked:27,downloads:8,
    unclassified:{requests:100,blocked:27},unclassifiedBlocked:27}))
  await Promise.all([req(a,'/src/private'),req(b,'/api/health'),req(a,'/assets/test.js')])
  // A still-warm instance from the previous deployment writes totals only.
  await env.DOWNLOAD_DB.exec("UPDATE mt_usage SET requests=requests+7,blocked=blocked+3,downloads=downloads+2 WHERE day='2026-12-26'")
  const expected=breakdown(date,{requests:110,blocked:31,downloads:10,
    types:{private:{requests:1,blocked:1},api:{requests:1,blocked:0},asset:{requests:1,blocked:0}},
    reasons:{private:1},unclassified:{requests:107,blocked:30},unclassifiedBlocked:30})
  await detail(l,expected,a)
  await detail(l,expected,b)
  await stat({date,requests:110,blocked:31,downloads:10})
})

test('Daily detail draw stays consistent over China midnight and delayed flushes',async t=>{
  const l=await lab(t),{a,b,req}=l
  const day='2026-12-26',next='2026-12-27',midnight=new Date('2026-12-26T16:00:00Z').getTime()
  t.mock.timers.enable({apis:['Date'],now:midnight-1})
  await req(a,'/src/private') // queue previous day before its flush
  await req(b,'/')
  t.mock.timers.setTime(midnight+1)
  await Promise.all([req(a,'/asset-does-not-exist'),req(b,'/fixture.exe'),req(a,'/usage.html')])
  await detail(l,breakdown(next,{requests:2,blocked:1,types:{page:{requests:1,blocked:0},download:{requests:1,blocked:1}},reasons:{download:1}}))
  t.mock.timers.setTime(midnight-1)
  await detail(l,breakdown(day,{requests:2,blocked:1,types:{page:{requests:1,blocked:0},private:{requests:1,blocked:1}},reasons:{private:1}}))
})

test('Detailed usage is unavailable without DB or on inconsistent/broken counters; totals and pages continue',async t=>{
  const l=await lab(t),{a,b,env,req,stat,drain}=l
  t.mock.timers.enable({apis:['Date'],now:beginning})
  const date='2026-12-26'
  await detail(l,breakdown(date))
  const {DOWNLOAD_DB,...unbound}=env
  const offline={...env,DOWNLOAD_DB:{prepare(){throw Error('unavailable')}}}
  for(const e of [unbound,offline]) {
    const response=await req(a,'/api/usage/detail',{},e)
    assert.equal(response.status,503)
    assert.deepEqual(await response.json(),{error:'COUNTER_UNAVAILABLE'})
    assert.equal((await req(a,'/',{},e)).status,200)
  }
  // Failed detail write rolls back the same transaction's legacy totals write.
  const broken={...env,DOWNLOAD_DB:{...env.DOWNLOAD_DB,async batch(items){
    return env.DOWNLOAD_DB.batch(items.map(item=>item.query.startsWith('INSERT INTO mt_usage_detail')?
      env.DOWNLOAD_DB.prepare('INSERT INVALID SYNTAX'):item))
  }}}
  assert.equal((await req(a,'/src/private',{},broken)).status,404)
  await drain()
  assert.equal((await req(a,'/api/usage/detail',{},broken)).status,503)
  await stat({date,requests:0,blocked:0,downloads:0},b)
  await detail(l,breakdown(date))
  // A corrupt row is never represented as negative or silently clamped stats.
  await env.DOWNLOAD_DB.exec("INSERT INTO mt_usage VALUES('2026-12-26',1,0,0); INSERT INTO mt_usage_detail(day,page_requests) VALUES('2026-12-26',2)")
  assert.equal((await req(b,'/api/usage/detail')).status,503)
  await stat({date,requests:1,blocked:0,downloads:0})
})

test('Even a >50-statement delayed flush keeps each day totals and classification in one transaction',async t=>{
  const l=await lab(t),{a,b,env,req,drain}=l
  const start=Date.parse('2026-12-01T08:00:00Z')
  t.mock.timers.enable({apis:['Date'],now:start})
  await detail(l,breakdown('2026-12-01'))
  const writes=[]
  const tracked={...env,DOWNLOAD_DB:{...env.DOWNLOAD_DB,async batch(items){
    const summary=items.filter(x=>x.query.startsWith('INSERT INTO mt_usage(')).map(x=>x.args[0])
    const classified=items.filter(x=>x.query.startsWith('INSERT INTO mt_usage_detail')).map(x=>x.args[0])
    assert.deepEqual(summary,classified,'totals and detail stay in the same bounded transaction')
    writes.push(items.length)
    return env.DOWNLOAD_DB.batch(items)
  }}}
  // Model unusually delayed time progression, no external requests or traffic.
  for(let i=0;i<26;i++){
    t.mock.timers.setTime(start+i*86_400_000)
    assert.equal((await req(a,i%2?'/':'/src/private',{},tracked)).status,i%2?200:404)
  }
  await drain()
  assert.deepEqual(writes,[50,2])
  for(let i of [0,24,25]){
    t.mock.timers.setTime(start+i*86_400_000)
    const date='2026-12-'+String(i+1).padStart(2,'0'), blocked=Number(i%2===0)
    await detail(l,breakdown(date,{requests:1,blocked,
      types:blocked?{private:{requests:1,blocked:1}}:{page:{requests:1,blocked:0}},
      reasons:blocked?{private:1}:{}}),b)
  }
})
