import { planDownload } from './download-http.mjs'

// Pages 和本地开发共用。只有下载和统计需要数据库，页面加载不依赖 D1。
const LINK_SECONDS = 120
const encoder = new TextEncoder()
const schema = [
  'CREATE TABLE IF NOT EXISTS mt_blocks (day TEXT, reason TEXT, n INTEGER NOT NULL, PRIMARY KEY(day, reason))',
  'CREATE TABLE IF NOT EXISTS mt_access (key TEXT PRIMARY KEY, expires INTEGER NOT NULL, uses INTEGER DEFAULT 0, bytes INTEGER DEFAULT 0, full INTEGER DEFAULT 0)',
  'CREATE INDEX IF NOT EXISTS mt_expiry ON mt_access(expires)'
]

async function sql(db, query, ...args) {
  if (!db) throw Error('Missing DOWNLOAD_DB')
  const run = () => db.prepare(query).bind(...args).first()
  try {
    return await run()
  } catch (e) {
    if (!/no such table: (?:main\.)?mt_(blocks|access)/i.test(e.message)) throw e
    await db.batch(schema.map(s => db.prepare(s)))
    return run()
  }
}

function hex(bytes) {
  return Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('')
}
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)))
const digest = async value => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))))
const valid = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const dayUTC = now => new Date(now * 1000).toISOString().slice(0, 10)

function json(status, data, headers = {}, head = false) {
  return new Response(head ? null : JSON.stringify(data), { status, headers: {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff', ...headers
  } })
}

function sameSite(request, url) {
  const site = request.headers.get('Sec-Fetch-Site')
  if (site) return site === 'same-origin'
  try { return new URL(request.headers.get('Referer')).origin === url.origin }
  catch { return false }
}

async function getParams(req) {
  if (!/^application\/json(?:;|$)/i.test(req.headers.get('Content-Type') || '') ||
      !req.body || Number(req.headers.get('Content-Length')) > 1024) return
  const reader = req.body.getReader()
  const bytes = new Uint8Array(1024)
  let count = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      if (count + value.length > bytes.length) {
        await reader.cancel()
        return
      }
      bytes.set(value, count)
      count += value.length
    }
    return JSON.parse(new TextDecoder().decode(bytes.subarray(0, count)))
  } catch { return }
}

// 只允许部署时列出的页面资源。阻止旧下载路径、编码别名及分片请求回落到 ASSETS。
export function resourceKind(path) {
  let p
  try { p = decodeURIComponent(path) } catch { return 'private' }
  if (/[\\%\x00-\x1f]/.test(p) || /\/\.{1,2}(?:\/|$)|\/\//.test(p) ||
      /%(?:2f|5c)/i.test(path)) return 'private'
  if (/^\/(?:src|tools|_parts|_worker\.js|_headers|_routes\.json|\.git|\.vitepress)(?:\/|$)/i.test(p) ||
      (/\.(?:exe|bin)(?:\/|$)/i.test(p) && !/^\/[^/]+\.exe$/i.test(p))) return 'private'
  if (/^\/json\//i.test(p) && p !== '/json/sys.json') return 'private'
  if (/^\/(?:img|assets|json)\/|^\/(?:vp-icons\.css|hashmap\.json)$/.test(p)) return 'asset'
  if (/^\/[^/]+\.(?!html$)[^/]+$/i.test(p) && p !== '/favicon.ico' && p !== '/robots.txt') return 'download'
  return 'page'
}

// 用数据库原子限次。无绑定的预览环境使用实例限流；已绑定的共享限额不可用时暂停下载，不影响网页。
function localLimits() {
  const cache = new Map()
  return (key, now, expires, limit, bytes, maxBytes, full) => {
    let item = cache.get(key)
    if (!item || item.expires <= now) {
      if (cache.size >= 4096) cache.delete(cache.keys().next().value)
      item = { expires, uses: 0, bytes: 0, full: 0 }
      cache.set(key, item)
    }
    if (item.uses >= limit || item.bytes + bytes > maxBytes || item.full + full > 1) return false
    item.uses++
    item.bytes += bytes
    item.full += full
    return true
  }
}

async function consume(db, local, key, now, expires, limit, bytes = 0, maxBytes = 0, full = 0) {
  if (!db) return local(key, now, expires, limit, bytes, maxBytes, full)
  try {
    const row = await sql(db, `INSERT INTO mt_access(key,expires,uses,bytes,full) VALUES(?,?,1,?,?)
      ON CONFLICT(key) DO UPDATE SET uses=uses+1, bytes=bytes+excluded.bytes, full=full+excluded.full
      WHERE uses<? AND bytes+excluded.bytes<=? AND full+excluded.full<=1 RETURNING uses`,
    key, expires, bytes, full, limit, maxBytes)
    if (!row) return false
    if (key.startsWith('r:') && row.uses === 1) {
      // Maintenance is best effort; it must not undo an already recorded reservation.
      try { await sql(db, 'DELETE FROM mt_access WHERE key IN (SELECT key FROM mt_access WHERE expires<=? LIMIT 64) RETURNING 1', now) }
      catch { console.warn('MineTool: quota cleanup unavailable') }
    }
    return true
  } catch {
    // A configured shared quota that cannot be checked must not silently become
    // one independent quota per Cloudflare isolate. Ordinary pages do not use D1.
    console.warn('MineTool: shared quota unavailable')
    return null
  }
}

// Coalesce concurrent denials in each edge isolate. Only numbers, not request-
// scoped I/O promises, are shared. Counters are deliberately best effort;
// signed tickets and their authoritative reservations never rely on these totals.
function blockRecorder() {
  const states = new WeakMap()
  async function flush(db, state) {
    const rows = [...state.pending]
    state.pending.clear()
    state.scheduled = false
    for (const [day, count] of rows) {
      try {
        await sql(db, 'INSERT INTO mt_blocks(day,reason,n) VALUES(?,?,?) ON CONFLICT(day,reason) DO UPDATE SET n=n+excluded.n RETURNING n', day, 'blocked', count)
      } catch {
        // A timed-out commit is ambiguous: retrying would invent statistics.
        state.retryAt = Date.now() + 5000
        console.warn('MineTool: block counter unavailable')
      }
    }
  }
  return async (db, day, ctx) => {
    let state = states.get(db)
    if (!state) states.set(db, state = { pending: new Map(), scheduled: false, retryAt: 0 })
    if (Date.now() < state.retryAt) return
    state.pending.set(day, (state.pending.get(day) || 0) + 1)
    if (!ctx?.waitUntil) return flush(db, state)
    if (state.scheduled) return
    state.scheduled = true
    ctx.waitUntil(new Promise(resolve => setTimeout(resolve, 250)).then(() => flush(db, state)))
  }
}

export function createGuard(entries, secret) {
  const files = new Map([...entries].map(([name, f]) => [name, { ...f, name }]))
  const byId = new Map([...files.values()].map(f => [f.id, f]))
  const local = localLimits()
  const recordBlock = blockRecorder()
  let key
  let blockedTotal = 0, blockedToday = 0, lastDay = ''
  return async function guard(req, env, serve, now = Math.floor(Date.now() / 1000), ctx) {
    const url = new URL(req.url)
    const path = url.pathname
    const db = env.DOWNLOAD_DB
    const read = req.method === 'GET' || req.method === 'HEAD'
    const route = path.replace(/\/$/, '')
    const day = dayUTC(now)
    const head = req.method === 'HEAD'
    const methodError = allow => json(405, { error: 'METHOD_NOT_ALLOWED' }, { Allow: allow }, head)
    const unavailable = () => json(503, { ok: false, error: 'DOWNLOAD_TEMPORARILY_UNAVAILABLE' }, { 'Retry-After': '5' }, head)
    if (lastDay !== day) { lastDay = day; blockedToday = 0 }

    async function block(reason, status = 403, headers = {}) {
      blockedTotal++
      blockedToday++
      if (db) await recordBlock(db, day, ctx)
      return new Response(null, { status, headers: { 'Cache-Control': 'private, no-store', ...headers } })
    }

    const kind = resourceKind(path)
    if (kind === 'private') return block('private', 404)
    if (kind === 'asset') {
      // Missing browser metadata is not proof of a direct click (e.g. strict
      // privacy clients). Public UI assets are compatibility-first, not secret.
      const identified = req.headers.has('Sec-Fetch-Site') || req.headers.has('Referer')
      if (!read || (identified && !sameSite(req, url)) || req.headers.get('Sec-Fetch-Mode') === 'navigate') return block('asset')
      return null
    }
    if (route === '/api/usage') {
      if (!read) return methodError('GET, HEAD')
      try {
        const counts = db ? await sql(db, 'SELECT COALESCE(SUM(n),0) AS blockedTotal, COALESCE(SUM(CASE WHEN day=? THEN n ELSE 0 END),0) AS blockedToday FROM mt_blocks', day)
          : { blockedTotal, blockedToday }
        return json(200, { ok: true, scope: db ? 'site' : 'instance', consistency: db ? 'best-effort-persisted' : 'instance-local', ...counts, day, timezone: 'UTC' }, {}, head)
      } catch {
        return json(503, { ok: false, error: 'COUNTER_UNAVAILABLE' }, {}, head)
      }
    }
    if (kind !== 'download' && route !== '/api/download') return null

    const secure = url.protocol === 'https:'
    const cookieName = secure ? '__Host-mt' : 'mt_dev'
    const cookie = req.headers.get('Cookie')?.split(';').map(s => s.trim()).find(s => s.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
    const ip = req.headers.get('CF-Connecting-IP') || 'local'
    key ??= crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
    const payload = (file, session, ticket) => encoder.encode(JSON.stringify(
      [url.origin, file.name, file.etag, session, ip, ticket]))

    if (kind === 'download') {
      const file = files.get(decodeURIComponent(path.slice(1)))
      const match = /^\?ticket=(\d{10}\.[a-f0-9]{32})\.([a-f0-9]{64})$/.exec(url.search)
      if (!file || !read || !match || !valid(cookie) || path !== '/' + encodeURIComponent(file.name)) return block('download')
      const expires = Number(match[1].slice(0, 10))
      const signature = Uint8Array.from(match[2].match(/../g), h => parseInt(h, 16))
      if (expires <= now || !await crypto.subtle.verify('HMAC', await key, signature, payload(file, cookie, match[1]))) return block('ticket')
      const plan = planDownload(req.method, req.headers, file.name, file.size, '"' + file.etag + '"')
      if (plan.status === 416) return block('range', 416, plan.headers)
      const full = Number(plan.status === 200 && req.method === 'GET')
      const allowed = await consume(db, local, 't:' + match[1], now, expires, 24, plan.length || 0, file.size * 2, full)
      if (allowed === null) return unavailable()
      if (!allowed) return block('replay')
      return serve(file, plan)
    }

    if (req.method !== 'POST') return methodError('POST')
    if (req.headers.get('Origin') !== url.origin || (req.headers.has('Sec-Fetch-Site') && !sameSite(req, url))) {
      return json(403, { error: 'ORIGIN_DENIED' })
    }
    const params = await getParams(req)
    if (!params || !Number.isSafeInteger(params.id) || typeof params.vip !== 'boolean') return json(400, { error: 'INVALID_TOOL' })
    const file = byId.get(params.id)
    if (!file) return json(400, { error: 'INVALID_TOOL' })
    // 按站主要求保留本地 VIP 标记。这只是界面权限，不能证明真实身份。
    if (file.isVip && params.vip !== true) return json(403, { error: 'VIP_REQUIRED' })
    const bucket = Math.floor(now / 60)
    const client = 'r:' + await digest(JSON.stringify([secret, ip, bucket]))
    const allowed = await consume(db, local, client, now, (bucket + 1) * 60, 12)
    if (allowed === null) return unavailable()
    if (!allowed) {
      return json(429, { error: 'RATE_LIMITED' }, { 'Retry-After': String(60 - now % 60) })
    }
    const session = valid(cookie) ? cookie : random()
    const expiresAt = now + LINK_SECONDS
    const ticket = expiresAt + '.' + random().slice(0, 32)
    const signature = hex(new Uint8Array(await crypto.subtle.sign('HMAC', await key, payload(file, session, ticket))))
    const link = '/' + encodeURIComponent(file.name) + '?ticket=' + ticket + '.' + signature
    return json(200, { ok: true, url: link, expiresAt }, {
      'Set-Cookie': cookieName + '=' + session + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600' + (secure ? '; Secure' : '')
    })
  }
}
