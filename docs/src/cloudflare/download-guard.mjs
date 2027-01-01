import { planDownload } from './download-http.mjs'
import { blockedResponse } from './access-denied.mjs'
import { liteRoute, liteTools, liteSystems, liteUsage, liteError } from './lite.mjs'

// Pages 和本地开发共用。只有下载和统计需要数据库，页面加载不依赖 D1。
const LINK_SECONDS = 30 * 60
const LINK_USES = 5
const FORM_SECONDS = 10 * 60
// 每轮允许 32 路分段和一轮重试。此上限仅保护请求量，不用连接数推断下载次数。
const SEGMENTS = 32
const MAX_TRANSFERS = LINK_USES * SEGMENTS * 2

function linkHeaders(expires, used = 0) {
  return {
    'X-Download-Expires-At': String(expires),
    'X-Download-Limit': String(LINK_USES),
    'X-Download-Remaining': String(LINK_USES - used)
  }
}

const encoder = new TextEncoder()
const requestTypes = ['page', 'asset', 'download', 'api', 'private']
const blockReasons = ['private', 'asset', 'download', 'ticket', 'range', 'replay', 'origin', 'vip', 'rate']
const allowedUsageDays = new Set(['1', '3', '7', '14', '30'])
const detailColumns = [
  ...requestTypes.flatMap(type => [type + '_requests', type + '_blocked']),
  ...blockReasons.map(reason => 'reason_' + reason)
]
// Fixed enum columns: one bounded aggregate row per day, no URL/IP/header logs.
const detailSchema = 'CREATE TABLE IF NOT EXISTS mt_usage_detail (day TEXT PRIMARY KEY, ' +
  detailColumns.map(column => column + ' INTEGER NOT NULL DEFAULT 0').join(', ') + ')'
const schema = [
  'CREATE TABLE IF NOT EXISTS mt_blocks (day TEXT, reason TEXT, n INTEGER NOT NULL, PRIMARY KEY(day, reason))',
  'CREATE TABLE IF NOT EXISTS mt_access (key TEXT PRIMARY KEY, expires INTEGER NOT NULL, uses INTEGER DEFAULT 0, bytes INTEGER DEFAULT 0, full INTEGER DEFAULT 0)',
  'CREATE INDEX IF NOT EXISTS mt_expiry ON mt_access(expires)',
  'CREATE TABLE IF NOT EXISTS mt_usage (day TEXT PRIMARY KEY, requests INTEGER NOT NULL DEFAULT 0, blocked INTEGER NOT NULL DEFAULT 0, downloads INTEGER NOT NULL DEFAULT 0)',
  'CREATE TABLE IF NOT EXISTS mt_download_starts (ticket TEXT PRIMARY KEY, day TEXT NOT NULL, expires INTEGER NOT NULL)',
  'CREATE INDEX IF NOT EXISTS mt_start_expiry ON mt_download_starts(expires)',
  detailSchema,
  `CREATE TRIGGER IF NOT EXISTS mt_start_add AFTER INSERT ON mt_download_starts BEGIN
    INSERT INTO mt_usage(day,downloads) VALUES(NEW.day,1)
    ON CONFLICT(day) DO UPDATE SET downloads=downloads+1;
  END`,
  `CREATE TRIGGER IF NOT EXISTS mt_start_move AFTER UPDATE OF day ON mt_download_starts WHEN OLD.day<>NEW.day BEGIN
    UPDATE mt_usage SET downloads=downloads-1 WHERE day=OLD.day;
    INSERT INTO mt_usage(day,downloads) VALUES(NEW.day,1)
    ON CONFLICT(day) DO UPDATE SET downloads=downloads+1;
  END`
]

async function withSchema(db, run) {
  if (!db) throw Error('Missing DOWNLOAD_DB')
  try {
    return await run()
  } catch (e) {
    if (!/no such table: (?:main\.)?mt_(blocks|access|usage_detail|usage|download_starts)/i.test(e.message)) throw e
    await db.batch(schema.map(s => db.prepare(s)))
    return run()
  }
}

const sql = (db, query, ...args) => withSchema(db, () => db.prepare(query).bind(...args).first())
const batch = (db, statements) => withSchema(db, () => db.batch(statements.map(
  ([query, ...args]) => db.prepare(query).bind(...args)
)))

function hex(bytes) {
  return Array.from(bytes, n => n.toString(16).padStart(2, '0')).join('')
}
const random = () => hex(crypto.getRandomValues(new Uint8Array(32)))
const digest = async value => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(value))))
const valid = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)
const localDay = now => new Date((now + 8 * 3600) * 1000).toISOString().slice(0, 10)

function json(status, data, headers = {}, head = false, pretty = false) {
  return new Response(head ? null : (pretty ? JSON.stringify(data, null, 2) + '\n' : JSON.stringify(data)), { status, headers: {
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

// 旧版 IE 提交表单时可能没有 Origin。只允许同源 Referer 补足，不接受矛盾的来源信息。
function formOrigin(req, url) {
  const origin = req.headers.get('Origin')
  const ref = req.headers.get('Referer')
  if (req.headers.has('Sec-Fetch-Site') && req.headers.get('Sec-Fetch-Site') !== 'same-origin') return false
  if (origin !== null && origin !== url.origin) return false
  try {
    if (ref !== null && new URL(ref).origin !== url.origin) return false
  } catch { return false }
  return !!(origin || ref)
}

async function getParams(req, form = false) {
  const type = form ? /^application\/x-www-form-urlencoded(?:;|$)/i : /^application\/json(?:;|$)/i
  if (!type.test(req.headers.get('Content-Type') || '') ||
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
    const body = new TextDecoder().decode(bytes.subarray(0, count))
    if (!form) return JSON.parse(body)
    // 一次性表单只接受一份凭据。用途也参与签名，改字段名不能把公开凭据变成 VIP 凭据。
    const m = /^(grant|vipGrant)=([1-9]\d{0,14})\.(\d{10})\.([a-f0-9]{32})\.([a-f0-9]{64})$/.exec(body)
    if (m) return { vip: m[1] === 'vipGrant', id: Number(m[2]), expires: Number(m[3]), nonce: m[4], signature: m[5] }
  } catch { return }
}

// 只允许部署时列出的页面资源。阻止旧下载路径、编码别名及分片请求回落到 ASSETS。
export function resourceKind(path) {
  let p
  try { p = decodeURIComponent(path) } catch { return 'private' }
  if (/[\\%\x00-\x1f]/.test(p) || /\/\.{1,2}(?:\/|$)|\/\//.test(p) ||
      /%(?:2f|5c)/i.test(path)) return 'private'
  if (/^\/(?:src|tools|cloudflare|_parts|_worker\.js|_headers|_routes\.json|\.git|\.vitepress)(?:\/|$)/i.test(p) ||
      (/\.(?:exe|bin)(?:\/|$)/i.test(p) && !/^\/[^/]+\.exe$/i.test(p))) return 'private'
  if (/^\/json\//i.test(p) && p !== '/json/sys.json') return 'private'
  if (/^\/(?:img|assets|json)\/|^\/(?:vp-icons\.css|hashmap\.json)$/.test(p)) return 'asset'
  if (/^\/[^/]+\.(?!html$)[^/]+$/i.test(p) && p !== '/favicon.ico' && p !== '/robots.txt') return 'download'
  return 'page'
}

// 开放区间可能彼此重叠。IDM 取到所需分段后就会断开，不预扣每条连接到 EOF 的全部字节。
function rangeMeter(db, local, key, size, plan) {
  let credit = plan.reserved
  let remaining = plan.length - credit
  const limit = size * LINK_USES
  async function reserve(n) {
    if (db) return sql(db, 'UPDATE mt_access SET bytes=bytes+? WHERE key=? AND bytes+?<=? RETURNING bytes',
      n, key, n, limit)
    const item = local.get(key)
    if (!item || item.bytes + n > limit) return false
    item.bytes += n
    return true
  }
  // 即使上游一次返回整个文件，也等上一段写完后再预订下一段。
  async function send(chunk, write) {
    let offset = 0
    while (offset < chunk.byteLength) {
      if (!credit) {
        const added = Math.min(remaining, plan.reserved)
        if (!added || !await reserve(added)) throw Error('Download byte limit reached')
        remaining -= added
        credit = added
      }
      const count = Math.min(credit, chunk.byteLength - offset)
      // Workers 在网络断开时可能抛错。只在写入成功后扣除本段额度。
      await write(chunk.subarray(offset, offset + count))
      offset += count
      credit -= count
    }
  }
  async function cancel() {
    // 下载器收到自己的分段后会主动断开。退还已经预订但尚未写出的字节。
    if (!credit) return
    const unused = credit
    credit = 0
    if (!db) {
      const item = local.get(key)
      if (item) item.bytes -= unused
      return
    }
    try {
      await sql(db, 'UPDATE mt_access SET bytes=bytes-? WHERE key=? AND bytes>=? RETURNING bytes', unused, key, unused)
    } catch { console.warn('MineTool: range quota refund unavailable') }
  }
  return { send, cancel }
}

// 用数据库原子限次。无绑定的预览环境使用实例限流；已绑定的共享限额不可用时暂停下载，不影响网页。
async function consume(db, local, key, now, expires, limit, plan = null, size = 0) {
  const probe = plan && !plan.length
  // uses 记录实际数据请求数，full 记录从头开始的次数。非零段先到时预占第一轮，
  // 随后到达的第 0 段补齐本轮，不会重复扣减。签发限流仍逐次计数。
  const start = Number(!plan || plan.start === 0)
  const maxTransfers = plan ? MAX_TRANSFERS : limit
  const maxBytes = size * limit
  const bytes = plan?.reserved || 0
  const used = row => plan ? Math.max(row.full, Math.ceil(row.bytes / size)) : row.uses
  function probeUses(row) {
    if (!row) return 0
    return row.uses >= maxTransfers || row.bytes >= maxBytes ? false : used(row)
  }
  if (!db) {
    let item = local.get(key)
    if (item && item.expires <= now) item = null
    if (probe) return probeUses(item)
    if (!item && local.size >= 4096) {
      for (const [id, row] of local) if (row.expires <= now) local.delete(id)
      if (local.size >= 4096) return null
    }
    item ??= { expires, uses: 0, full: 0, bytes: 0 }
    if (item.uses >= maxTransfers || item.full + start > limit || item.bytes + bytes > maxBytes) return false
    item.uses++
    item.full += start
    item.bytes += bytes
    local.set(key, item)
    return used(item)
  }
  try {
    if (probe) {
      const row = await sql(db, 'SELECT uses,full,bytes FROM mt_access WHERE key=?', key)
      return probeUses(row)
    }
    const row = await sql(db, `INSERT INTO mt_access(key,expires,uses,full,bytes) VALUES(?,?,1,?,?)
      ON CONFLICT(key) DO UPDATE SET uses=uses+1, full=full+excluded.full, bytes=bytes+excluded.bytes
      WHERE uses<? AND full+excluded.full<=? AND bytes+excluded.bytes<=? RETURNING uses,full,bytes`,
    key, expires, start, bytes, maxTransfers, limit, maxBytes)
    if (!row) return false
    if (key.startsWith('r:') && row.uses === 1) {
      // Maintenance is best effort; it must not undo an already recorded reservation.
      try { await batch(db, [
        ['DELETE FROM mt_access WHERE key IN (SELECT key FROM mt_access WHERE expires<=? LIMIT 64)', now],
        ['DELETE FROM mt_download_starts WHERE ticket IN (SELECT ticket FROM mt_download_starts WHERE expires<=? LIMIT 64)', now - 3600]
      ]) }
      catch { console.warn('MineTool: quota cleanup unavailable') }
    }
    return used(row)
  } catch {
    // A configured shared quota that cannot be checked must not silently become
    // one independent quota per Cloudflare isolate. Ordinary pages do not use D1.
    console.warn('MineTool: shared quota unavailable')
    return null
  }
}

// 先原子预留次数，首片读取失败时退回，避免并行请求同时拿到最后一次额度。
async function refund(db, local, key, plan) {
  const start = Number(plan.start === 0)
  if (!db) {
    const item = local.get(key)
    if (item?.uses) {
      item.uses--
      item.full -= start
      item.bytes -= plan.reserved
    }
    return
  }
  try {
    await sql(db, 'UPDATE mt_access SET uses=uses-1,full=full-?,bytes=bytes-? WHERE key=? AND uses>0 RETURNING uses',
      start, plan.reserved, key)
  } catch { console.warn('MineTool: download quota refund unavailable') }
}

// Classification follows the actual private guard first, then API dispatch,
// public exceptions for favicon/robots, then the normal resource decision.
function requestType(path) {
  const kind = resourceKind(path)
  if (kind === 'private') return kind
  if (path.startsWith('/api/')) return 'api'
  if (path === '/favicon.ico' || path === '/robots.txt') return 'asset'
  return kind
}

function detailDelta(day, item) {
  return ['INSERT INTO mt_usage_detail(day,' + detailColumns.join(',') + ') VALUES(' +
    ['?', ...detailColumns.map(() => '?')].join(',') + ') ON CONFLICT(day) DO UPDATE SET ' +
    detailColumns.map(c => c + '=' + c + '+excluded.' + c).join(','),
    day, ...detailColumns.map(column => item.detail[column] || 0)]
}

const totalColumns = ['requests', 'blocked', 'downloads']
const aggregateColumns = [...totalColumns, ...detailColumns]
const summed = columns => columns.join('+')
const typeRequests = summed(requestTypes.map(type => type + '_requests'))
const typeBlocks = summed(requestTypes.map(type => type + '_blocked'))
const reasonBlocks = summed(blockReasons.map(reason => 'reason_' + reason))
// Validate each existing daily row, not only the range sum: a corrupt day
// must not be hidden by valid values on another day or yield fake history.
const invalidDaily = [
  ...aggregateColumns.map(column => "(typeof(" + column + ")<>'integer' OR " + column + '<0 OR ' + column + '>9007199254740991)'),
  'blocked>requests',
  ...requestTypes.map(type => type + '_blocked>' + type + '_requests'),
  '(' + typeRequests + ')>requests',
  '(' + typeBlocks + ')>blocked',
  'blocked-(' + typeBlocks + ')>requests-(' + typeRequests + ')',
  '(' + typeBlocks + ')<>(' + reasonBlocks + ')'
].join(' OR ')
async function usageDetail(db, dates, explicitRange) {
  // Exactly 1-30 bound calendar days. A generated day set and two LEFT JOINs
  // handle days with no data and read totals/classification in one consistent
  // SQL snapshot. No full history scan, write, or synthetic legacy detail.
  const row = await sql(db, 'WITH dates(day) AS (VALUES ' + dates.map(() => '(?)').join(',') + '), daily AS (SELECT ' +
    totalColumns.map(column => 'COALESCE(u.' + column + ',0) AS ' + column).join(',') + ',' +
    detailColumns.map(column => 'COALESCE(d.' + column + ',0) AS ' + column).join(',') +
    ' FROM dates x LEFT JOIN mt_usage u ON u.day=x.day LEFT JOIN mt_usage_detail d ON d.day=x.day)' +
    ' SELECT ' + aggregateColumns.map(column => 'SUM(' + column + ') AS ' + column).join(',') +
    ', MAX(CASE WHEN ' + invalidDaily + ' THEN 1 ELSE 0 END) AS invalid FROM daily', ...dates)
  if (!row || row.invalid !== 0) throw Error('Inconsistent daily usage')
  const day = dates[dates.length - 1]
  const count = key => {
    const value = row?.[key] ?? 0
    if (!Number.isSafeInteger(value) || value < 0) throw Error('Invalid usage count')
    return value
  }
  const requests = count('requests'), blocked = count('blocked'), downloads = count('downloads')
  const types = Object.fromEntries(requestTypes.map(type => [type, {
    requests: count(type + '_requests'), blocked: count(type + '_blocked')
  }]))
  const reasons = Object.fromEntries(blockReasons.map(reason => [reason, count('reason_' + reason)]))
  const unclassified = {
    requests: requests - Object.values(types).reduce((sum, item) => sum + item.requests, 0),
    blocked: blocked - Object.values(types).reduce((sum, item) => sum + item.blocked, 0)
  }
  const unclassifiedBlocked = blocked - Object.values(reasons).reduce((sum, n) => sum + n, 0)
  const unclassifiedValues = [unclassified.requests, unclassified.blocked, unclassifiedBlocked]
  if (unclassifiedValues.some(n => n < 0) ||
      blocked > requests || unclassified.blocked > unclassified.requests ||
      Object.values(types).some(item => item.blocked > item.requests) ||
      unclassified.blocked !== unclassifiedBlocked) throw Error('Inconsistent usage breakdown')
  const result = { date: day, requests, blocked, downloads, types, reasons, unclassified, unclassifiedBlocked }
  if (explicitRange) result.range = { days: dates.length, start: dates[0], end: day, timezone: 'Asia/Shanghai' }
  return result
}

// Count only events that reached this Worker. Flush a combined daily delta
// plus deduplicated transfer starts in one D1 transaction per isolate window.
// The start trigger makes cross-isolate retries atomic; moving an earlier day
// handles out-of-order flushes around midnight. Historical UTC mt_blocks rows
// remain available but are not mixed into the new China-local counters.
function usageRecorder() {
  const states = new WeakMap()
  async function flush(db, state) {
    const rows = [...state.pending]
    state.pending.clear()
    state.scheduled = false
    // D1 batch uses small bound-parameter statements; a failed transaction is
    // not blindly retried because a timed-out commit may have succeeded.
    const groups = []
    for (const [day, item] of rows) {
      if (item.requests) groups.push([[`INSERT INTO mt_usage(day,requests,blocked) VALUES(?,?,?)
        ON CONFLICT(day) DO UPDATE SET requests=requests+excluded.requests, blocked=blocked+excluded.blocked`,
        day, item.requests, item.blocked], detailDelta(day, item)])
      // 30 rows = 90 parameters, under D1's 100 bound-parameter limit.
      const starts = [...item.starts]
      for (let i = 0; i < starts.length; i += 30) {
        const chunk = starts.slice(i, i + 30)
        groups.push([['INSERT INTO mt_download_starts(ticket,day,expires) VALUES' + chunk.map(() => '(?,?,?)').join(',') +
          ' ON CONFLICT(ticket) DO UPDATE SET day=excluded.day WHERE excluded.day<mt_download_starts.day',
          ...chunk.flatMap(([ticket, expires]) => [ticket, day, expires])]])
      }
    }
    if (!groups.length) return
    try {
      let statements = []
      // Keep totals and breakdown together even at a chunk boundary. Otherwise
      // a crash between separate batches would permanently fake old traffic.
      for (const group of groups) {
        if (statements.length + group.length > 50) {
          await batch(db, statements)
          statements = []
        }
        statements.push(...group)
      }
      if (statements.length) await batch(db, statements)
      state.retryAt = 0
    } catch {
      state.retryAt = Date.now() + 5000
      console.warn('MineTool: usage counter unavailable')
    }
  }
  const stateFor = db => {
    let state = states.get(db)
    if (!state) states.set(db, state = { pending: new Map(), scheduled: false, retryAt: 0 })
    return state
  }
  return {
    unavailable(db) { return Date.now() < stateFor(db).retryAt },
    async record(db, day, metrics, ctx) {
      const state = stateFor(db)
      if (Date.now() < state.retryAt) return
      const forDay = date => {
        let row = state.pending.get(date)
        if (!row) state.pending.set(date, row = { requests: 0, blocked: 0, starts: new Map(), detail: Object.create(null) })
        return row
      }
      const item = forDay(day)
      item.requests += 1
      item.blocked += metrics.blocked
      const add = column => { item.detail[column] = (item.detail[column] || 0) + 1 }
      add(metrics.type + '_requests')
      if (metrics.blocked) {
        add(metrics.type + '_blocked')
        add('reason_' + metrics.reason)
      }
      if (metrics.start) forDay(metrics.start.day).starts.set(metrics.start.ticket, metrics.start.expires)
      if (!ctx?.waitUntil) return flush(db, state)
      if (state.scheduled) return
      state.scheduled = true
      ctx.waitUntil(new Promise(resolve => setTimeout(resolve, 250)).then(() => flush(db, state)))
    }
  }
}

export function createGuard(entries, secret, systems = []) {
  const files = new Map([...entries].map(([name, f]) => [name, { ...f, name }]))
  const byId = new Map([...files.values()].map(f => [f.id, f]))
  const local = new Map()
  const usage = usageRecorder()
  let key
  return async function guard(req, env, serve, now = () => Math.floor(Date.now() / 1000), ctx) {
    const clock = typeof now === 'function' ? now : () => now
    const nowFixed = clock()
    const url = new URL(req.url)
    const route = url.pathname.replace(/\/$/, '')
    const lite = liteRoute(url.pathname, req.headers.get('User-Agent'))
    const db = env.DOWNLOAD_DB
    const day = localDay(nowFixed)
    if (lite === 'usage' || route === '/api/usage' || route === '/api/usage/detail') {
      const head = req.method === 'HEAD'
      const noStats = () => lite ? liteUsage(null, head) : json(503, { error: 'COUNTER_UNAVAILABLE' }, {}, head, true)
      if (req.method !== 'GET' && !head) return json(405, { error: 'METHOD_NOT_ALLOWED' }, { Allow: 'GET, HEAD' }, false, true)
      const requestedDays = route === '/api/usage/detail' ? url.searchParams.getAll('days') : []
      if (requestedDays.length > 1 || (requestedDays.length && !allowedUsageDays.has(requestedDays[0]))) {
        return json(400, { error: 'INVALID_DAYS' }, {}, head, true)
      }
      try {
        if (!db || usage.unavailable(db)) return noStats()
        if (route === '/api/usage/detail') {
          const days = requestedDays.length ? Number(requestedDays[0]) : 1
          const dates = Array.from({ length: days }, (_, index) => localDay(nowFixed - (days - 1 - index) * 86400))
          return json(200, await usageDetail(db, dates, Boolean(requestedDays.length)), { 'X-Usage-Consistency': 'best-effort-persisted' }, head, true)
        }
        const row = await sql(db, 'SELECT requests, blocked, downloads FROM mt_usage WHERE day=?', day)
        const totals = { date: day, requests: row?.requests ?? 0, blocked: row?.blocked ?? 0, downloads: row?.downloads ?? 0 }
        if (lite) return liteUsage(totals, head)
        return json(200, totals,
          { 'X-Usage-Consistency': 'best-effort-persisted' }, head, true)
      } catch {
        return noStats()
      }
    }

    const metrics = { type: requestType(url.pathname), blocked: 0, reason: null, start: null }
    try {
      return await handle(req, url, db, serve, nowFixed, route, metrics, clock, lite)
    } finally {
      if (db && route !== '/usage' && route !== '/usage.html') await usage.record(db, day, metrics, ctx)
    }
  }

  async function handle(req, url, db, serve, now, route, metrics, clock, lite) {
    const path = url.pathname
    const read = req.method === 'GET' || req.method === 'HEAD'
    const head = req.method === 'HEAD'
    const form = path === '/api/download/lite'
    const methodError = allow => json(405, { error: 'METHOD_NOT_ALLOWED' }, { Allow: allow }, head)
    const unavailable = () => form ? liteError(503, '下载暂不可用，请稍后重试。', { 'Retry-After': '5' })
      : json(503, { ok: false, error: 'DOWNLOAD_TEMPORARILY_UNAVAILABLE' }, { 'Retry-After': '5' }, head)
    function block(reason, status = 403, headers = {}) {
      metrics.blocked = 1
      metrics.reason = reason
      return blockedResponse(req, status, headers)
    }
    function denied(reason, status, data, headers = {}) {
      metrics.blocked = 1
      metrics.reason = reason
      if (form) return liteError(status, status === 429 ? '下载请求过于频繁，请稍后再试。'
        : '下载申请无效或已过期，请启用 Cookie 并重新打开工具列表。', headers)
      return json(status, data, headers, head)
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
    if (lite && !read) return methodError('GET, HEAD')
    if (lite === 'sys') return liteSystems(systems, head)
    if (!lite && !form && kind !== 'download' && route !== '/api/download') return null

    const secure = url.protocol === 'https:'
    const cookieName = secure ? '__Host-mt' : 'mt_dev'
    const cookie = req.headers.get('Cookie')?.split(';').map(s => s.trim()).find(s => s.startsWith(cookieName + '='))?.slice(cookieName.length + 1)
    const ip = req.headers.get('CF-Connecting-IP') || 'local'
    const sessionCookie = session => cookieName + '=' + session + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=3600' + (secure ? '; Secure' : '')
    key ??= crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])
    const sign = async bytes => hex(new Uint8Array(await crypto.subtle.sign('HMAC', await key, bytes)))
    const formData = (session, id, expires, nonce, vip) => encoder.encode(JSON.stringify(
      [vip ? 'lite-vip' : 'lite', url.origin, session, ip, id, expires, nonce]))
    if (lite === 'home') {
      const session = valid(cookie) ? cookie : random()
      const expires = now + FORM_SECONDS
      const grants = new Map()
      for (const file of files.values()) {
        if (head) break
        const nonce = random().slice(0, 32)
        const mac = await sign(formData(session, file.id, expires, nonce, file.isVip))
        grants.set(file.id, [file.id, expires, nonce, mac].join('.'))
      }
      return liteTools([...files.values()], grants, { head, nonce: random().slice(0, 32), headers: { 'Set-Cookie': sessionCookie(session) } })
    }
    const payload = (file, session, ticket) => encoder.encode(JSON.stringify(
      [url.origin, file.name, file.etag, session, ip, ticket]))

    if (kind === 'download') {
      const file = files.get(decodeURIComponent(path.slice(1)))
      const match = /^\?ticket=(\d{10}\.[a-f0-9]{32})\.([a-f0-9]{64})$/.exec(url.search)
      if (!file || !read || !match || !valid(cookie) || path !== '/' + encodeURIComponent(file.name)) return block('download')
      const expires = Number(match[1].slice(0, 10))
      const signature = Uint8Array.from(match[2].match(/../g), h => parseInt(h, 16))
      if (!await crypto.subtle.verify('HMAC', await key, signature, payload(file, cookie, match[1]))) return block('ticket')
      if (expires <= now) return block('ticket', 403, linkHeaders(expires, LINK_USES))
      const plan = planDownload(req.method, req.headers, file.name, file.size, '"' + file.etag + '"')
      if (plan.status === 416) return block('range', 416, plan.headers)
      const quota = 't:' + match[1]
      const probe = head || plan.status === 304
      const open = !probe && plan.status === 206 && /^bytes=\d+-$/.test(req.headers.get('Range') || '')
      plan.reserved = open ? Math.min(plan.length, Math.max(1, Math.floor(file.size / SEGMENTS))) : plan.length
      const used = await consume(db, local, quota, now, expires, LINK_USES, plan, file.size)
      if (used === null) return unavailable()
      if (used === false) return block('replay', 403, linkHeaders(expires, LINK_USES))
      Object.assign(plan.headers, linkHeaders(expires, used))
      if (plan.reserved < plan.length) plan.meter = rangeMeter(db, local, quota, file.size, plan)
      let started = false
      try {
        const response = await serve(file, plan)
        if (!probe && response.body && (response.status === 200 || response.status === 206)) {
          started = true
          metrics.start = { ticket: match[1], expires, day: localDay(clock()) }
        }
        return response
      } finally {
        if (!probe && !started) await refund(db, local, quota, plan)
      }
    }

    if (req.method !== 'POST') return methodError('POST')
    const trusted = form ? formOrigin(req, url) :
      req.headers.get('Origin') === url.origin && (!req.headers.has('Sec-Fetch-Site') || sameSite(req, url))
    if (!trusted) {
      return denied('origin', 403, { error: 'ORIGIN_DENIED' })
    }
    const params = await getParams(req, form)
    if (form) {
      if (url.search || !valid(cookie) || !params || params.expires <= now ||
          !await crypto.subtle.verify('HMAC', await key, Uint8Array.from(params.signature.match(/../g), h => parseInt(h, 16)),
            formData(cookie, params.id, params.expires, params.nonce, params.vip))) return denied('ticket', 403)
    } else if (!params || !Number.isSafeInteger(params.id) || typeof params.vip !== 'boolean') {
      return json(400, { error: 'INVALID_TOOL' })
    }
    const file = byId.get(params.id)
    if (!file) return form ? denied('download', 403) : json(400, { error: 'INVALID_TOOL' })
    // 按站主要求保留本地 VIP 标记。这只是界面权限，不能证明真实身份。
    if (file.isVip && params.vip !== true) return denied('vip', 403, { error: 'VIP_REQUIRED' })
    const bucket = Math.floor(now / 60)
    const client = 'r:' + await digest(JSON.stringify([secret, ip, bucket]))
    const allowed = await consume(db, local, client, now, (bucket + 1) * 60, 12)
    if (allowed === null) return unavailable()
    if (!allowed) {
      return denied('rate', 429, { error: 'RATE_LIMITED' }, { 'Retry-After': String(60 - now % 60) })
    }
    if (form) {
      const first = await consume(db, local, 'lite:' + params.nonce, now, params.expires, 1)
      if (first === null) return unavailable()
      if (!first) return denied('replay', 403)
    }
    const session = valid(cookie) ? cookie : random()
    const expiresAt = now + LINK_SECONDS
    const ticket = expiresAt + '.' + random().slice(0, 32)
    const signature = await sign(payload(file, session, ticket))
    const link = '/' + encodeURIComponent(file.name) + '?ticket=' + ticket + '.' + signature
    const headers = { ...linkHeaders(expiresAt), 'Set-Cookie': sessionCookie(session) }
    if (form) return new Response(null, { status: 303, headers: {
      ...headers, Location: link, 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer'
    } })
    return json(200, { ok: true, url: link, expiresAt, maxUses: LINK_USES }, headers)
  }
}
