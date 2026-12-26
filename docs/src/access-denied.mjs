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
<meta name="color-scheme" content="light dark">
<title>${title} · MineTool</title>
<style>
:root{color-scheme:light dark;--ink:#263b51;--muted:#596f85;--brand:#315a80;--blue:#396b9b;--card:rgba(255,255,255,.80);--edge:rgba(255,255,255,.86);--shadow:rgba(39,72,107,.14);--badge:#e7f0fa;--bg:#dbe9f8}
*{box-sizing:border-box}
html{min-height:100%;background:var(--bg)}
body{margin:0;min-height:100vh;min-height:100svh;display:grid;place-items:center;padding:24px;background:radial-gradient(ellipse at 18% 8%,#f6fbff 0,transparent 48%),radial-gradient(ellipse at 88% 85%,#bdd7f1 0,transparent 52%),var(--bg);color:var(--ink);font-family:system-ui,-apple-system,"Segoe UI","Microsoft YaHei",sans-serif;-webkit-text-size-adjust:100%;text-size-adjust:100%}
main{width:min(100%,460px);padding:34px 38px 30px;border-radius:24px;background:var(--card);border:1px solid var(--edge);box-shadow:0 18px 52px var(--shadow);backdrop-filter:blur(16px) saturate(115%)}
.brand{display:flex;align-items:center;gap:9px;color:var(--brand);font-weight:650;letter-spacing:.04em;font-size:15px}
.brand svg{width:24px;height:24px;flex:none}
.divider{height:1px;background:color-mix(in srgb,var(--muted) 17%,transparent);margin:25px 0 29px}
.content{text-align:center}
.symbol{display:grid;place-items:center;width:76px;height:76px;margin:0 auto 20px;border:1px solid color-mix(in srgb,var(--blue) 15%,transparent);border-radius:23px;background:var(--badge);color:var(--blue)}
.symbol svg{width:38px;height:38px}
.code{font-size:14px;font-weight:650;letter-spacing:.13em;color:var(--blue)}
h1{font-size:clamp(25px,6vw,31px);font-weight:650;line-height:1.3;margin:10px 0 13px;letter-spacing:.015em}
p{font-size:15px;line-height:1.8;color:var(--muted);margin:0 auto;max-width:29em;text-wrap:pretty}
a.action{display:flex;align-items:center;justify-content:center;gap:10px;width:100%;min-height:48px;border-radius:13px;margin-top:30px;background:var(--blue);color:white;text-decoration:none;font-size:15px;font-weight:600;transition:background .18s,transform .18s;box-shadow:0 5px 14px color-mix(in srgb,var(--blue) 23%,transparent)}
a.action svg{width:18px;height:18px}
a.action:hover{background:#315c88;transform:translateY(-1px)}a.action:active{transform:translateY(1px)}
a.action:focus-visible{outline:3px solid var(--brand);outline-offset:4px}
footer{text-align:center;color:var(--muted);font-size:12px;letter-spacing:.035em;margin-top:26px}
@media(max-width:480px){body{padding:18px}main{padding:25px 24px 24px}.divider{margin:20px 0 26px}.symbol{width:68px;height:68px}a.action{margin-top:24px}footer{margin-top:22px}}
@media(prefers-color-scheme:dark){:root{--ink:#e9f0fa;--muted:#b2c1d2;--brand:#b8d8fb;--blue:#376ba3;--card:rgba(31,46,64,.93);--edge:rgba(185,211,242,.14);--shadow:rgba(0,0,0,.30);--badge:#2c4663;--bg:#172638}body{background:radial-gradient(ellipse at 18% 8%,#304b68 0,transparent 52%),radial-gradient(ellipse at 88% 85%,#203e5b 0,transparent 52%),var(--bg)}.code,.symbol{color:#a7d1fd}a.action:hover{background:#427bb6}}
@media(prefers-reduced-motion:reduce){a.action{transition:none}}
</style>
</head>
<body>
<main aria-labelledby="title">
  <header class="brand"><svg viewBox="0 0 24 24" fill="none" aria-hidden="true"><rect x="3" y="3" width="8" height="8" rx="2.4" fill="currentColor"/><rect x="13" y="3" width="8" height="8" rx="2.4" fill="currentColor" opacity=".55"/><rect x="3" y="13" width="8" height="8" rx="2.4" fill="currentColor" opacity=".55"/><rect x="13" y="13" width="8" height="8" rx="2.4" fill="currentColor"/></svg>MineTool</header>
  <div class="divider" aria-hidden="true"></div>
  <section class="content">
    <div class="symbol" aria-hidden="true"><svg viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3.5 27 8v7.5c0 6.1-4.3 10.5-11 13-6.7-2.5-11-6.9-11-13V8z"/><rect x="11.3" y="14" width="9.4" height="8" rx="2"/><path d="M13 14v-2a3 3 0 0 1 6 0v2m-3 3.5v1.4"/></svg></div>
    <div class="code">HTTP ${status}</div>
    <h1 id="title">${title}</h1>
    <p>此资源不支持直接访问。请返回 MineTool 首页，通过正常入口获取资源。</p>
    <a class="action" href="/"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m3 11 9-8 9 8M5.5 9.5V21h5v-6h3v6h5V9.5"/></svg>返回首页</a>
  </section>
  <footer>MineTool · 工具与资源</footer>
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
  headers.set('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'")
  return new Response(documentHtml(status), { status, headers })
}
