<template>
  <div class="usage-shell">
    <div class="usage-wallpaper" aria-hidden="true"></div>
    <SiteNavigation>
      <a class="nav-link" href="/">回到主页</a>
    </SiteNavigation>
    <main class="usage-main">
      <section class="usage-glass" aria-labelledby="usage-title">
        <header class="usage-heading">
          <div>
            <h1 id="usage-title">网站访问统计</h1>
            <p>{{ state.days === 1 ? '今日数据' : periodLabel(state.days) + ' · 含今天' }} · 北京时间</p>
          </div>
          <button class="usage-refresh" type="button" :disabled="state.busy" @click="refresh()">
            <svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 7a7.5 7.5 0 0 1 12-1l2 3M4 15l2 3a7.5 7.5 0 0 0 12-1"/></svg>
            {{ state.busy ? '刷新中' : '刷新' }}
          </button>
        </header>

        <div class="usage-controls">
          <div class="usage-periods" role="group" aria-label="统计周期">
            <button v-for="days in periods" :key="days" type="button" :data-days="days"
              :aria-pressed="state.days===days" :class="{ 'is-selected': state.days===days }"
              @click="selectPeriod(days)">{{ periodLabel(days) }}</button>
          </div>
          <div class="usage-status" :class="{ 'status-warning': state.error }" role="status" aria-live="polite">
            <span class="status-dot" aria-hidden="true"></span>
            <span v-if="state.error">{{ state.error }}{{ snapshot ? ' · 以下为该周期上次获取的数据' : ' · 请稍后重试' }}</span>
            <span v-else-if="!snapshot">正在获取统计…</span>
            <span v-else>{{ state.busy ? '正在更新' : '每 30 秒更新' }} · 获取于 {{ fetchedTime }}</span>
          </div>
        </div>

        <div class="usage-metrics">
          <article v-for="item in metrics" :key="item.key" class="metric" :class="'metric-'+item.key">
            <span>{{ item.label }}</span>
            <strong>{{ item.value }}</strong>
            <small v-if="item.range" class="metric-range"><span>{{ item.range.start }}</span> <span>至 {{ item.range.end }}</span></small>
            <small v-else>{{ item.note }}</small>
          </article>
        </div>

        <div class="usage-charts">
          <section class="usage-panel request-panel">
            <div class="panel-title"><h2>请求类型</h2><span v-if="snapshot">{{ formatted(snapshot.requests) }} 次</span></div>
            <template v-if="snapshot && snapshot.requests">
              <div class="chart-legend"><span><i class="swatch blue"></i>未拦截</span><span><i class="swatch red"></i>已拦截</span></div>
              <div v-for="row in requests" :key="row.key" class="type-row">
                <div class="row-header">
                  <span class="type-label">{{ row.label }}<small v-if="row.blocked"> · 拦截 {{ formatted(row.blocked) }}</small></span>
                  <span class="row-count"><b>{{ formatted(row.requests) }}</b><small>{{ percentText(row.requests,snapshot.requests) }}</small></span>
                </div>
                <div class="type-track" aria-hidden="true">
                  <div class="segment-row" :style="{ width: percent(row.requests,snapshot.requests)+'%' }">
                    <i class="segment-pass" :style="{ width: percent(row.requests-row.blocked,row.requests)+'%' }"></i>
                    <i class="segment-block" :style="{ width: percent(row.blocked,row.requests)+'%' }"></i>
                  </div>
                </div>
              </div>
            </template>
            <div v-else class="chart-empty">{{ snapshot ? '所选周期暂无请求记录' : '等待统计数据' }}</div>
          </section>

          <section class="usage-panel result-panel">
            <div class="panel-title"><h2>拦截概况</h2></div>
            <template v-if="snapshot && snapshot.requests">
              <div class="donut-layout">
                <div class="donut" :style="{ '--blocked-share': percent(snapshot.blocked,snapshot.requests)+'%' }" aria-hidden="true">
                  <div class="donut-center"><strong>{{ percentText(snapshot.blocked,snapshot.requests) }}</strong><small>拦截率</small></div>
                </div>
                <div class="donut-legend">
                  <div><span><i class="swatch blue"></i>未拦截</span><b>{{ formatted(snapshot.requests-snapshot.blocked) }}</b></div>
                  <div><span><i class="swatch red"></i>已拦截</span><b>{{ formatted(snapshot.blocked) }}</b></div>
                  <p class="screen-reader">拦截率 {{ percentText(snapshot.blocked,snapshot.requests) }}</p>
                </div>
              </div>
            </template>
            <div v-else class="chart-empty short-empty">{{ snapshot ? '暂无请求样本' : '等待统计数据' }}</div>

            <div v-if="assessment" class="risk-box" :data-tone="assessment.tone">
              <span class="risk-title">访问风险评估</span>
              <strong><i class="risk-dot"></i>{{ assessment.label }}</strong>
              <p>{{ assessment.text }}</p>
              <small>规则命中可能来自正常客户端，仅作风险参考，不等同于认定恶意访问。</small>
            </div>
          </section>
        </div>

        <section class="usage-panel reason-panel">
          <div class="panel-title"><h2>拦截原因</h2><span v-if="snapshot">{{ formatted(snapshot.blocked) }} 次</span></div>
          <div v-if="snapshot && snapshot.blocked" class="reason-rows">
            <div v-for="row in reasons" :key="row.key" class="reason-row">
              <div class="row-header"><span>{{ row.label }}</span><b>{{ formatted(row.count) }}</b></div>
              <div class="reason-track" aria-hidden="true"><i :style="{ width: percent(row.count,snapshot.blocked)+'%' }"></i></div>
            </div>
          </div>
          <div v-else class="chart-empty reason-empty">{{ snapshot ? '所选周期暂无拦截记录' : '等待统计数据' }}</div>
        </section>

        <footer class="usage-footer">
          <span>下载次数为票据去重后的成功传输开始次数，不是下载网络请求数，也不代表传输已完成。</span>
          <span v-if="snapshot && (snapshot.unclassified.requests || snapshot.unclassifiedBlocked)">早期统计缺少分类的信息单列为未分类，不用于推断具体访问行为。</span>
          <span>统计仅包含到达站点 Worker 的已落库请求，不含 Cloudflare WAF 提前拦截；不提供个人访问记录。 统计页及统计接口查询不计数，页面加载的静态资源仍计入。</span>
        </footer>
      </section>
    </main>
  </div>
</template>

<script setup>
import { computed, shallowRef, onMounted, onBeforeUnmount } from 'vue'
import SiteNavigation from './SiteNavigation.vue'
import { periods, periodLabel, percent, requestRows, reasonRows, riskSummary, usageLoader } from './usage-view.mjs'
const state = shallowRef({days:1,snapshot:null,updatedAt:null,busy:true,error:null})
const snapshot = computed(()=>state.value.snapshot)
const numberFormat = new Intl.NumberFormat('zh-CN')
const formatted = number => numberFormat.format(number)
const percentText = (number,total) => {
  const p=percent(number,total)
  return p>0 && p<0.1 ? '<0.1%' : p.toFixed(1).replace(/\.0$/,'')+'%'
}
const fetchedTime=computed(()=>state.value.updatedAt===null?'—':new Intl.DateTimeFormat('zh-CN',{
  timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
}).format(state.value.updatedAt))
const metrics=computed(()=>{
  const s=snapshot.value
  return [
    {
      key:'date',label:state.value.days===1?'统计日期':'统计范围',
      value:s?(s.range.days===1?s.date:periodLabel(s.range.days)):'—',
      range:s&&s.range.days!==1?s.range:null,note:'北京时间'
    },
    {key:'requests',label:'请求次数',value:s?formatted(s.requests):'—',note:'经过统计的站点请求'},
    {key:'blocked',label:'拦截次数',value:s?formatted(s.blocked):'—',note:'命中拦截规则'},
    {key:'downloads',label:'下载次数',value:s?formatted(s.downloads):'—',note:'票据去重'}
  ]
})
const requests=computed(()=>snapshot.value?requestRows(snapshot.value):[])
const reasons=computed(()=>snapshot.value?reasonRows(snapshot.value):[])
const assessment=computed(()=>snapshot.value?riskSummary(snapshot.value):null)

let loader=null, timer=null, mounted=false, active=null
const stopTimer=()=>{clearTimeout(timer);timer=null}
const refresh=async(days=state.value.days)=>{
  if(!mounted || !loader || document.hidden || active?.days===days)return
  const task={days};active=task;stopTimer()
  try { await loader.refresh(days) } finally {
    if(active===task){
      active=null
      if(mounted && !document.hidden){stopTimer();timer=setTimeout(()=>refresh(),30000)}
    }
  }
}
const selectPeriod=days=>{if(days!==state.value.days)void refresh(days)}
const visibility=()=>{
  if(document.hidden)stopTimer()
  else if(!active)void refresh()
}
onMounted(()=>{
  mounted=true
  loader=usageLoader({fetcher:(...args)=>fetch(...args),change:next=>{state.value=next}})
  document.addEventListener('visibilitychange',visibility)
  void refresh()
})
onBeforeUnmount(()=>{
  mounted=false;active=null;stopTimer();loader?.dispose()
  document.removeEventListener('visibilitychange',visibility)
})
</script>

<style scoped>
.usage-shell {
  min-height:100vh;
  line-height:1.45;
  font-family:system-ui,-apple-system,BlinkMacSystemFont,"Microsoft YaHei","PingFang SC",sans-serif;
  font-feature-settings:"tnum";
  color:#243b52;
}
:global(body:has(.usage-shell)){min-width:0}
.usage-shell,.usage-shell *{box-sizing:border-box}
.usage-wallpaper{
  position:fixed;inset:0;z-index:0;pointer-events:none;
  background:#dbe9f8 var(--site-background) center/cover no-repeat;
}
.usage-main{
  position:relative;z-index:1;max-width:1200px;margin:0 auto;padding:76px 20px 28px;
}
.usage-glass{
  border:1px solid rgba(255,255,255,.72);
  border-radius:25px;
  background-color:rgba(242,248,254,.65);
  -webkit-backdrop-filter:blur(17px) saturate(120%);
  backdrop-filter:blur(17px) saturate(120%);
  box-shadow:0 18px 48px rgba(27,54,83,.14);
  padding:26px;
}
.usage-heading,.panel-title,.row-header{
  display:flex;justify-content:space-between;align-items:center;gap:14px;
}
.usage-heading h1{margin:3px 0 0;font-size:30px;font-weight:650;line-height:1.3;color:#203c59}
.usage-heading p{margin:5px 0 0;font-size:13px;color:#58748e}
.usage-refresh{
  display:inline-flex;align-items:center;justify-content:center;gap:7px;white-space:nowrap;
  min-width:86px;min-height:42px;padding:7px 16px;border:1px solid rgba(82,125,169,.21);
  border-radius:13px;background:rgba(255,255,255,.66);color:#275b8f;
  font-family:inherit;font-size:14px;cursor:pointer;
}
.usage-refresh:focus-visible{outline:2px solid #2c7bca;outline-offset:3px}
.usage-refresh:disabled{cursor:default;color:#526f8a}
.usage-controls{display:flex;align-items:center;justify-content:space-between;gap:10px;margin:14px 0 15px}
.usage-periods{
  display:inline-flex;align-items:center;gap:3px;padding:3px;border-radius:12px;
  background:rgba(255,255,255,.40);border:1px solid rgba(255,255,255,.72)
}
.usage-periods>button{
  font:inherit;font-size:13px;color:#466b8b;white-space:nowrap;
  min-height:34px;padding:5px 15px;border:1px solid transparent;border-radius:8px;
  cursor:pointer;background:transparent;transition:background-color .16s ease,color .16s ease
}
.usage-periods>button.is-selected{
  color:#225888;background:rgba(255,255,255,.89);font-weight:650;
  border-color:rgba(87,128,164,.12);box-shadow:0 1px 4px rgba(41,78,108,.12)
}
.usage-periods>button:focus-visible{outline:2px solid #2c7bca;outline-offset:1px}
.usage-status{
  font-size:12px;color:#56728a;display:flex;align-items:center;gap:7px;
  margin:0;min-height:18px;
}
.status-dot,.risk-dot,.swatch{width:8px;height:8px;border-radius:50%;display:inline-block;flex:0 0 auto}
.status-dot{background:#5a9c82}
.status-warning,.status-warning .status-dot{color:#83582d}
.status-warning .status-dot{background:#c18b49}
.usage-metrics{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:12px;margin:0 0 13px}
.metric,.usage-panel{
  background:rgba(255,255,255,.49);border:1px solid rgba(255,255,255,.7);
  border-radius:17px;min-width:0;padding:16px 18px;
}
.metric{min-height:106px;display:flex;flex-direction:column;justify-content:center;gap:5px}
.metric>span{font-size:13px;color:#516e89;font-weight:550}
.metric>strong{font-size:30px;line-height:1.25;font-weight:650;color:#224a73;letter-spacing:-.025em;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
.metric-date>strong{font-size:24px;letter-spacing:-.02em}
.metric-blocked>strong{color:#b05255}
.metric>small{font-size:11px;line-height:1.4;color:#59748e;overflow-wrap:anywhere}
.metric-range>span{display:inline-block;white-space:nowrap}
.usage-charts{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr);gap:13px;margin-bottom:13px}
.usage-panel{padding:18px 20px}
.panel-title{min-height:28px;margin-bottom:15px;align-items:baseline}
.panel-title>h2{font-size:16px;line-height:1.45;font-weight:650;color:#243f59;margin:0}
.panel-title>span{font-size:12px;color:#526e88;font-weight:550}
.chart-legend{display:flex;gap:15px;color:#527089;font-size:12px;margin:-7px 0 11px}
.chart-legend>span,.donut-legend span{display:inline-flex;align-items:center;gap:6px}
.blue{background:#73a9d9}.red{background:#cb7778}
.type-row{margin-top:14px}
.type-label{min-width:0;overflow-wrap:anywhere}
.type-label small{font-size:11px;color:#945052;white-space:nowrap}
.row-header{font-size:13px;line-height:1.45;margin-bottom:6px;align-items:baseline}
.row-header b,.row-count{font-variant-numeric:tabular-nums}
.row-count{display:flex;align-items:baseline;justify-content:flex-end;gap:8px;text-align:right;flex-wrap:wrap}
.row-count small{color:#607b93;font-size:11px;min-width:36px;text-align:right}
.type-track,.reason-track{height:9px;border-radius:7px;background:rgba(107,143,173,.16);overflow:hidden}
.segment-row{height:100%;display:flex;border-radius:7px;overflow:hidden}
.segment-row i{height:100%;display:block}
.segment-pass{background:#73a9d9}.segment-block{background:#cb7778}
.donut-layout{display:flex;align-items:center;gap:20px;margin:14px 0 17px}
.donut{
  position:relative;flex:0 0 auto;width:135px;height:135px;padding:15px;border-radius:50%;
  background:conic-gradient(#cb7778 0 var(--blocked-share),#73a9d9 var(--blocked-share) 100%);
}
.donut-center{
  background:#eaf3fa;border-radius:50%;width:100%;height:100%;
  display:flex;flex-direction:column;justify-content:center;align-items:center;gap:2px;
}
.donut-center strong{font-size:25px;line-height:1.1;font-weight:650;color:#294c6e;letter-spacing:-.025em;}
.donut-center small{font-size:12px;color:#58728a;}
.donut-legend{flex:1;min-width:0;display:grid;gap:10px;font-size:12px}
.donut-legend>div{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:6px;color:#506e88}
.donut-legend b{color:#264e73;font-size:15px;font-weight:650;overflow-wrap:anywhere}
.risk-box{padding:13px 14px;border-radius:12px;background:rgba(105,143,175,.11);border:1px solid rgba(105,143,175,.12);color:#4f6e88}
.risk-title{display:block;font-size:11px;margin-bottom:5px;font-weight:600}
.risk-box>strong{display:flex;align-items:center;gap:7px;font-size:15px;font-weight:650}
.risk-dot{background:currentColor}
.risk-box p,.risk-box small{font-size:12px;line-height:1.6;margin:5px 0 0;color:#4b6074}
.risk-box small{display:block;font-size:11px;color:#63788d}
.risk-box[data-tone="low"]{background:rgba(97,161,130,.12);border-color:rgba(97,161,130,.19);color:#3b785b}
.risk-box[data-tone="watch"]{background:rgba(205,168,94,.14);border-color:rgba(205,168,94,.21);color:#936735}
.risk-box[data-tone="high"]{background:rgba(191,113,114,.13);border-color:rgba(191,113,114,.22);color:#9a4d50}
.reason-rows{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:16px 21px}
.reason-row{min-width:0}
.reason-row .row-header{gap:5px}
.reason-row .row-header>span,.reason-row .row-header>b{min-width:0;overflow-wrap:anywhere}
.reason-track{height:6px}
.reason-track i{display:block;height:100%;border-radius:6px;background:#cb7778}
.chart-empty{min-height:175px;display:flex;align-items:center;justify-content:center;font-size:13px;color:#607b94;border:1px dashed rgba(94,132,163,.24);border-radius:12px}
.short-empty{min-height:131px;margin:14px 0 17px}
.reason-empty{min-height:90px}
.usage-footer{display:grid;gap:3px;margin-top:14px;font-size:11px;line-height:1.6;color:#526f88}
.screen-reader{position:absolute;width:1px;height:1px;clip-path:inset(50%);white-space:nowrap;overflow:hidden}
@media(max-width:920px){
  .usage-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}
  .usage-charts{grid-template-columns:1fr}
  .reason-rows{grid-template-columns:repeat(2,minmax(0,1fr))}
  .donut-layout{justify-content:center}
  .donut-legend{max-width:220px}
}
@media(min-width:541px) and (max-width:680px){
  .usage-controls{flex-wrap:wrap;gap:9px}
  .usage-status{width:100%}
}
@media(max-width:540px){
  .usage-main{padding:63px 10px 16px}
  .usage-glass{padding:13px;border-radius:20px}
  .usage-heading{gap:8px}
  .usage-controls{flex-wrap:wrap;gap:9px;margin:12px 0}
  .usage-periods{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));width:100%;gap:2px;padding:3px}
  .usage-periods>button{min-width:0;min-height:44px;padding:4px 1px;font-size:12px}
  .usage-status{width:100%}
  .usage-heading h1{font-size:24px}
  .usage-heading p{font-size:11px}
  .usage-refresh{min-width:68px;min-height:44px;padding:5px 10px}
  .usage-metrics,.usage-charts{gap:8px;margin-bottom:8px}
  .metric{min-height:92px;padding:10px 11px;border-radius:13px}
  .metric>strong{font-size:23px}
  .metric-date>strong{font-size:clamp(14px,4.5vw,18px);white-space:nowrap}
  .metric>small{font-size:10px}
  .usage-panel{padding:13px;border-radius:13px}
  .panel-title>h2{font-size:15px}
  .reason-rows{grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 10px}
  .reason-row .row-header{font-size:12px}
  .type-row{margin-top:12px}
  .donut{width:116px;height:116px;padding:13px}
  .donut-center strong{font-size:22px}
  .donut-layout{gap:14px}
}
</style>
