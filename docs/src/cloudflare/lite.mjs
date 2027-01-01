// Keep these pages readable without JavaScript, web fonts, images or modern CSS.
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

function page(title, content, { head = false, status = 200, headers = {} } = {}) {
  const body = `<!DOCTYPE html>
<html lang="zh-CN"><head>
<meta http-equiv="X-UA-Compatible" content="IE=edge">
<meta http-equiv="Content-Type" content="text/html; charset=utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} - 密码的工具箱</title>
<style type="text/css">
body{margin:0;background:#f5f4fb;color:#302d47;font:15px/1.6 "Microsoft YaHei",Tahoma,Arial,sans-serif}
a{color:#4937a1}a:hover{color:#88419c}
.bar{background:#fff;border-bottom:1px solid #e0ddee}
.wrap{max-width:790px;margin:0 auto;padding:0 16px}
.bar .wrap{padding-top:13px;padding-bottom:13px}
.brand{font-size:18px;font-weight:bold;text-decoration:none;color:#39315b}
.badge{font-size:12px;color:#7056bd;background:#f0edff;padding:3px 7px;margin-left:7px}
.nav{float:right;margin:3px 0}.nav a{margin-left:14px}
h1{margin:21px 0 4px;font-size:23px}p{margin:3px 0 13px;color:#635f77;font-size:14px}
.list{background:#fff;border:1px solid #e1ddf1;border-radius:12px}
.row{border-bottom:1px solid #efedf6;padding:13px 16px;zoom:1;overflow:hidden;word-wrap:break-word}
.row:last-child{border-bottom:none}.name{font-weight:bold;font-size:16px}
.meta{color:#68647b;font-size:13px;margin-top:2px}
.action{float:right;margin:3px 0 3px 10px;text-align:center;min-width:66px}
input{font:14px "Microsoft YaHei",Arial,sans-serif;color:#fff;background:#7053bb;border:1px solid #6445ad;padding:7px 17px;cursor:pointer;border-radius:7px}
input:hover,input:focus{background:#503598}
.locked{display:block;color:#77506e;background:#f9edf5;font-size:13px;padding:6px 10px;border-radius:7px}
.links a{display:inline-block;margin:6px 15px 0 0}.foot{margin:16px 0 25px;font-size:13px;color:#68647b}
@media(max-width:530px){.nav{float:none;margin:0 0 8px}.nav a{margin:0 18px 0 0}.wrap{padding:0 10px}.row{padding:12px 10px}.name{font-size:14px}.meta{font-size:12px}.action{margin-left:6px}}
</style></head><body>
<div class="bar"><div class="wrap">
<div class="nav"><a href="/lite">工具</a><a href="/lite/sys">系统镜像</a><a href="/lite/usage">统计</a></div>
<a class="brand" href="/lite">密码的工具箱</a><span class="badge">简版</span>
</div></div>
<div class="wrap"><h1>${esc(title)}</h1>${content}
<div class="foot">MineTool &nbsp;·&nbsp; <a href="/lite">返回工具列表</a></div></div>
</body></html>`
  return new Response(head ? null : body, { status, headers: {
    'Content-Type': 'text/html; charset=utf-8', 'X-UA-Compatible': 'IE=edge',
    'Cache-Control': 'private, no-store', 'Vary': 'User-Agent', 'Referrer-Policy': 'same-origin',
    'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'X-Robots-Tag': 'noindex',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    ...headers
  } })
}

export function liteTools(files, grants, options) {
  const rows = files.map(file => {
    const grant = grants.get(file.id)
    const action = !file.isVip && grant
      ? `<form class="action" method="post" action="/api/download/lite">
<input type="hidden" name="grant" value="${esc(grant)}">
<input type="submit" value="下载" title="下载${esc(file.title)}"></form>`
      : '<div class="action"><span class="locked">VIP</span></div>'
    return `<div class="row">${action}<div class="name">${esc(file.title)}</div>
<div class="meta">${esc(file.version)} &nbsp;·&nbsp; ${esc(file.date)} &nbsp;·&nbsp; ${(file.size / 1048576).toFixed(1)} MB</div>
<div class="meta">${esc(file.desc)}</div></div>`
  })
  return page('工具下载', `<p>共 ${files.length} 个工具。下载按钮 10 分钟内可用一次，失效后请<a href="/lite">刷新列表</a>。VIP 工具请在标准版中授权下载。</p>
<div class="list">${rows.join('')}</div>`, options)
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
  return page('系统镜像', '<p>磁力链接需使用支持该格式的下载软件。</p><div class="list">' + rows.join('') + '</div>', { head })
}

export function liteUsage(data, head) {
  const content = data ? `<p>${esc(data.date)} &nbsp;·&nbsp; 北京时间</p><div class="list">` +
    [['总请求',data.requests],['未拦截',data.requests-data.blocked],['已拦截',data.blocked],['下载次数',data.downloads]]
      .map(([label,value]) => `<div class="row"><b class="action">${esc(value)}</b>${label}</div>`).join('') + '</div>'
    : '<p>统计暂不可用，请稍后重试。</p>'
  return page('今日访问统计', content + '<p><a href="/lite/usage">刷新统计</a></p>', { head })
}

export function liteError(status, message, headers = {}) {
  return page('无法下载', `<p>${esc(message)}</p><a href="/lite">重新打开工具列表</a>`, { status, headers })
}
