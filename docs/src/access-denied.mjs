// Render only actual browser documents; downloads, CORS and API clients keep their existing responses.
function isDocument(request) {
  const mode = request.headers.get('Sec-Fetch-Mode')
  const dest = request.headers.get('Sec-Fetch-Dest')
  if (request.method !== 'GET' || request.headers.has('Range') ||
      new URL(request.url).pathname.toLowerCase().startsWith('/api/') ||
      (dest && dest !== 'document')) return false
  if (mode) return mode === 'navigate'
  return (request.headers.get('Accept') || '').split(',').some(item => {
    const [type, ...params] = item.trim().split(';')
    return type.toLowerCase() === 'text/html' && !params.some(p => /^\s*q\s*=\s*0(?:\.0*)?\s*$/i.test(p))
  })
}

function documentHtml(status) {
  const title = status === 404 ? '资源不可用' : '访问受限'
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="color-scheme" content="light">
<title>${title} · MineTool</title>
<link rel="icon" href="/img/icon/favicon.png">
<style>
*{box-sizing:border-box}
html{min-height:100%;background:#dbe9f8;-webkit-text-size-adjust:100%;text-size-adjust:100%}
body{margin:0;min-height:100vh;min-height:100svh;background:#dbe9f8 url("/img/bg/background.avif") center/cover no-repeat fixed;color:#333;font-family:"Chinese Quotes",Inter,ui-sans-serif,system-ui,-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Helvetica Neue",Helvetica,Arial,"Noto Sans",sans-serif}
.site-nav{position:fixed;inset:0 0 auto;height:50px;background:rgba(255,255,255,.5);box-shadow:2px 4px 4px rgba(0,0,0,.07);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px)}
.nav-inner{display:flex;align-items:center;width:1150px;max-width:calc(100% - 40px);height:50px;margin:auto}
.nav-left{display:inline-flex;align-items:center;gap:8px;color:#333;text-decoration:none;font-size:16px;font-weight:500;white-space:nowrap}
.nav-logo{display:block;width:19px;height:21px;object-fit:contain}
main{display:grid;place-items:center;min-height:100vh;min-height:100svh;padding:74px 20px 24px;text-align:center}
.card{width:min(100%,360px);padding:31px 24px 23px;background:rgba(255,255,255,.45);box-shadow:4px 4px 4px rgba(50,50,50,.08);border-radius:23px;backdrop-filter:blur(4px) saturate(110%);-webkit-backdrop-filter:blur(4px) saturate(110%)}
.code{margin:0;color:#222;font-size:56px;font-weight:600;line-height:1.12;letter-spacing:-2px}
h1{font-size:19px;font-weight:600;line-height:1.5;color:#222;margin:11px 0 8px}
p{font-size:14px;line-height:1.6;margin:0;color:#333}
a.action{display:inline-flex;align-items:center;justify-content:center;min-height:44px;margin-top:13px;padding:0 10px;border-radius:5px;color:#1a5fa8;font-size:16px;font-weight:500;text-decoration:none;transition:color .18s ease}
a.action:hover{color:#0d3f74}
a:focus-visible{outline:2px solid rgba(55,132,207,.8);outline-offset:2px}
@media(max-width:1220px){.nav-inner{width:85vw;max-width:85vw}}
@media(max-width:620px){.nav-inner{width:calc(100% - 28px);max-width:calc(100% - 28px)}.nav-left{font-size:14px;gap:7px}main{padding:70px 16px 20px}.card{padding:27px 18px 18px}.code{font-size:50px}a.action{font-size:14px}}
@media(prefers-reduced-motion:reduce){a.action{transition:none}}
</style>
</head>
<body>
<header class="site-nav"><div class="nav-inner"><a class="nav-left" href="/" aria-label="返回密码的工具箱首页"><img class="nav-logo" src="/img/icon/favicon.png" width="19" height="21" alt="">密码的工具箱</a></div></header>
<main aria-labelledby="title">
  <section class="card">
    <div class="code" aria-label="HTTP ${status}">${status}</div>
    <h1 id="title">${title}</h1>
    <p>请通过首页获取资源。</p>
    <a class="action" href="/">返回首页 →</a>
  </section>
</main>
</body>
</html>`
}

export function blockedResponse(request, status, extraHeaders = {}) {
  const headers = new Headers({ 'Cache-Control': 'private, no-store', ...extraHeaders })
  if ((status !== 403 && status !== 404) || !isDocument(request)) return new Response(null, { status, headers })
  headers.set('Content-Type', 'text/html; charset=utf-8')
  headers.set('X-Content-Type-Options', 'nosniff')
  headers.set('Referrer-Policy', 'no-referrer')
  headers.set('X-Robots-Tag', 'noindex, nofollow')
  headers.set('Content-Security-Policy', "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
  return new Response(documentHtml(status), { status, headers })
}
