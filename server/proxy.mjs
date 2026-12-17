import dns from 'node:dns/promises';
import { DEFAULT_COVER_HOST_SUFFIXES } from './config.mjs';
import { AppError, isPrivateIp, readBody, replyJson } from './util.mjs';

function combineSignals(req, shutdownSignal, timeoutMs) {
  const reqAbort = new AbortController();
  const onReqClose = () => reqAbort.abort(new Error('Client disconnected'));
  req.once('aborted', onReqClose);
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const parts = [reqAbort.signal, timeoutSignal];
  if (shutdownSignal) parts.push(shutdownSignal);
  return {
    signal: AbortSignal.any(parts),
    cleanup() {
      req.off('aborted', onReqClose);
    }
  };
}

async function readStreamLimited(response, maxBytes) {
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    await response.body?.cancel?.();
    throw new AppError('UPSTREAM_TOO_LARGE', 'Upstream response exceeds configured size limit', 502);
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      total += part.value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new AppError('UPSTREAM_TOO_LARGE', 'Upstream response exceeds configured size limit', 502);
      }
      chunks.push(part.value);
    }
  } finally {
    reader.releaseLock();
  }
  return Buffer.concat(chunks, total);
}

function hostAllowed(hostname, allowedHosts) {
  const host = String(hostname || '').trim().toLowerCase().replace(/\.+$/, '');
  if (!host) return false;
  const list = allowedHosts?.length ? allowedHosts : DEFAULT_COVER_HOST_SUFFIXES;
  return list.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

export async function forwardApi(req, res, { upstreamBase, upstreamPath, search, method, route, cfg, shutdownSignal, fetchImpl = fetch }) {
  const targetUrl = `${upstreamBase}${upstreamPath}${search || ''}`;
  const headers = new Headers();

  const accept = req.headers['accept'];
  if (typeof accept === 'string' && accept.trim()) headers.set('accept', accept);
  const contentType = req.headers['content-type'];
  if (typeof contentType === 'string' && contentType.trim()) headers.set('content-type', contentType);

  if (cfg.apiToken) {
    headers.set('authorization', `Bearer ${cfg.apiToken}`);
  }
  if (route.forwardNeteaseCookie && cfg.allowPersonalNetease) {
    const neteaseCookie = req.headers['x-netease-cookie'];
    if (typeof neteaseCookie === 'string' && neteaseCookie.trim()) {
      headers.set('x-netease-cookie', neteaseCookie.trim());
    }
  }
  if (route.forwardQqCookie && cfg.allowPersonalNetease) {
    const qqCookie = req.headers['x-qqmusic-cookie'];
    if (typeof qqCookie === 'string' && qqCookie.trim()) {
      headers.set('x-qqmusic-cookie', qqCookie.trim());
    }
    const qqSession = req.headers['x-qqmusic-session'];
    if (typeof qqSession === 'string' && qqSession.trim()) {
      headers.set('x-qqmusic-session', qqSession.trim());
    }
  }
  if (route.forwardBilibiliCookie && cfg.allowPersonalNetease) {
    const biliCookie = req.headers['x-bilibili-cookie'];
    if (typeof biliCookie === 'string' && biliCookie.trim()) {
      headers.set('x-bilibili-cookie', biliCookie.trim());
    }
  }

  let bodyBuffer;
  const upper = method.toUpperCase();
  if (upper !== 'GET' && upper !== 'HEAD') {
    bodyBuffer = await readBody(req, cfg.maxRequestBytes);
  }

  const { signal, cleanup } = combineSignals(req, shutdownSignal, cfg.requestTimeoutMs);
  let upstreamResponse;
  try {
    upstreamResponse = await fetchImpl(targetUrl, {
      method: upper,
      headers,
      body: bodyBuffer && bodyBuffer.length ? bodyBuffer : undefined,
      redirect: 'manual',
      signal
    });
  } catch (error) {
    cleanup();
    if (error?.name === 'TimeoutError') {
      throw new AppError('UPSTREAM_TIMEOUT', 'TSBot 后端响应超时', 504);
    }
    throw new AppError('UPSTREAM_UNREACHABLE', '无法连接到 TSBot 后端服务', 502);
  }

  try {
    if (upstreamResponse.status >= 300 && upstreamResponse.status < 400) {
      await upstreamResponse.body?.cancel?.();
      throw new AppError('UPSTREAM_REDIRECT_BLOCKED', 'Upstream redirects are not permitted', 502);
    }

    const limit = route.action === 'asset' ? cfg.maxCoverBytes : cfg.maxResponseBytes;
    const payload = await readStreamLimited(upstreamResponse, limit);

    if (route.action === 'public-config' && upstreamResponse.status >= 200 && upstreamResponse.status < 300) {
      let data = {};
      try {
        data = JSON.parse(payload.toString('utf8'));
      } catch {
        data = {};
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) data = {};
      data.audio_fx_admin_only = Boolean(data.audio_fx_admin_only || !cfg.allowAudioFx);
      if (data.features && typeof data.features === 'object' && !Array.isArray(data.features)) {
        data.features.upload_media_enabled = false;
      }
      replyJson(res, data, upstreamResponse.status);
      return;
    }

    if (route.action === 'public-features' && upstreamResponse.status >= 200 && upstreamResponse.status < 300) {
      let data = {};
      try {
        data = JSON.parse(payload.toString('utf8'));
      } catch {
        data = {};
      }
      if (!data || typeof data !== 'object' || Array.isArray(data)) data = {};
      data.upload_media_enabled = false;
      replyJson(res, data, upstreamResponse.status);
      return;
    }

    const outHeaders = {
      'cache-control': route.action === 'asset' ? 'private, max-age=300' : 'no-store',
      'x-content-type-options': 'nosniff'
    };
    const respType = upstreamResponse.headers.get('content-type');
    if (respType) {
      outHeaders['content-type'] = respType;
    }
    if (!res.headersSent) {
      res.writeHead(upstreamResponse.status, outHeaders);
    }
    if (!res.writableEnded) {
      res.end(upper === 'HEAD' ? undefined : payload);
    }
  } finally {
    cleanup();
  }
}

export async function proxyCover(
  req,
  res,
  { rawUrl, cfg, shutdownSignal, fetchImpl = fetch, lookupFn = (host) => dns.lookup(host, { all: true }) }
) {
  if (!cfg.coverProxyEnabled) {
    throw new AppError('COVER_PROXY_DISABLED', 'Cover proxy is disabled', 403);
  }
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new AppError('INVALID_COVER_URL', 'Invalid cover image URL', 400);
  }

  if (parsed.username || parsed.password) {
    throw new AppError('INVALID_COVER_URL', 'Credentials are not allowed in cover URL', 400);
  }
  if (
    parsed.protocol === 'http:' &&
    (parsed.hostname === 'hdslb.com' ||
      parsed.hostname.endsWith('.hdslb.com') ||
      parsed.hostname === 'y.gtimg.cn' ||
      parsed.hostname.endsWith('.gtimg.cn'))
  ) {
    parsed.protocol = 'https:';
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new AppError('INVALID_COVER_URL', 'Unsupported cover protocol', 400);
  }
  if (parsed.port && parsed.port !== '80' && parsed.port !== '443') {
    throw new AppError('INVALID_COVER_URL', 'Non-standard cover port rejected', 400);
  }
  if (!hostAllowed(parsed.hostname, cfg.coverAllowedHosts)) {
    throw new AppError('COVER_HOST_NOT_ALLOWED', 'Cover host is not in allowlist', 403);
  }

  let addresses;
  try {
    addresses = await lookupFn(parsed.hostname);
  } catch {
    throw new AppError('COVER_DNS_FAILED', 'Unable to resolve cover host', 502);
  }
  if (!Array.isArray(addresses) || addresses.length === 0 || addresses.some((entry) => isPrivateIp(entry?.address))) {
    throw new AppError('COVER_HOST_BLOCKED', 'Cover host resolved to a restricted network address', 403);
  }

  const { signal, cleanup } = combineSignals(req, shutdownSignal, Math.min(cfg.requestTimeoutMs, 10000));
  let upstreamResponse;
  try {
    upstreamResponse = await fetchImpl(parsed.toString(), {
      method: 'GET',
      headers: { accept: 'image/avif,image/webp,image/png,image/jpeg,image/*;q=0.8' },
      redirect: 'error',
      signal
    });
  } catch (error) {
    cleanup();
    if (error?.name === 'TimeoutError') {
      throw new AppError('UPSTREAM_TIMEOUT', 'Cover image fetch timed out', 504);
    }
    throw new AppError('COVER_FETCH_FAILED', 'Failed to fetch cover image', 502);
  }

  try {
    if (!upstreamResponse.ok) {
      await upstreamResponse.body?.cancel?.();
      throw new AppError('COVER_UPSTREAM_ERROR', `Cover upstream returned ${upstreamResponse.status}`, 502);
    }
    const contentType = (upstreamResponse.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!contentType.startsWith('image/') || contentType === 'image/svg+xml') {
      await upstreamResponse.body?.cancel?.();
      throw new AppError('INVALID_COVER_TYPE', 'Cover upstream did not return a raster image', 502);
    }

    const bytes = await readStreamLimited(upstreamResponse, cfg.maxCoverBytes);
    if (!res.headersSent) {
      res.writeHead(200, {
        'content-type': contentType,
        'cache-control': 'private, max-age=3600',
        'x-content-type-options': 'nosniff'
      });
    }
    if (!res.writableEnded) {
      res.end(bytes);
    }
  } finally {
    cleanup();
  }
}

export async function probeHealth({ upstreamBase, cfg, shutdownSignal, fetchImpl = fetch }) {
  const started = Date.now();
  const parts = [AbortSignal.timeout(Math.min(cfg.requestTimeoutMs, 4000))];
  if (shutdownSignal) parts.push(shutdownSignal);
  try {
    const resp = await fetchImpl(`${upstreamBase}/config/public`, {
      method: 'GET',
      headers: cfg.apiToken ? { authorization: `Bearer ${cfg.apiToken}` } : {},
      redirect: 'manual',
      signal: AbortSignal.any(parts)
    });
    const latencyMs = Date.now() - started;
    let data = {};
    if (resp.ok) {
      data = await resp.json().catch(() => ({}));
    } else {
      await resp.body?.cancel?.();
    }
    return {
      reachable: resp.ok,
      status: resp.status,
      latencyMs,
      appName: typeof data?.app_name === 'string' ? data.app_name : ''
    };
  } catch {
    return {
      reachable: false,
      status: 0,
      latencyMs: Date.now() - started,
      appName: ''
    };
  }
}
