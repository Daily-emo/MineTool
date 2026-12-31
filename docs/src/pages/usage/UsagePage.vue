<template>
  <div class="usage-shell">
    <div class="usage-wallpaper" aria-hidden="true"></div>
    <SiteNavigation>
      <a class="nav-link" href="/">回到主页</a>
    </SiteNavigation>
    <main class="usage-main" aria-labelledby="usage-title">
      <header class="usage-heading">
        <div class="heading-title">
          <UsageCat class="mascot" />
          <div>
            <h1 id="usage-title">网站访问统计</h1>
            <div class="date-line" title="统计日期按北京时间计算">
              <UsageIcon name="calendar" />
              <template v-if="snapshot">
                <time :datetime="snapshot.range.start">{{ snapshot.range.start }}</time>
                <template v-if="state.days !== 1">至 <time :datetime="snapshot.range.end">{{ snapshot.range.end }}</time></template>
              </template>
              <span v-else>{{ periodLabel(state.days) }}</span>
              <span class="timezone">北京时间</span>
            </div>
          </div>
        </div>
        <div class="usage-controls">
          <div class="usage-periods" role="group" aria-label="统计周期">
            <button v-for="days in periods" :key="days" type="button" :data-days="days"
              :aria-pressed="state.days === days" @click="selectPeriod(days)">{{ periodLabel(days) }}</button>
          </div>
          <button class="refresh" type="button" :disabled="state.busy" aria-label="刷新统计" title="刷新统计" @click="refresh()">
            <UsageIcon name="refresh" />
          </button>
        </div>
      </header>

      <p v-if="state.error" class="usage-error" role="alert">
        <UsageIcon name="info" />{{ state.error }}{{ snapshot ? '，当前显示该周期上次获取的数据。' : '，请稍后重试。' }}
      </p>
      <div class="usage-metrics">
        <article v-for="item in metrics" :key="item.key" class="metric" :class="'metric-'+item.key">
          <span class="metric-icon"><UsageIcon :name="item.key" /></span>
          <div>
            <h2>{{ item.label }}</h2>
            <strong :class="{ compact: item.value >= 10000, long: item.value >= 1000000 }">{{ snapshot ? formatted(item.value) : '—' }}</strong>
          </div>
        </article>
      </div>

      <div class="usage-charts">
        <section class="panel request-panel">
          <div class="panel-heading">
            <h2><UsageIcon name="bars" />请求分布</h2>
            <div class="legend"><span>未拦截</span><span>已拦截</span></div>
          </div>
          <div v-if="snapshot?.requests" class="request-list">
            <div v-for="row in requests" :key="row.key" class="request-row">
              <div class="row-label">
                <span>{{ row.label }}</span>
                <span v-if="row.blocked" class="blocked-label">拦截 {{ formatted(row.blocked) }}</span>
                <b>{{ formatted(row.requests) }}</b>
                <span class="ratio">{{ percentText(row.requests,snapshot.requests) }}</span>
              </div>
              <div class="track" aria-hidden="true">
                <div class="bar" :style="{width: percent(row.requests,snapshot.requests)+'%'}">
                  <i :style="{width: percent(row.blocked,row.requests)+'%'}"></i>
                </div>
              </div>
            </div>
          </div>
          <p v-else class="empty">{{ snapshot ? '所选周期暂无请求' : placeholder }}</p>
        </section>

        <section class="panel block-panel">
          <div class="panel-heading">
            <h2><UsageIcon name="shield" />拦截概况</h2>
            <span v-if="snapshot" class="total">共 {{ formatted(snapshot.blocked) }} 次</span>
          </div>
          <div class="block-overview">
            <div class="donut">
              <svg viewBox="0 0 120 120" aria-hidden="true">
                <circle cx="60" cy="60" r="52" :stroke="snapshot?.requests ? 'var(--pass)' : 'var(--track)'" />
                <circle v-if="snapshot?.blocked" cx="60" cy="60" r="52" pathLength="100" stroke="var(--block)"
                  :stroke-dasharray="percent(snapshot.blocked,snapshot.requests)+' 100'" transform="rotate(-90 60 60)" />
              </svg>
              <strong>{{ snapshot?.requests ? percentText(snapshot.blocked,snapshot.requests) : '—' }}</strong>
              <span>拦截率</span>
            </div>
            <div class="reasons">
              <h3>{{ hits.length > 3 ? '主要拦截原因' : '拦截原因' }}</h3>
              <div v-if="snapshot?.blocked" class="reason-list">
                <div v-for="row in topReasons" :key="row.key">
                  <div class="row-label"><span>{{ row.label }}</span><b>{{ formatted(row.count) }}</b></div>
                  <div class="track" aria-hidden="true"><i :style="{width:percent(row.count,snapshot.blocked)+'%'}"></i></div>
                </div>
              </div>
              <p v-else class="empty">{{ snapshot ? '所选周期暂无拦截' : placeholder }}</p>
            </div>
          </div>
          <button v-if="snapshot" class="reason-toggle" type="button" :aria-expanded="showReasons"
            aria-controls="reason-breakdown" @click="showReasons = !showReasons">
            {{ showReasons ? '收起明细' : '全部拦截原因' }}
            <span>{{ hits.length }} / {{ reasons.length }} 类有记录</span><UsageIcon name="chevron" />
          </button>
        </section>
      </div>

      <section v-if="snapshot" v-show="showReasons" id="reason-breakdown" class="panel breakdown" aria-label="拦截原因明细">
        <div v-for="row in reasons" :key="row.key" class="row-label">
          <span>{{ row.label }}</span><b>{{ formatted(row.count) }}</b>
          <span class="ratio">{{ snapshot.blocked ? percentText(row.count,snapshot.blocked) : '—' }}</span>
        </div>
      </section>

      <section v-if="assessment" class="risk" :data-tone="assessment.tone" aria-label="访问风险评估">
        <UsageIcon :name="assessment.tone === 'low' ? 'passed' : assessment.tone === 'neutral' ? 'info' : 'alert'" />
        <div>
          <h2>访问风险评估 <strong>{{ assessment.label }}</strong></h2>
          <p>{{ assessment.text }}</p>
        </div>
      </section>

      <footer>
        <div class="usage-status" role="status" :class="{warning:state.error}">
          <span v-if="state.error">{{ snapshot ? '上次更新于 '+fetchedTime : '更新失败' }}</span>
          <span v-else-if="state.busy">{{ snapshot ? '正在更新' : '正在获取统计…' }}</span>
          <span v-else>{{ fetchedTime }} 更新 · 每 30 秒刷新</span>
        </div>
        <details class="notes">
          <summary><UsageIcon name="info" />统计说明<UsageIcon name="chevron" /></summary>
          <ul>
            <li>按北京时间统计，所选周期包含今天。统计页和统计接口查询不计数，页面加载的静态资源仍计入。</li>
            <li>卡片下载按票据去重。更新直链从文件开头成功传输时计一次，续传不重复计数。下载次数无法反映传输是否完成。</li>
            <li>拦截原因的占比按全部拦截次数计算。正常请求也可能触发规则，风险评估仅供参考。</li>
            <li v-if="snapshot && (snapshot.unclassified.requests || snapshot.unclassifiedBlocked)">早期缺少分类的记录单列为未分类，无从推断具体访问行为。</li>
            <li>数据仅包含到达站点 Worker 且已写入数据库的请求，Cloudflare WAF 提前拦截的请求不计入。此页仅展示汇总数据。</li>
          </ul>
        </details>
      </footer>
    </main>
  </div>
</template>

<script setup>
import { computed, shallowRef, onMounted, onBeforeUnmount } from 'vue'
import UsageCat from './UsageCat.vue'
import UsageIcon from './UsageIcon.vue'
import SiteNavigation from '../../components/SiteNavigation.vue'
import { periods, periodLabel, percent, requestRows, reasonRows, riskSummary, usageLoader } from './usage-view.mjs'
const state = shallowRef({days:1,snapshot:null,updatedAt:null,busy:true,error:null})
const showReasons = shallowRef(false)
const snapshot = computed(()=>state.value.snapshot)
const numberFormat = new Intl.NumberFormat('zh-CN')
const formatted = number => numberFormat.format(number)
const percentText = (number,total) => {
  const p=percent(number,total)
  if (p > 0 && p < 0.1) return '<0.1%'
  if (p > 99.9 && p < 100) return '>99.9%'
  return p.toFixed(1).replace(/\.0$/,'')+'%'
}
const fetchedTime=computed(()=>state.value.updatedAt===null?'—':new Intl.DateTimeFormat('zh-CN',{
  timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'
}).format(state.value.updatedAt))
const placeholder = computed(() => state.value.error ? '暂时无法获取数据' : '正在加载…')
const metrics = computed(() => {
  const s = snapshot.value
  return [
    { key: 'requests', label: '总请求', value: s?.requests },
    { key: 'passed', label: '未拦截', value: s && s.requests - s.blocked },
    { key: 'blocked', label: '已拦截', value: s?.blocked },
    { key: 'downloads', label: '下载次数', value: s?.downloads }
  ]
})
const requests = computed(() => snapshot.value
  ? requestRows(snapshot.value).sort((a,b) => b.requests - a.requests)
  : [])
const reasons = computed(() => snapshot.value ? reasonRows(snapshot.value) : [])
const hits = computed(() => reasons.value.filter(row => row.count > 0))
const topReasons = computed(() => hits.value.slice(0,3))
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
  --ink:#32304e;
  --muted:#696681;
  --accent:#7055c4;
  --pass:#9180e5;
  --block:#ef829f;
  --track:#efedf6;
  --line:#eae7f2;
  min-height:100vh;
  color:var(--ink);
  font:14px/1.5 system-ui,-apple-system,"Microsoft YaHei","PingFang SC",sans-serif;
  font-variant-numeric:tabular-nums;
  padding:80px 20px 30px;
}
:global(body:has(.usage-shell)){min-width:0}
.usage-shell,.usage-shell *{box-sizing:border-box}
.usage-wallpaper {
  position:fixed;inset:0;pointer-events:none;
  background:#dbe9f8 var(--site-background) center/cover no-repeat;
}
.usage-main {
  position:relative;max-width:1100px;margin:auto;padding:24px 28px 16px;
  border:1px solid #ffffffed;border-radius:28px;
  background:linear-gradient(120deg,#faf8fff2,#fff7fbe3 54%,#f6f4ffe8);
  box-shadow:0 16px 58px #49346224;
  -webkit-backdrop-filter:blur(21px);backdrop-filter:blur(21px);
}
h1,h2,h3,p{margin:0}
button,summary{cursor:pointer;font:inherit;color:inherit}
button:focus-visible,summary:focus-visible{outline:3px solid #8062cb;outline-offset:3px}
button{border:none;background:none}
.usage-heading,.heading-title,.date-line,.usage-controls,.usage-periods,.refresh,.metric,.metric-icon,
.panel-heading,h2,.legend,.legend span,.row-label,.block-overview,.risk,summary,.usage-status,.usage-error {
  display:flex;align-items:center;
}
.usage-heading,.panel-heading{justify-content:space-between;gap:12px}
.usage-heading{margin-bottom:21px}
.heading-title{gap:14px}
.mascot{width:94px;flex:none}
h1{font-size:28px;font-weight:750;line-height:1.35;letter-spacing:.025em}
.date-line{margin-top:6px;gap:6px;color:var(--muted);font-size:13px;flex-wrap:wrap}
.date-line svg{font-size:16px}
.timezone{margin-left:3px;padding-left:9px;border-left:1px solid #ccc7dc;line-height:1}
.usage-controls{gap:10px}
.usage-periods,.refresh{background:#ffffffd9;border:1px solid white;box-shadow:0 2px 9px #4e3b810b;border-radius:14px}
.usage-periods{padding:4px;gap:2px}
.usage-periods button {
  padding:0 14px;height:36px;white-space:nowrap;color:#625d7a;
  font-weight:550;font-size:13px;border-radius:10px;transition:background .15s;
}
.usage-periods button:hover,.refresh:hover{background:#f1ecff;color:var(--accent)}
.usage-periods button[aria-pressed=true] {
  background:linear-gradient(110deg,#765bcc,#8356c3);box-shadow:0 3px 9px #7951d134;color:white;
}
.refresh{width:46px;height:46px;justify-content:center;font-size:20px;color:var(--accent)}
.refresh:disabled{opacity:.65;cursor:default}
@media(prefers-reduced-motion:no-preference){.refresh:disabled svg{animation:rotate 1s linear infinite}}
@keyframes rotate{to{transform:rotate(360deg)}}
.usage-error{gap:8px;color:#973d56;padding:10px 14px;background:#ffe8ef;border-radius:12px;margin-bottom:14px}
.usage-error svg{flex:none;font-size:18px}

.usage-metrics,.usage-charts{display:grid;gap:16px;margin-bottom:16px}
.usage-metrics{grid-template-columns:repeat(4,minmax(0,1fr))}
.metric,.panel{border:1px solid white;border-radius:20px;box-shadow:0 3px 14px #50427d07}
.metric {
  gap:16px;min-width:0;padding:19px 20px;background:linear-gradient(115deg,#fffffffa,var(--tint));
}
.metric-passed{--color:#785acf;--tint:#f1ecff;--tile:#eae3ff}
.metric-downloads{--color:#238d80;--tint:#e3f8f4;--tile:#d2f3ec}
.metric-blocked{--color:#ce5178;--tint:#ffeaf1;--tile:#ffdeea}
.metric-requests{--color:#477dd9;--tint:#e9f1ff;--tile:#dceaff}
.metric-icon{justify-content:center;width:48px;height:48px;flex:none;border-radius:15px;color:var(--color);background:var(--tile);font-size:25px}
.metric div{min-width:0;flex:1;container-type:inline-size}
.metric h2{font-size:13px;color:#5e5976;font-weight:550}
.metric strong{display:block;margin-top:2px;font-size:32px;letter-spacing:-.025em;line-height:1.2;font-weight:700;overflow-wrap:anywhere}
.metric strong.compact{font-size:clamp(16px,24cqi,30px)}
.metric strong.long{font-size:clamp(13px,16cqi,25px)}
.usage-charts{grid-template-columns:1.12fr 1fr}
.panel{min-width:0;min-height:314px;padding:22px 24px;background:#ffffffed;display:flex;flex-direction:column}
.panel-heading{margin-bottom:20px}
h2{font-size:17px;line-height:1.45;gap:8px;font-weight:650}
.panel-heading svg{font-size:20px;color:var(--accent)}
.legend,.total,.ratio,.donut span,.reason-toggle span{font-size:12px;color:var(--muted)}
.legend{gap:14px}
.legend span{gap:6px}
.legend span::before,.usage-status::before{content:"";width:8px;height:8px;flex:none;background:var(--pass);border-radius:50%}
.legend span+span::before{background:var(--block)}
.request-list,.reason-list{display:grid;gap:15px}
.request-list{flex:1;align-content:space-between}
.row-label{gap:8px;font-size:13px;line-height:20px;flex-wrap:wrap}
.row-label b{font-size:14px;font-weight:650;margin-left:auto;overflow-wrap:anywhere}
.ratio{min-width:48px;text-align:right}
.blocked-label{font-size:11px;color:#b24568;background:#fff0f5;border-radius:6px;padding:0 6px}
.track{margin-top:6px;height:8px;border-radius:8px;background:var(--track);overflow:hidden}
.track i,.bar{display:block;height:100%;background:var(--block);border-radius:inherit}
.bar{display:flex;justify-content:flex-end;background:var(--pass);overflow:hidden}
.bar i{border-radius:0}
.block-overview{gap:clamp(20px,3vw,42px);flex:1;padding:0 4px}
.donut{position:relative;flex:none;width:min(43%,164px);aspect-ratio:1;display:grid;place-content:center;text-align:center;gap:2px}
.donut svg{position:absolute;width:100%;height:100%;inset:0;fill:none;stroke-width:13}
.donut strong{font-size:clamp(22px,2.1vw,29px);letter-spacing:-.04em;line-height:1.25;font-weight:700}
.reasons{flex:1;min-width:0}
.reasons h3{font-size:13px;font-weight:600;color:var(--muted);margin-bottom:13px}
.reason-list{gap:11px}
.reason-list .track{height:6px}
.empty{font-size:13px;color:var(--muted);flex:1;display:grid;place-content:center}
.reasons .empty{display:block}
summary{list-style:none;font-size:13px;font-weight:500;gap:6px}
summary::-webkit-details-marker{display:none}
summary svg{font-size:16px}
summary:hover{color:var(--accent)}
details[open] summary svg:last-child{transform:rotate(180deg)}
.reason-toggle{display:flex;align-items:center;gap:6px;margin-top:18px;padding:14px 0 0;border-top:1px solid var(--line);font-size:13px;color:var(--accent);font-weight:550}
.reason-toggle span{margin-left:auto}
.reason-toggle svg{font-size:16px}
.reason-toggle[aria-expanded=true] svg{transform:rotate(180deg)}
.reason-toggle:hover{color:#4d3596}
.breakdown{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px 30px;min-height:auto;margin-bottom:16px}
.risk{gap:14px;border-radius:17px;padding:15px 21px;background:var(--bg,#efecff);color:var(--tone,#6750a2);border:1px solid #fff9}
.risk[data-tone=low]{--bg:#e4f8f0;--tone:#227560}
.risk[data-tone=watch]{--bg:#fff4df;--tone:#92571a}
.risk[data-tone=high]{--bg:#ffebef;--tone:#a03556}
.risk>svg{font-size:26px;flex:none}
.risk h2{font-size:14px;gap:10px;flex-wrap:wrap}
.risk strong{background:#ffffffbf;border-radius:8px;padding:3px 9px;font-size:12px;font-weight:600}
.risk p{font-size:13px;margin-top:3px;color:#554f65}
footer{position:relative;margin-top:14px;color:var(--muted);font-size:12px}
.usage-status{position:absolute;top:0;left:4px;gap:8px;min-height:28px}
.usage-status::before{background:#39b396;box-shadow:0 0 0 3px #43bb991c}
.usage-status.warning::before{background:#da8653}
.notes summary{width:fit-content;margin-left:auto;min-height:28px;font-size:12px}
.notes ul{padding-left:18px;list-style:disc;line-height:1.9;margin:10px 0 0}
@media(min-width:891px) and (max-height:810px){
  .usage-shell{padding-top:68px;padding-bottom:18px}
  .usage-main{padding-top:16px;padding-bottom:10px}
  .mascot{width:80px}
  .usage-heading{margin-bottom:14px}
  .metric{padding-block:14px}
  .request-list{gap:11px}
  .panel{padding-block:18px}
  .panel-heading{margin-bottom:15px}
  .risk{padding-block:12px}
  footer{margin-top:8px}
}
@media(max-width:1040px){
  .usage-main{padding:20px 20px 14px}
  .metric{padding:18px 14px;gap:12px}
  .usage-periods button{padding:0 10px}
  .mascot{width:76px}
  .heading-title{gap:10px}
  .panel{padding:19px}
  .block-overview{gap:18px;padding:0}
  .date-line{font-size:12px;gap:4px}
  .usage-charts{grid-template-columns:1fr 1fr}
}
@media(max-width:890px){
  .usage-shell{padding:68px 14px 22px}
  .usage-heading{flex-wrap:wrap;gap:16px}
  .usage-controls{width:100%}
  .usage-periods{flex:1;display:grid;grid-template-columns:repeat(5,minmax(0,1fr))}
  .usage-periods button{padding:0}
  .usage-metrics,.usage-charts{gap:12px;margin-bottom:12px}
  .metric-icon{width:36px;height:36px;font-size:21px;border-radius:12px}
  .metric strong{font-size:27px}
  .usage-charts{grid-template-columns:1fr}
  .panel{min-height:0}
  .breakdown{grid-template-columns:repeat(2,minmax(0,1fr));margin-bottom:12px}
  .panel-heading{margin-bottom:16px}
  .block-overview{justify-content:center;gap:8%}
  .reasons{max-width:300px}
  .empty{min-height:80px}
  .reasons .empty{min-height:0}
}
@media(max-width:660px){
  .usage-shell{padding:64px 10px 16px}
  .usage-main{padding:16px 12px 10px;border-radius:22px}
  h1{font-size:23px}
  .mascot{width:66px}
  .usage-heading{margin-bottom:12px;gap:12px}
  .usage-controls{gap:6px}
  .usage-periods{padding:3px;gap:1px}
  .usage-periods button{font-size:12px;height:36px}
  .refresh{width:42px;height:42px}
  .usage-metrics{grid-template-columns:repeat(2,minmax(0,1fr))}
  .usage-metrics,.usage-charts{gap:10px;margin-bottom:10px}
  .metric,.panel{border-radius:16px}
  .metric{padding:12px;gap:10px}
  .metric h2{font-size:12px}
  .metric strong{font-size:24px}
  .panel{padding:16px}
  h2{font-size:16px}
  .request-list{gap:12px}
  .breakdown{grid-template-columns:1fr;margin-bottom:10px;gap:10px}
  .block-overview{gap:6%}
  .donut{width:min(40%,142px)}
  .reason-list .row-label{gap:4px}
  .risk{padding:14px;align-items:flex-start;gap:9px}
  .risk>svg{font-size:21px}
  .risk p{font-size:12px;margin-top:5px}
  footer{margin-top:8px}
}
@media(max-width:450px){
  .date-line{font-size:11px}
  .date-line:has(time+time) svg{display:none}
  .date-line{gap:3px}
  .timezone{padding-left:5px;margin-left:2px}
  .donut strong{font-size:20px}
}
@media(max-width:365px){
  .mascot{width:50px}
  .usage-periods button{font-size:11.5px}
  .usage-periods{grid-template-columns:.85fr 1fr 1fr 1.1fr 1.1fr}
  .date-line:has(time+time) .timezone{display:none}
  .metric{gap:6px;padding:10px}
  .metric-icon{width:30px;height:30px;font-size:18px}
  .panel{padding:13px}
  .donut strong{font-size:17px}
  .legend{gap:8px}
  .usage-status,.notes summary{font-size:11px}
  .usage-status{position:static}
  .notes summary{margin-left:0}
}
</style>
