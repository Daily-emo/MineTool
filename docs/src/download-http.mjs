// 开发服务器和 Pages Worker 使用相同的文件名、缓存和单段 Range 规则。
export function downloadName(pathname) {
  const match = /^\/(?:(?:tools|src)\/)?([^/]+)$/.exec(pathname)
  if (!match) return
  let name
  try { name = decodeURIComponent(match[1]) } catch { return }
  if (!name.includes('.') || name.startsWith('.') || /[/\\:\0]/.test(name)) return
  return name
}

function byteRange(value, size) {
  // 不支持多段请求时按 HTTP 语义退回完整响应。
  if (!value || !/^bytes=/i.test(value) || value.includes(',')) return null
  const match = /^bytes=(\d*)-(\d*)$/i.exec(value)
  if (!match || (!match[1] && !match[2])) return false
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]))
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1
  return start <= end ? { start, end } : false
}

export function planDownload(method, requestHeaders, name, size, etag) {
  if (method !== 'GET' && method !== 'HEAD') {
    return { status: 405, headers: { Allow: 'GET, HEAD' } }
  }
  const headers = {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': "attachment; filename*=UTF-8''" + encodeURIComponent(name).replace(/'/g, '%27'),
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'public, max-age=0, must-revalidate, no-transform',
    'X-Content-Type-Options': 'nosniff',
    ETag: etag
  }
  if (requestHeaders.get('If-None-Match') === etag) return { status: 304, headers }
  const validator = requestHeaders.get('If-Range')
  const range = validator && validator !== etag ? null : byteRange(requestHeaders.get('Range'), size)
  if (range === false) {
    headers['Content-Range'] = 'bytes */' + size
    return { status: 416, headers }
  }
  const { start, end } = range || { start: 0, end: size - 1 }
  const length = end - start + 1
  headers['Content-Length'] = String(length)
  if (range) headers['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size
  return { status: range ? 206 : 200, headers, start, end, length: method === 'HEAD' ? 0 : length }
}
