// Public forms and navigation remain usable without scripts or modern image support.
const pages = new Map([
  ['/', 'home'], ['/index.html', 'home'], ['/sys', 'sys'], ['/sys.html', 'sys'],
  ['/usage', 'usage'], ['/usage.html', 'usage']
])

export function liteRoute(path, agent = '') {
  const route = path.replace(/\/$/, '') || '/'
  if (route === '/lite') return 'home'
  if (route === '/lite/sys') return 'sys'
  if (route === '/lite/usage') return 'usage'
  return /\b(?:MSIE\s|Trident\/|IEMobile\/)/i.test(agent) ? pages.get(route) : undefined
}

function esc(value) {
  return String(value ?? '').replaceAll('&', '&amp;').replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&#39;')
}

const style = `*{box-sizing:border-box}
body{margin:0;padding:50px 0 0;background:#f4f4fb;color:#302f4b;font:14px/1.55 "Microsoft YaHei","PingFang SC",Tahoma,Arial,sans-serif}
body{background:linear-gradient(122deg,#edf3ff 0%,#f7f5ff 46%,#fff0f5 100%) fixed}
a{color:#1a5fa8;text-decoration:none}a:hover{color:#0d3f74;text-decoration:underline}
a:focus,input:focus{outline:2px solid #886ad5;outline-offset:3px}
img{vertical-align:middle;border:0}
.site-nav{position:fixed;z-index:99;left:0;top:0;width:100%;height:50px;background:#fff;background:rgba(255,255,255,.62);box-shadow:2px 4px 4px rgba(0,0,0,.07);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.nav-inner{width:90%;max-width:1150px;height:50px;margin:auto;line-height:50px;font-size:16px;white-space:nowrap}
.nav-left{display:inline-block;color:#333;font-weight:500}.nav-left:hover{color:#333;text-decoration:none}
.nav-logo{width:19px;height:21px;vertical-align:-5px;margin-right:8px}
.nav-right{float:right}.nav-right a{display:inline-block;position:relative;margin-left:16px}
.nav-right .active{font-weight:bold}.active:after{content:"";position:absolute;bottom:0;left:0;right:0;height:3px;border-radius:2px;background:#6093cb}
#vip-badge{display:none;width:24px;height:24px}
.wrap{width:94%;max-width:940px;margin:auto;padding-top:28px}
h1{font-size:26px;margin:0;font-weight:bold;line-height:38px}
h1 .badge{display:inline-block;font-size:12px;line-height:22px;font-weight:normal;margin-left:10px;padding:0 9px;vertical-align:4px;color:#7150b9;background:#eae3fc;border-radius:12px}
p{margin:6px 0 17px;color:#605d77}.refresh{float:right;line-height:34px;padding:0 14px;background:#fff;border:1px solid #e3dfef;border-radius:10px;color:#6348ac}
.refresh:hover{background:#faf8ff;text-decoration:none}.refresh svg{margin-right:6px;vertical-align:-3px}
.list{background:#fff;border:1px solid #edeaf6;border-radius:18px;box-shadow:0 8px 30px rgba(67,48,112,.07);overflow:hidden}
.row,.labels{padding:16px 24px;overflow:hidden;zoom:1;word-wrap:break-word;border-top:1px solid #edeaf4}
.row:first-child,.labels{border-top:0}
.labels{background:#faf9fe;color:#736d86;font-size:13px;padding-top:10px;padding-bottom:10px}
.name{font-weight:bold;font-size:16px;color:#302e48}
.meta{color:#706b80;margin-top:3px;font-size:13px}
.tool{padding-top:15px;padding-bottom:15px}.tool:hover{background:#faf9ff}.enabled{cursor:pointer}
.copy{overflow:hidden;zoom:1}
.art{float:left;width:50px;height:50px;line-height:50px;margin-right:16px;overflow:hidden;text-align:center;background:#f3f4fa;border-radius:13px}
.art img{vertical-align:middle}
@supports (object-fit:cover){.art img{display:block;width:100%;height:100%;object-fit:cover;transform:scale(1.35)}.art.wide img{object-position:13% 50%;transform:scale(1.96)}}
.crown{height:22px;width:22px;margin-left:6px;vertical-align:-4px}
.col,.action{float:right;margin:0;text-align:center;line-height:50px;font-size:14px;color:#555269}
.labels .col,.labels .action{font-size:13px;line-height:22px;color:inherit}
.action{width:92px}.size{width:120px}.date{width:150px}.version{width:130px}
.tag{vertical-align:-2px;margin-right:4px;width:15px;height:15px}
.download{cursor:pointer;font:14px "Microsoft YaHei",Tahoma,Arial,sans-serif;border:1px solid #7053c2;background:#7457c9;color:white;border-radius:10px;height:36px;width:84px;padding:0;vertical-align:middle}
.private .download{background:#f3efff;border-color:#dfd6fb;color:#6144ac}
.download:hover,.download:focus{color:#fff;background:#6043b0;border-color:#6043b0}
.download:disabled{cursor:default;background:#f6f5fa;color:#77738b;border-color:#e9e6f0}
.mobile-info{display:none}.hint{display:block;color:#a34260;font-size:13px;margin:4px 0 0}
.links a{display:inline-block;margin:7px 18px 0 0;font-weight:500}
.stats .row{line-height:34px}.stats b{line-height:34px;font-size:21px;color:#6d50bf}
.foot{margin:17px 0 28px;font-size:13px;color:#726d85;text-align:center}
@media(max-width:1220px){.nav-inner{width:85%}}
@media(max-width:860px){.row,.labels{padding-left:16px;padding-right:16px}.date{width:118px}.size{width:96px}.version{width:102px}.art{margin-right:10px}}
@media(max-width:745px){
 .labels,.col{display:none}.tool{border-top:1px solid #edeaf4}.labels+.tool{border:0}
 .mobile-info{display:block;color:#696482;margin-top:4px;font-size:12px}.wrap{padding-top:19px}
 .name{font-size:15px}.tool .name{line-height:22px}.action{width:76px;line-height:64px;margin-left:6px}.download{width:74px}
 .art{margin-top:6px}.crown{margin-left:3px}.meta{font-size:12px}
}
@media(max-width:620px){
 .nav-inner{width:auto;margin:0 14px;font-size:14px}.nav-logo{margin-right:7px}.nav-right a{font-size:13px;margin-left:12px}
 h1{font-size:23px}.wrap{width:auto;margin:0 12px}.refresh{font-size:13px;padding:0 10px}p{font-size:13px}
 .row{padding:14px 12px}.name{font-size:14px}.art{width:40px;height:40px;line-height:40px;margin-right:9px;margin-top:2px;border-radius:10px}
 .action{width:62px}.download{width:62px;font-size:13px}
}
@media(max-width:430px){.tool .meta{display:none}.tool .action{line-height:44px}.stamp{display:none}.tool .name{line-height:21px}.crown{width:19px;height:19px}.tag{width:13px;height:13px}}
@media(max-width:355px){.nav-right a{margin-left:8px}.row{padding:12px 9px}.art{width:32px;height:32px;line-height:32px}.name{font-size:13px}.action,.download{width:54px}}`

// ES5 for IE. A Shift click authorizes only that submission and never changes localStorage.
const controls = `(function () {
  function vip() {
    try { return window.localStorage.getItem('User') === 'Farewell'; }
    catch (e) { return false; }
  }
  if (vip()) document.getElementById('vip-badge').style.display = 'inline-block';
  function bind(form) {
    var row = form.parentNode;
    var inputs = form.getElementsByTagName('input');
    var proof = inputs[0], button = inputs[1];
    var locked = proof.name === 'vipGrant';
    var hint = row.getElementsByTagName('small')[0];
    var timer;
    row.className += ' enabled';
    if (locked) {
      button.disabled = false;
      button.value = '下载';
      form.onsubmit = function () { return false; };
    }
    row.onclick = function (event) {
      event = event || window.event;
      var target = event.target || event.srcElement;
      if (!locked && target === button && !event.shiftKey) return true;
      if (locked && !event.shiftKey && !vip()) {
        hint.innerText = '请向管理员获取访问权限';
        clearTimeout(timer);
        timer = setTimeout(function () { hint.innerText = ''; }, 3000);
        return false;
      }
      clearTimeout(timer);
      hint.innerText = '';
      proof.disabled = false;
      try { form.submit(); } finally { if (locked) proof.disabled = true; }
      return false;
    };
  }
  for (var i = 0; i < document.forms.length; i++) bind(document.forms[i]);
}());`

function page(title, content, { head = false, status = 200, headers = {}, nonce, section = '' } = {}) {
  const nav = [['home','工具','/lite'],['sys','系统','/lite/sys'],['usage','统计','/lite/usage']]
    .map(([key,label,path]) => `<a href="${path}"${section === key ? ' class="active" aria-current="page"' : ''}>${label}</a>`).join('')
  const body = `<!DOCTYPE html>
<html lang="zh-CN"><head>
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta http-equiv="Content-Type" content="text/html; charset=utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} - 密码的工具箱</title>
<link rel="icon" href="/img/icon/favicon.png">
<style type="text/css">
${style}
</style></head><body>
<div class="site-nav"><div class="nav-inner">
<div class="nav-right" role="navigation" aria-label="网站导航"><img id="vip-badge" src="/img/icon/VIP.svg" alt="VIP">${nav}</div>
<a class="nav-left" href="/lite"><img class="nav-logo" width="19" height="21" src="/img/icon/favicon.png" alt="">密码的工具箱</a>
</div></div>
<div class="wrap">
${section ? `<a class="refresh" href="/lite${section === 'home' ? '' : '/' + section}"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 4v6h-6m-10 10v-6h6M4 9a8.3 8.3 0 0 1 14-3l2 4M4 14l2 4a8.3 8.3 0 0 0 14-3"/></svg>刷新${section === 'usage' ? '统计' : '列表'}</a>` : ''}
<h1>${esc(title)}<span class="badge">简版</span></h1>${content}
<div class="foot">MineTool &nbsp;·&nbsp; <a href="/lite">返回工具列表</a></div></div>
${nonce ? `<script nonce="${nonce}">${controls}</script>` : ''}
</body></html>`
  return new Response(head ? null : body, { status, headers: {
    'Content-Type': 'text/html; charset=utf-8', 'X-UA-Compatible': 'IE=edge',
    'Cache-Control': 'private, no-store', 'Vary': 'User-Agent', 'Referrer-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'X-Robots-Tag': 'noindex',
    'Content-Security-Policy': `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; ${nonce ? "script-src 'nonce-" + nonce + "'; " : ""}form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
    ...headers
  } })
}

function toolIcon(file) {
  const source = /^[a-z0-9_+.-]+\.webp$/i.test(file.imgName)
    ? `<source type="image/webp" srcset="/img/res/${esc(file.imgName)}">` : ''
  return `<span class="art${file.imgName === 'RemoteControl.webp' ? ' wide' : ''}"><picture>${source}<img width="20" height="20" loading="lazy" src="/img/icon/tag.svg" alt=""></picture></span>`
}

export function liteTools(files, grants, options) {
  const rows = files.map(file => {
    const grant = grants.get(file.id)
    const locked = file.isVip
    const title = esc(file.title).replace(/^【([^】]+)】/, '$1 ')
    const version = esc(file.version)
    const date = esc(file.date)
    const size = (file.size / 1048576).toFixed(1) + ' MB'
    const versionIcon = '<img class="tag" src="/img/icon/tag.svg" alt="">'
    return `<div class="row tool${locked ? ' private' : ''}">
<form class="action" method="post" action="/api/download/lite">
<input type="hidden" name="${locked ? 'vipGrant' : 'grant'}" value="${esc(grant)}"${locked ? ' disabled' : ''}>
<input class="download" ${locked ? 'type="button" value="VIP" disabled' : 'type="submit" value="下载"'} title="下载${title}" aria-label="下载${title}"></form>
<span class="col size">${size}</span><span class="col date">${date}</span><span class="col version">${versionIcon}${version}</span>
${toolIcon(file)}
<div class="copy"><div class="name">${title}${locked ? '<img class="crown" src="/img/icon/VIP.svg" alt="VIP">' : ''}</div>
<div class="meta">${esc(file.desc)}</div>
<div class="mobile-info">${versionIcon}${version} &nbsp;·&nbsp; ${size}<span class="stamp"> &nbsp;·&nbsp; ${date}</span></div>
<small class="hint" role="status" aria-live="polite"></small></div></div>`
  })
  return page('工具下载', `<p>共 ${files.length} 款工具 · 按钮有效期 10 分钟，再次下载请刷新。</p>
<noscript><p>公开工具可直接下载。VIP 工具需要启用 JavaScript。</p></noscript>
<div class="list"><div class="labels"><span class="action">操作</span><span class="col size">大小</span><span class="col date">更新日期</span><span class="col version">版本</span>工具名称</div>${rows.join('')}</div>`, { ...options, section: 'home' })
}

export function liteSystems(items, head) {
  const rows = items.map(item => {
    const links = item.links.filter(link => /^(?:https:\/\/|magnet:\?xt=urn:btih:)/i.test(link.url))
      .map(link => `<a href="${esc(link.url)}" rel="noreferrer">${esc(link.label)}</a>`).join('')
    return `<div class="row"><div class="name">${esc(item.name)} &nbsp; ${esc(item.version)}</div>
<div class="meta">${esc(item.architectures.join(' / '))} &nbsp;·&nbsp; ${esc(item.summary)}</div>
${item.notice ? '<div class="meta">' + esc(item.notice) + '</div>' : ''}
<div class="links">${links}</div></div>`
  })
  return page('系统镜像', '<p>磁力链接需使用支持该格式的下载软件。</p><div class="list">' + rows.join('') + '</div>', { head, section: 'sys' })
}

export function liteUsage(data, head) {
  const content = data ? `<p>${esc(data.date)} &nbsp;·&nbsp; 北京时间</p><div class="list stats">` +
    [['总请求',data.requests],['未拦截',data.requests-data.blocked],['已拦截',data.blocked],['下载次数',data.downloads]]
      .map(([label,value]) => `<div class="row"><b class="action">${esc(value)}</b>${label}</div>`).join('') + '</div>'
    : '<p>统计暂不可用，请稍后重试。</p>'
  return page('今日访问统计', content, { head, section: 'usage' })
}

export function liteError(status, message, headers = {}) {
  return page('无法下载', `<p>${esc(message)}</p><a href="/lite">重新打开工具列表</a>`, { status, headers })
}
