// 开发服务器和 Pages Worker 使用相同的文件名、缓存和单段 Range 规则。
function byteRange(value, size) {
  // 仅接受单段字节区间；未知和多段请求不退化成整文件传输。
  if (!value) return null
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
  // 老版 IE 读取 ASCII filename，现代浏览器优先使用 UTF-8 filename*。
  const fallback = /^[a-z0-9 ._()+-]+\.exe$/i.test(name) ? name : 'MineTool.exe'
  const headers = {
    'Content-Type': 'application/octet-stream',
    'Content-Disposition': `attachment; filename="${fallback}"; filename*=UTF-8''${encodeURIComponent(name).replace(/'/g, '%27')}`,
    'Accept-Ranges': 'bytes',
    'Cache-Control': 'private, no-store, no-transform',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    ETag: etag
  }
  const tags = requestHeaders.get('If-None-Match')?.split(',').map(v => v.trim().replace(/^W\//, ''))
  if (tags?.includes('*') || tags?.includes(etag)) return { status: 304, headers }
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
