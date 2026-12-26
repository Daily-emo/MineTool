// A single active request also prevents first-visit ticket cookies from racing each other.
// No request runs during SSR; a departed page can never start a late download.
export function cardDownloads({ issue, activate, notify, busy, origin, timeoutMs = 15000 }) {
  let current = null
  function cancel() {
    if (!current) return
    const previous = current
    current = null
    clearTimeout(previous.timer)
    previous.controller.abort()
    busy(null)
  }
  async function request(id, vip) {
    if (current) return
    const op = { controller: new AbortController(), timer: null }
    current = op
    busy(id)
    try {
      op.timer = setTimeout(() => op.controller.abort(), timeoutMs)
      const res = await issue('/api/download', {
        method: 'POST', credentials: 'same-origin', mode: 'same-origin',
        redirect: 'error', cache: 'no-store', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id, vip: Boolean(vip) }), signal: op.controller.signal
      })
      if (op !== current) return
      if (res.status === 429) return notify('下载过于频繁，请稍后再试')
      if (res.status === 403) return notify('下载申请被拒绝，请检查访问权限')
      if (!res.ok) throw Error()
      const result = await res.json()
      if (op !== current) return
      const raw = result?.url
      if (result?.ok !== true || typeof raw !== 'string' || !raw.startsWith('/') || raw.startsWith('//')) throw Error()
      const link = new URL(raw, origin())
      if (link.origin !== origin() || !/^\/[^/]+\.exe$/i.test(link.pathname) ||
          link.hash || !link.searchParams.get('ticket') || link.searchParams.size !== 1) throw Error()
      if (op.controller.signal.aborted) throw Error()
      activate(link.href)
    } catch {
      if (current === op) notify(op.controller.signal.aborted ? '下载申请超时，请重试' : '暂时无法下载，请稍后重试')
    } finally {
      clearTimeout(op.timer)
      if (current === op) { current = null; busy(null) }
    }
  }
  return { request, cancel }
}
