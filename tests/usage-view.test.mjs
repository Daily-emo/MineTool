import test from 'node:test'
import assert from 'node:assert/strict'
import { readUsage,requestRows,reasonRows,riskSummary,usageLoader } from '../docs/src/pages/usage/usage-view.mjs'

const fixture=()=>({
  date:'2026-12-26',requests:100,blocked:32,downloads:7,
  types:{page:{requests:35,blocked:0},asset:{requests:30,blocked:5},download:{requests:20,blocked:12},api:{requests:10,blocked:10},private:{requests:5,blocked:5}},
  reasons:{private:5,asset:5,download:6,ticket:3,range:1,replay:2,origin:4,vip:3,rate:3},
  unclassified:{requests:0,blocked:0},unclassifiedBlocked:0
})
const zero=()=>{
  const r=fixture();r.requests=0;r.blocked=0;r.downloads=0
  for(const p of Object.values(r.types)){p.requests=0;p.blocked=0}
  for(const k of Object.keys(r.reasons))r.reasons[k]=0
  return r
}
test('Validate actual aggregate, sort block reasons; no sensitive response fields carried',()=>{
  const s=readUsage({...fixture(),remoteIP:'never render',unknown:'ignored'})
  assert.equal(s.remoteIP,undefined)
  assert.equal(requestRows(s).length,5)
  assert.equal(reasonRows(s)[0].count,6)
  assert.equal(riskSummary(s).tone,'high')
})
test('Show older unclassified data as unclassified rather than inventing causes',()=>{
  const s=fixture();s.requests+=100;s.blocked+=50;s.unclassified={requests:100,blocked:50};s.unclassifiedBlocked=50
  const view=readUsage(s)
  assert.equal(requestRows(view).at(-1).key,'unknown')
  assert.equal(reasonRows(view)[0].key,'unknown')
  assert.equal(riskSummary(view).label,'分类依据不足')
})
test('Zero sample and <20 sample are not risk assurance; no divide by zero',()=>{
  assert.equal(riskSummary(readUsage(zero())).tone,'neutral')
  assert.equal(riskSummary(readUsage({...zero(),requests:19,unclassified:{requests:19,blocked:0}})).label,'样本较少')
})
test('Downloads may cross the date boundary and be greater than requests',()=>{
  assert.equal(readUsage({...zero(),downloads:1}).downloads,1)
})
test('Invalid/missing/inconsistent numbers reject stale or malformed snapshot instead of treating as zero',()=>{
  for(const change of [{blocked:101},{requests:101},{requests:null},{downloads:-1},{date:'oops'},{unclassifiedBlocked:1},{types:{}},{reasons:{}}])assert.throws(()=>readUsage({...fixture(),...change}))
})
const withPeriod=(days=1)=>({
  ...fixture(),
  range:{days,start:new Date(Date.UTC(2026,11,26-days+1)).toISOString().slice(0,10),end:'2026-12-26',timezone:'Asia/Shanghai'}
})
const ok=(days=1)=>Response.json(withPeriod(days))
function defer(){let resolve;return {promise:new Promise(r=>resolve=r),resolve:(value)=>resolve(value)}}
test('Only one fetch at a time; on service failure retain explicitly marked stale real snapshot',async()=>{
  const gate=defer(),states=[],calls=[]
  const loader=usageLoader({fetcher:(...args)=>{calls.push(args);return calls.length===1?gate.promise:new Response(null,{status:503})},now:()=>123,change:x=>states.push(x)})
  const first=loader.refresh(),second=loader.refresh()
  assert.equal(await second,false)
  gate.resolve(ok());assert.equal(await first,true)
  assert.equal(calls.length,1);assert.equal(calls[0][0],'/api/usage/detail?days=1')
  assert.equal(calls[0][1].cache,'no-store')
  const before=states.at(-1).snapshot
  await loader.refresh()
  assert.equal(states.at(-1).snapshot,before);assert.equal(states.at(-1).updatedAt,123);assert.ok(states.at(-1).error)
  loader.dispose()
})
test('No fake fields on initial 503; disposing ignores late JSON response after navigation',async()=>{
  const states=[], loader=usageLoader({fetcher:()=>new Response(null,{status:503}),change:x=>states.push(x)})
  await loader.refresh();assert.equal(states.at(-1).snapshot,null);assert.equal(states.at(-1).busy,false);assert.ok(states.at(-1).error)
  loader.dispose()
  const late=defer(), second=[], pending=usageLoader({fetcher:()=>late.promise,change:x=>second.push(x)})
  const operation=pending.refresh();pending.dispose();late.resolve(ok())
  await operation;assert.equal(second.length,1);assert.equal(second[0].snapshot,null)
  assert.equal(await pending.refresh(),false)
})
test('Predominantly unclassified traffic cannot be assessed as low risk; observed high signals remain visible',()=>{
  const old=readUsage({...zero(),requests:100,unclassified:{requests:100,blocked:0}})
  assert.equal(riskSummary(old).tone,'neutral')
  const known=fixture()
  known.requests+=120;known.unclassified.requests=120
  assert.equal(riskSummary(readUsage(known)).tone,'watch')
})

test('Period metadata verifies inclusive dates and exact selected period across month/year boundaries',()=>{
  for(const days of [1,3,7,14,30])assert.equal(readUsage(withPeriod(days),days).range.days,days)
  const crossYear={...fixture(),date:'2027-01-02',range:{days:3,start:'2026-12-31',end:'2027-01-02',timezone:'Asia/Shanghai'}}
  assert.equal(readUsage(crossYear,3).range.start,'2026-12-31')
  assert.throws(()=>readUsage(fixture(),7))
  assert.throws(()=>readUsage(withPeriod(1),3))
  for(const invalid of [{start:'2026-12-20'},{end:'2026-12-27'},{timezone:'UTC'},{days:2},{start:'2026-02-30'}])assert.throws(()=>readUsage({...withPeriod(3),range:{...withPeriod(3).range,...invalid}},3))
})
test('Fast 3 → 30 → 7 selection cancels older work and stale responses cannot change displayed range',async()=>{
  const jobs=[],states=[]
  const loader=usageLoader({fetcher:(url,init)=>{const wait=defer();jobs.push({url,init,...wait});return wait.promise},change:x=>states.push(x)})
  const one=loader.refresh(3),two=loader.refresh(30),three=loader.refresh(7)
  assert.deepEqual(jobs.map(x=>x.url),['/api/usage/detail?days=3','/api/usage/detail?days=30','/api/usage/detail?days=7'])
  assert.ok(jobs[0].init.signal.aborted&&jobs[1].init.signal.aborted&&!jobs[2].init.signal.aborted)
  assert.equal(states.at(-1).days,7);assert.equal(states.at(-1).snapshot,null)
  jobs[2].resolve(ok(7));assert.equal(await three,true)
  jobs[0].resolve(ok(3));jobs[1].resolve(new Response(null,{status:503}))
  await Promise.all([one,two])
  assert.equal(states.at(-1).days,7)
  assert.equal(states.at(-1).snapshot.range.days,7);assert.equal(states.at(-1).error,null)
  loader.dispose()
})
test('Manual/automatic same-period refresh retains range; switching to a failing history never labels a prior day as history',async()=>{
  const calls=[], states=[]
  const loader=usageLoader({fetcher:async url=>{
    const days=Number(new URL(url,'https://test.invalid').searchParams.get('days'))
    calls.push(days)
    if(days===14 || calls.length===2)return new Response(null,{status:503})
    return ok(days)
  },change:x=>states.push(x)})
  await loader.refresh(30);const first=states.at(-1).snapshot
  await loader.refresh()
  assert.deepEqual(calls,[30,30]);assert.equal(states.at(-1).snapshot,first);assert.ok(states.at(-1).error)
  await loader.refresh(14)
  assert.deepEqual(calls,[30,30,14]);assert.equal(states.at(-1).days,14)
  assert.equal(states.at(-1).snapshot,null);assert.equal(states.at(-1).updatedAt,null);assert.ok(states.at(-1).error)
  await loader.refresh(1)
  assert.deepEqual(calls,[30,30,14,1]);assert.equal(states.at(-1).snapshot.range.days,1)
  loader.dispose()
})
