// Public aggregate counters only, no client ids, addresses, or access log data.
export const typeLabels = { page: '页面', asset: '静态资源', download: '下载请求', api: 'API', private: '私有路径' }
export const reasonLabels = {
  private: '私有路径访问', asset: '静态资源请求受限', download: '未授权下载',
  ticket: '票据无效或过期', range: '异常字节范围', replay: '重复下载或超量',
  origin: '跨站下载申请', vip: '访问权限不足', rate: '申请过于频繁'
}

const keys = Object.keys
const good = n => Number.isSafeInteger(n) && n >= 0
const add = values => values.reduce((total, n) => total + n, 0)
const validPair = p => p && good(p.requests) && good(p.blocked) && p.blocked <= p.requests
export function readUsage(raw) {
  if (!raw || typeof raw.date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(raw.date) ||
      !validPair(raw) || !good(raw.downloads) || !validPair(raw.unclassified) || !good(raw.unclassifiedBlocked)) throw Error('Invalid usage totals')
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
  return {date:raw.date,requests:raw.requests,blocked:raw.blocked,downloads:raw.downloads,types,reasons,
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
  if(!s.requests) return {tone:'neutral',label:'暂无样本',text:'今日尚无可评估的请求。',signals}
  if(s.requests<20) return {tone:'neutral',label:'样本较少',text:'不足 20 次请求，暂不判定风险趋势。',signals}
  if(s.blocked && s.unclassifiedBlocked>s.blocked/2) return {tone:'neutral',label:'分类依据不足',text:'过半拦截缺少原因，无法判断流量特征。',signals}
  if(rate>=30 && signals>=5) return {tone:'high',label:'异常趋势偏高',text:'拦截率较高，且出现多次异常路径、票据或频率信号，建议关注。',signals}
  if(rate>=10 || signals>=3) return {tone:'watch',label:'建议关注',text:'观察到一定比例的拦截或多次规则触发信号。',signals}
  if(s.unclassified.requests>s.requests/2) return {tone:'neutral',label:'分类依据不足',text:'多数请求尚未分类，暂无法综合评估。',signals}
  return {tone:'low',label:'未见明显异常趋势',text:'当前样本中的拦截率与相关规则触发较低；不代表不存在风险。',signals}
}

// One request at a time. No post-unmount writes; failed refresh preserves an explicitly stale real snapshot.
export function usageLoader({ fetcher, now=Date.now, change, timeoutMs=10000 }) {
  let current=null, snapshot=null, updatedAt=null, disposed=false
  function publish(busy,error) { if(!disposed)change({snapshot,updatedAt,busy,error}) }
  async function refresh() {
    if(disposed || current)return false
    const op=new AbortController()
    current=op
    publish(true,null)
    const timer=setTimeout(()=>op.abort(),timeoutMs)
    try {
      const r=await fetcher('/api/usage/detail',{method:'GET',credentials:'same-origin',mode:'same-origin',cache:'no-store',redirect:'error',signal:op.signal})
      if(!r.ok)throw Error('Service unavailable')
      const next=readUsage(await r.json())
      if(disposed || current!==op)return false
      if(op.signal.aborted)throw Error('Timed out')
      snapshot=next;updatedAt=now();publish(false,null)
      return true
    } catch {
      if(current===op)publish(false,op.signal.aborted?'统计请求超时':'统计暂不可用')
      return false
    } finally {
      clearTimeout(timer)
      if(current===op)current=null
    }
  }
  function dispose() { disposed=true;current?.abort();current=null }
  return {refresh,dispose}
}
