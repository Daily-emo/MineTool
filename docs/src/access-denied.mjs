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
  const denied = status === 403
  const title = denied ? '无法直接访问' : '找不到这个页面'
  const message = denied ? '请在工具箱中找到所需工具，点击下载。' : '链接可能已失效，请从工具箱重新打开。'
  const four = 'M77 0 0 91H99M77 0V129'
  const three = 'M7 12C35 -9 92 -5 92 30Q92 62 49 62C110 59 111 130 50 130Q22 130 3 114'
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex,nofollow">
<meta name="color-scheme" content="light">
<title>${status} · ${title} · MineTool</title>
<link rel="icon" href="/img/icon/favicon.png">
<style>
*{box-sizing:border-box}
body{margin:0;background:#dbe9f8;color:#373352;font-family:system-ui,"Microsoft YaHei",sans-serif}
body::before{content:"";position:fixed;inset:0;z-index:-1;background:url("/img/bg/background.avif") center/cover no-repeat}
a{text-decoration:none}
a:focus-visible{outline:3px solid #574299;outline-offset:4px}
.site-nav{position:fixed;inset:0 0 auto;z-index:1;background:rgba(255,255,255,.5);box-shadow:2px 4px 4px rgba(0,0,0,.07);-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px)}
.nav-inner,.nav-left{display:flex;align-items:center;font-weight:500;line-height:20px}
.nav-inner{justify-content:space-between;width:1150px;max-width:calc(100% - 40px);height:50px;margin:auto}
.nav-left{gap:8px;color:#333}
.nav-logo{object-fit:contain}
.nav-link{padding:12px 1px;color:#1a5fa8}
.nav-link:hover{color:#0d3f74}
main{display:grid;place-items:center;min-height:100vh;min-height:100svh;padding:74px 16px 24px}
.card{width:min(100%,434px);padding:32px 26px 36px;text-align:center;border:1px solid #ffffffeb;border-radius:28px;background:linear-gradient(155deg,#ffffffed,#fff9fbe0 55%,#f5f2ffe6);box-shadow:0 16px 48px #52355926,0 3px 10px #62436c0a;-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px)}
.art{display:block;width:100%;height:auto;margin:auto}
h1{font-size:clamp(24px,4vw,28px);line-height:1.4;letter-spacing:.04em;margin:16px 0 8px}
p{font-size:15px;line-height:1.8;color:#686079;margin:0;text-wrap:balance}
.home{display:inline-flex;align-items:center;gap:9px;margin-top:24px;padding:0 24px;height:46px;color:white;background:linear-gradient(110deg,#7160cf,#8857c5);border-radius:24px;box-shadow:0 6px 16px #7152c530,inset 0 1px 0 #ffffff38;font-size:15px;font-weight:600;transition:transform .18s,box-shadow .18s}
.home:hover{transform:translateY(-2px);box-shadow:0 9px 20px #7152c544}
.home:active{transform:translateY(1px)}
@media(min-height:680px){main{padding-top:clamp(74px,520px - 45svh,166px)}}
@media(max-width:1220px){.nav-inner{width:85vw}}
@media(max-width:620px){.nav-inner{width:calc(100% - 28px);max-width:none}.nav-left{font-size:14px;gap:7px}.nav-link{font-size:13px}.card{padding:26px 16px 30px;border-radius:24px}p{font-size:14px}}
@media(max-height:540px){main{padding:60px 12px 10px}.card{padding:12px;width:min(100%,360px);border-radius:20px}.art{width:min(100%,64vh)}h1{font-size:21px;margin:6px 0 4px}p{font-size:14px}.home{height:40px;margin-top:12px}}
@media(prefers-reduced-motion:no-preference){
  .eyes{transform-origin:270px 94px;animation:blink 4s}
  .sparkles{animation:shine 2s ease-in-out 2}
  @keyframes blink{0%,30%,35%,87%,92%,100%{transform:scaleY(1)}33%,90%{transform:scaleY(.08)}}
  @keyframes shine{50%{opacity:.45}}
}
@media(prefers-reduced-motion:reduce){.home{transition:none}.home:hover,.home:active{transform:none}}
</style>
</head>
<body>
<header class="site-nav">
  <nav class="nav-inner" aria-label="网站导航">
    <a class="nav-left" href="/" aria-label="返回密码的工具箱首页"><img class="nav-logo" src="/img/icon/favicon.png" width="19" height="21" alt="">密码的工具箱</a>
    <a class="nav-link" href="/">回到主页</a>
  </nav>
</header>
<main>
  <section class="card" aria-labelledby="title">
    <svg class="art" viewBox="0 0 540 270" role="img" aria-label="HTTP ${status}">
      <defs>
        <linearGradient id="ink" x2="0" y2="1"><stop stop-color="#b5a2ff"/><stop offset="1" stop-color="#8972dc"/></linearGradient>
        <linearGradient id="rose" x2=".2" y2="1"><stop stop-color="#ffbfcd"/><stop offset="1" stop-color="#fa87ae"/></linearGradient>
        <g id="number" fill="none" stroke-linejoin="round" stroke-linecap="round">
          <path transform="translate(66 88)" d="${four}"/>
          <path transform="translate(377 88)" d="${denied ? three : four}"/>
        </g>
        <path id="star" d="M0-16Q2-2 13 0Q2 2 0 16Q-2 2-13 0Q-2-2 0-16"/>
      </defs>
      <ellipse cx="270" cy="249" rx="184" ry="12" fill="#a592db" opacity=".16"/>
      <use href="#number" stroke="#fff" stroke-width="49"/>
      <use href="#number" stroke="#7964bf" stroke-width="36" y="4"/>
      <use href="#number" stroke="url(#ink)" stroke-width="36"/>
      <g class="sparkles" fill="#f6ad57"><use href="#star" x="72" y="64"/><use href="#star" x="493" y="179"/><use href="#star" transform="translate(374 43) scale(.65)"/></g>
      <g fill="#af93ef"><use href="#star" x="459" y="39"/><use href="#star" transform="translate(31 136) scale(.6)"/><circle cx="109" cy="32" r="4"/><circle cx="513" cy="114" r="5"/></g>
      <g fill="#fa98b8"><circle cx="46" cy="215" r="5"/><circle cx="398" cy="57" r="4"/><use href="#star" transform="translate(177 57) scale(.65)"/></g>
      <g stroke="#594972" stroke-width="4.5" stroke-linecap="round" stroke-linejoin="round" fill="#fffdfc">
        <path d="M214 139Q168 245 240 245H300Q372 245 326 139"/>
        <path d="M200 80Q195 49 204 24Q208 13 218 19Q236 27 250 41Q270 37 290 41Q306 26 324 19Q334 14 337 25Q345 51 340 80C372 141 325 160 270 160S168 141 200 80Z"/>
        <path fill="#ffd1dc" stroke="none" d="M211 66Q208 47 214 31Q230 39 237 47Q222 53 211 66M329 66Q332 47 326 31Q310 39 303 47Q318 53 329 66"/>
        <path fill="#f4eefa" stroke="none" d="M194 102Q201 148 270 148T346 102Q354 157 270 157T194 102"/>
        <path d="m257 42 4 9m10-10 2 12m10-11-1 7" stroke="#dfd5f0" stroke-width="6"/>
        <g stroke="none">
          <ellipse cx="218" cy="111" rx="13" ry="7" fill="#ffc4d2"/><ellipse cx="322" cy="111" rx="13" ry="7" fill="#ffc4d2"/>
          <g class="eyes">
            <g fill="#514364"><ellipse cx="234" cy="94" rx="7.5" ry="10"/><ellipse cx="306" cy="94" rx="7.5" ry="10"/></g>
            <circle cx="232" cy="90" r="2.7"/><circle cx="304" cy="90" r="2.7"/>
          </g>
        </g>
        <path d="m266 101 4 3 4-3Zm4 3q-6 11-14 3m14-3q6 11 14 3" fill="none" stroke-width="3.5"/>
        <path d="m200 101-18-4m19 15-19 4m158-15 18-4m-19 15 19 4" stroke-width="3.5"/>
        <path d="M234 172v-16a36 36 0 0 1 72 0v16h-14v-16a22 22 0 0 0-44 0v16Z" fill="#cec5fc"/>
        <rect x="210" y="158" width="120" height="88" rx="22" fill="url(#rose)"/>
        <path d="M225 169Q229 166 235 166H303" stroke="#ffe2eb" stroke-width="5"/>
        <path d="M266 204a11 11 0 1 1 8 0l3 14h-14Z" fill="#704d78" stroke="none"/>
        <path id="paw" d="M206 165C183 167 182 201 204 204C230 208 240 173 214 166Q210 165 206 165Z"/>
        <path id="toes" d="m198 201 2-7m8 10 2-7" stroke-width="3"/>
        <g transform="translate(540) scale(-1 1)"><use href="#paw"/><use href="#toes"/></g>
      </g>
    </svg>
    <h1 id="title">${title}</h1>
    <p>${message}</p>
    <a class="home" href="/"><svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 12H4m7-7-7 7 7 7"/></svg>返回工具箱</a>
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
