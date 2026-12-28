// Public aggregate counters only, no client ids, addresses, or access log data.
export const typeLabels = { page: '页面', asset: '静态资源', download: '下载请求', api: 'API', private: '私有路径' }
export const reasonLabels = {
  private: '私有路径访问', asset: '静态资源请求受限', download: '未授权下载',
  ticket: '票据无效或过期', range: '异常字节范围', replay: '重复下载或超量',
  origin: '跨站下载申请', vip: '访问权限不足', rate: '申请过于频繁'
}

export const periods = [1,3,7,14,30]
export const periodLabel = days => days === 1 ? '当天' : '近'+days+'天'

function dateStamp(s) {
  if(typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s))throw Error('Invalid date')
  const stamp=Date.parse(s+'T00:00:00Z')
  if(!Number.isFinite(stamp)||new Date(stamp).toISOString().slice(0,10)!==s)throw Error('Invalid date')
  return stamp
}
function readRange(raw, expectedDays) {
  // Direct model callers can still read a legacy daily detail shape. A period request
  // must prove the selected date range; never reinterpret a daily response as history.
  const r=raw.range??(expectedDays==null?{days:1,start:raw.date,end:raw.date,timezone:'Asia/Shanghai'}:null)
  if(!r || !periods.includes(r.days) || (expectedDays!=null && r.days!==expectedDays) ||
      r.end!==raw.date || r.timezone!=='Asia/Shanghai' ||
      (dateStamp(r.end)-dateStamp(r.start))/86400000!==r.days-1)throw Error('Invalid usage range')
  return {days:r.days,start:r.start,end:r.end,timezone:r.timezone}
}
const keys = Object.keys
const good = n => Number.isSafeInteger(n) && n >= 0
const add = values => values.reduce((total, n) => total + n, 0)
const validPair = p => p && good(p.requests) && good(p.blocked) && p.blocked <= p.requests
export function readUsage(raw, expectedDays = null) {
  if (!raw || typeof raw.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date) ||
      !validPair(raw) || !good(raw.downloads) || !validPair(raw.unclassified) || !good(raw.unclassifiedBlocked)) throw Error('Invalid usage totals')
  const range=readRange(raw,expectedDays)
  const types = Object.fromEntries(keys(typeLabels).map(k => {
    const p=raw.types?.[k]
    if(!validPair(p))throw Error('Invalid request categories')
    return [k,{requests:p.requests,blocked:p.blocked}]
  }))
  const reasons = Object.fromEntries(keys(reasonLabels).map(k => {
    const n=raw.reasons?.[k]
    if(!good(n))throw Error('Invalid block categories')
    return [k,n]
  }))
  const classified = Object.values(types)
  if (add(classified.map(x=>x.requests))+raw.unclassified.requests !== raw.requests ||
      add(classified.map(x=>x.blocked))+raw.unclassified.blocked !== raw.blocked ||
      add(Object.values(reasons))+raw.unclassifiedBlocked !== raw.blocked) throw Error('Inconsistent usage')
  return {date:raw.date,range,requests:raw.requests,blocked:raw.blocked,downloads:raw.downloads,types,reasons,
    unclassified:{requests:raw.unclassified.requests,blocked:raw.unclassified.blocked},unclassifiedBlocked:raw.unclassifiedBlocked}
}

export const percent = (n,total) => total ? n/total*100 : 0
export function requestRows(s) {
  const rows=keys(typeLabels).map(k=>({key:k,label:typeLabels[k],...s.types[k]}))
  if(s.unclassified.requests || s.unclassified.blocked) rows.push({key:'unknown',label:'旧数据·未分类',...s.unclassified})
  return rows
}
export function reasonRows(s) {
  const rows=keys(reasonLabels).map(key=>({key,label:reasonLabels[key],count:s.reasons[key]}))
  if(s.unclassifiedBlocked) rows.push({key:'unknown',label:'旧数据·未分类',count:s.unclassifiedBlocked})
  return rows.sort((a,b)=>b.count-a.count)
}
export function riskSummary(s) {
  // Aggregate policy denials do not identify an attacker, and blocked traffic can include normal requests.
  const rate=percent(s.blocked,s.requests)
  const signals=add(['private','ticket','range','replay','origin','rate'].map(k=>s.reasons[k]))
  if(!s.requests) return {tone:'neutral',label:'暂无样本',text:'所选周期暂无可评估的请求。',signals}
  if(s.requests<20) return {tone:'neutral',label:'样本较少',text:'不足 20 次请求，暂不判定风险趋势。',signals}
  if(s.blocked && s.unclassifiedBlocked>s.blocked/2) return {tone:'neutral',label:'分类依据不足',text:'过半拦截缺少原因，无法判断流量特征。',signals}
  if(rate>=30 && signals>=5) return {tone:'high',label:'异常趋势偏高',text:'拦截率较高，且出现多次异常路径、票据或频率信号，建议关注。',signals}
  if(rate>=10 || signals>=3) return {tone:'watch',label:'建议关注',text:'观察到一定比例的拦截或多次规则触发信号。',signals}
  if(s.unclassified.requests>s.requests/2) return {tone:'neutral',label:'分类依据不足',text:'多数请求尚未分类，暂无法综合评估。',signals}
  return {tone:'low',label:'未见明显异常趋势',text:'当前样本中的拦截率与相关规则触发较低；不代表不存在风险。',signals}
}

// One current selection owns the UI. A new choice aborts the previous request and
// invalidates its completion even if an underlying fetch ignores AbortSignal.
// Failed refresh may preserve a stale snapshot only for the exact same period.
export function usageLoader({ fetcher, now=Date.now, change, timeoutMs=10000 }) {
  let current=null, snapshot=null, updatedAt=null, disposed=false, days=1
  function publish(busy,error) { if(!disposed)change({days,snapshot,updatedAt,busy,error}) }
  function cancel() {
    if(!current)return
    const op=current;current=null;clearTimeout(op.timer);op.controller.abort()
  }
  async function refresh(nextDays=days) {
    if(disposed || !periods.includes(nextDays) || current?.days===nextDays)return false
    if(nextDays!==days){cancel();days=nextDays;snapshot=null;updatedAt=null}
    const op={days,controller:new AbortController(),timer:null}
    current=op
    publish(true,null)
    op.timer=setTimeout(()=>op.controller.abort(),timeoutMs)
    try {
      const r=await fetcher('/api/usage/detail?days='+op.days,{method:'GET',credentials:'same-origin',mode:'same-origin',cache:'no-store',redirect:'error',signal:op.controller.signal})
      if(disposed || current!==op)return false
      if(!r.ok)throw Error('Service unavailable')
      const next=readUsage(await r.json(),op.days)
      if(disposed || current!==op)return false
      if(op.controller.signal.aborted)throw Error('Timed out')
      snapshot=next;updatedAt=now();publish(false,null)
      return true
    } catch {
      if(current===op)publish(false,op.controller.signal.aborted?'统计请求超时':'统计暂不可用')
      return false
    } finally {
      clearTimeout(op.timer)
      if(current===op)current=null
    }
  }
  function dispose() { disposed=true;cancel() }
  return {refresh,dispose}
}
