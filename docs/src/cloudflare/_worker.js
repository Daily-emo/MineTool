import { createGuard } from "./download-guard.mjs";
import systems from "../json/sys.json";

const SERVICE_NAME = "MineTool Pages API";
const API_VERSION = "1.1.0";

// 构建时写入文件名、长度、校验值和有序分片列表。请求时无需再获取清单。
const guard = createGuard(__DOWNLOADS__, __TICKET_KEY__, systems);

// 某些静态资源服务会忽略 Range 并返回 200。只转发需要的字节，避免整片读入内存。
async function sliceBody(body, output, start, end, meter) {
  const reader = body.getReader();
  const writer = output.getWriter();
  let offset = 0;
  try {
    while (offset <= end) {
      const { done, value } = await reader.read();
      if (done) throw new Error("Incomplete download part");
      const next = offset + value.byteLength;
      if (next > start) {
        const chunk = value.subarray(Math.max(0, start - offset), end + 1 - offset);
        if (meter) await meter.send(chunk, part => writer.write(part));
        else await writer.write(chunk);
      }
      offset = next;
    }
  } finally {
    writer.releaseLock();
    await reader.cancel();
  }
}

async function fetchPart(env, origin, file, index, start, end, meter) {
  const path = "/_parts/" + file.parts[index] + ".bin";
  const offset = index * file.partSize;
  const size = Math.min(file.partSize, file.size - offset);
  const from = Math.max(0, start - offset);
  const to = Math.min(size - 1, end - offset);
  const headers = new Headers({ "Accept-Encoding": "identity" });
  if (from || to < size - 1) headers.set("Range", "bytes=" + from + "-" + to);
  const response = await env.ASSETS.fetch(new Request(origin + path, { headers }));
  const partial = response.status === 206;
  const expected = partial ? to - from + 1 : size;
  const length = response.headers.get("Content-Length");
  if ((!partial && response.status !== 200) || !response.body || /^text\/html\b/i.test(response.headers.get('Content-Type') || '') ||
      (length !== null && Number(length) !== expected) ||
      (partial && response.headers.get("Content-Range") !== "bytes " + from + "-" + to + "/" + size)) {
    await response.body?.cancel();
    throw new Error("Invalid download part: " + path);
  }
  if (!partial && (from || to < size - 1)) {
    return output => sliceBody(response.body, output, from, to, meter);
  }
  if (meter) return output => sliceBody(response.body, output, 0, expected - 1, meter);
  return output => response.body.pipeTo(output, { preventClose: true });
}

async function download(request, env, file, plan, ctx) {
  const { status, headers, start, end, length } = plan;
  if (!length) return new Response(null, { status, headers });

  const origin = new URL(request.url).origin;
  const first = Math.floor(start / file.partSize);
  const last = Math.floor(end / file.partSize);
  const open = index => fetchPart(env, origin, file, index, start, end, plan.meter);
  // 先检查首片。后续分片按需顺序读取，缺片时中断响应，避免把残缺文件当成下载成功。
  let pipe;
  try {
    pipe = await open(first);
  } catch {
    return new Response("Download unavailable", { status: 502 });
  }
  const stream = new FixedLengthStream(length);
  async function send() {
    await pipe(stream.writable);
    for (let i = first + 1; i <= last; i++) {
      const next = await open(i);
      await next(stream.writable);
    }
    await stream.writable.close();
  }
  const transfer = send().catch(async () => {
    await stream.writable.abort().catch(() => {});
    await plan.meter?.cancel();
  });
  if (plan.meter) ctx?.waitUntil?.(transfer);
  return new Response(stream.readable, { status, headers });
}

function jsonResponse(data, options = {}) {
  const {
    status = 200,
    headers: extraHeaders = {},
    head = false,
  } = options;

  const headers = new Headers(extraHeaders);
  headers.set("Content-Type", "application/json; charset=utf-8");
  headers.set("Cache-Control", "no-store, no-cache, must-revalidate");
  headers.set("Pragma", "no-cache");
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");

  return new Response(head ? null : JSON.stringify(data, null, 2), {
    status,
    headers,
  });
}

function getRequestId(request) {
  return request.headers.get("cf-ray") || crypto.randomUUID();
}

function getEdgeInfo(request, requestId) {
  const cf = request.cf || {};

  return {
    colo: cf.colo || null,
    country: cf.country || null,
    region: cf.region || null,
    asn: Number.isFinite(cf.asn) ? cf.asn : null,
    asOrganization: cf.asOrganization || null,
    city: cf.city || null,
    timezone: cf.timezone || null,
    httpProtocol: cf.httpProtocol || null,
    tlsVersion: cf.tlsVersion || null,
    clientTcpRttMs: Number.isFinite(cf.clientTcpRtt)
      ? cf.clientTcpRtt
      : null,
    clientQuicRttMs: Number.isFinite(cf.clientQuicRtt)
      ? cf.clientQuicRtt
      : null,
    deliveryRateBytesPerSec: Number.isFinite(cf.edgeL4?.deliveryRate)
      ? cf.edgeL4.deliveryRate
      : null,
    rayId: requestId,
  };
}

export default {
  async fetch(request, env, ctx) {
    const requestStartedAt = performance.now();
    const url = new URL(request.url);

    const response = await guard(request, env, (file, plan) => download(request, env, file, plan, ctx), undefined, ctx);
    if (response) return response;
    if (!url.pathname.startsWith("/api/")) return env.ASSETS.fetch(request);
    const requestId = getRequestId(request);

    try {
      if (url.pathname === "/api/health" || url.pathname === "/api/health/") {
        if (request.method !== "GET" && request.method !== "HEAD") {
          return jsonResponse(
            {
              ok: false,
              error: {
                code: "METHOD_NOT_ALLOWED",
                message: "Use GET or HEAD for this endpoint.",
              },
              requestId,
            },
            {
              status: 405,
              headers: { Allow: "GET, HEAD", "X-Request-ID": requestId },
              head: request.method === "HEAD",
            },
          );
        }

        const edge = getEdgeInfo(request, requestId);
        // Select RTT by the negotiated transport protocol.
        // Cloudflare may expose 0 for a transport that was not used.
        const isHttp3 = edge.httpProtocol === "HTTP/3";
        const clientToEdgeRttMs = isHttp3
          ? edge.clientQuicRttMs
          : edge.clientTcpRttMs;
        const clientToEdgeTransport = isHttp3 ? "QUIC" : "TCP";

        const payload = {
          ok: true,
          service: SERVICE_NAME,
          version: API_VERSION,
          timestamp: new Date().toISOString(),
          request: {
            method: request.method,
            path: url.pathname,
            host: url.host,
            protocol: url.protocol.replace(":", ""),
            userAgent: request.headers.get("user-agent") || null,
          },
          edge,
          runtime: {
            platform: "Cloudflare Pages",
            mode: "Advanced Mode (_worker.js)",
            serviceBinding: {
              name: "API_WORKER",
              configured: Boolean(env.API_WORKER),
            },
          },
          timing: {
            serverProcessingMs: null,
            clientToEdgeRttMs,
            clientToEdgeTransport,
            clientTcpRttMs: edge.clientTcpRttMs,
            clientQuicRttMs: edge.clientQuicRttMs,
            deliveryRateBytesPerSec: edge.deliveryRateBytesPerSec,
            scope:
              "serverProcessingMs measures Worker-side request metadata and payload assembly before JSON serialization; clientToEdgeRttMs is Cloudflare's smoothed client-to-edge RTT when available. Neither is full browser end-to-end timing.",
          },
        };

        const serverProcessingMs = Number(
          (performance.now() - requestStartedAt).toFixed(3),
        );
        payload.timing.serverProcessingMs = serverProcessingMs;

        const responseHeaders = {
          "X-Request-ID": requestId,
          "X-Response-Time-Ms": String(serverProcessingMs),
          "Server-Timing": `app;dur=${serverProcessingMs}`,
        };
        if (clientToEdgeRttMs !== null) {
          responseHeaders["X-Client-Edge-RTT-Ms"] = String(clientToEdgeRttMs);
          responseHeaders["X-Client-Edge-Transport"] = clientToEdgeTransport;
        }

        return jsonResponse(payload, {
          headers: responseHeaders,
          head: request.method === "HEAD",
        });
      }

      // Optional private Worker gateway:
      // /api/worker/health -> bound Worker's /health endpoint.
      if (url.pathname.startsWith("/api/worker/")) {
        if (!env.API_WORKER || typeof env.API_WORKER.fetch !== "function") {
          return jsonResponse(
            {
              ok: false,
              error: {
                code: "SERVICE_BINDING_NOT_CONFIGURED",
                message:
                  "Add the API_WORKER Service Binding to this Pages project, then redeploy.",
              },
              requestId,
            },
            {
              status: 503,
              headers: { "X-Request-ID": requestId },
            },
          );
        }

        const targetUrl = new URL(request.url);
        targetUrl.pathname =
          url.pathname.replace(/^\/api\/worker/, "") || "/";
        const initialRequest = new Request(targetUrl.toString(), request);
        const headers = new Headers(initialRequest.headers);

        headers.set("X-Forwarded-Host", url.host);
        headers.set("X-Forwarded-Proto", url.protocol.replace(":", ""));
        headers.set("X-Request-ID", requestId);

        // Set this as a Secret on the Pages project and validate it in the
        // downstream Worker if you want an additional application-level check.
        if (env.INTERNAL_TOKEN) {
          headers.set("X-Internal-Token", env.INTERNAL_TOKEN);
        }

        const forwardedRequest = new Request(initialRequest, { headers });
        return env.API_WORKER.fetch(forwardedRequest);
      }

      return jsonResponse(
        {
          ok: false,
          error: {
            code: "API_NOT_FOUND",
            message: "No API route matches this path.",
          },
          requestId,
        },
        {
          status: 404,
          headers: { "X-Request-ID": requestId },
        },
      );
    } catch {
      return jsonResponse(
        {
          ok: false,
          error: {
            code: "INTERNAL_ERROR",
            message: "The API request could not be completed.",
          },
          requestId,
        },
        {
          status: 500,
          headers: { "X-Request-ID": requestId },
        },
      );
    }
  },
};
