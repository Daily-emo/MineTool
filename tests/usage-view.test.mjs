import test from 'node:test'
import assert from 'node:assert/strict'
import { readUsage,requestRows,reasonRows,riskSummary,usageLoader } from '../docs/src/components/usage-view.mjs'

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
const ok=()=>Response.json(fixture())
function defer(){let resolve;return {promise:new Promise(r=>resolve=r),resolve:(value)=>resolve(value)}}
test('Only one fetch at a time; on service failure retain explicitly marked stale real snapshot',async()=>{
  const gate=defer(),states=[],calls=[]
  const loader=usageLoader({fetcher:(...args)=>{calls.push(args);return calls.length===1?gate.promise:new Response(null,{status:503})},now:()=>123,change:x=>states.push(x)})
  const first=loader.refresh(),second=loader.refresh()
  assert.equal(await second,false)
  gate.resolve(ok());assert.equal(await first,true)
  assert.equal(calls.length,1);assert.equal(calls[0][0],'/api/usage/detail')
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
