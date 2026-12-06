import { normalizeConfig, resolveUpstreamUrl, statusView } from './config.mjs';
import { classifyRoute } from './policy.mjs';
import { forwardApi, probeHealth, proxyCover } from './proxy.mjs';
import { createRateLimiter } from './ratelimit.mjs';
import { createRoomStore } from './rooms.mjs';
import { AppError, readBody, replyJson, requireWebSpeak } from './util.mjs';

export default async function activate({
  dataDir,
  config = {},
  publicConfig = {},
  events,
  signal,
  log = () => {},
  fetchImpl = fetch,
  lookupFn
} = {}) {
  const cfg = normalizeConfig(config, publicConfig);
  const rooms = createRoomStore({ dataDir, log });
  await rooms.load();
  const limiter = createRateLimiter({ maxRequests: cfg.rateLimitPerMinute });

  const onJoined = (payload) => {
    const ctx = payload?.context ?? payload;
    if (ctx?.scope?.key && ctx?.self?.id) {
      rooms.touchParticipant(ctx);
    }
  };
  const onChanged = (payload) => {
    const ctx = payload?.context ?? payload;
    if (ctx?.scope?.key && ctx?.self?.id) {
      rooms.touchParticipant(ctx);
    }
  };
  const onLeft = (payload) => {
    if (payload?.scopeKey && payload?.selfId) {
      rooms.removeParticipant({ scopeKey: payload.scopeKey, selfId: payload.selfId });
    }
  };

  events?.on?.('participantJoined', onJoined);
  events?.on?.('contextChanged', onChanged);
  events?.on?.('participantLeft', onLeft);

  if (!cfg.configured) {
    log('info', 'community.webspeak-tsbot started in unconfigured state; awaiting serverConfig.baseUrl');
  }

  let stopped = false;
  async function stop() {
    if (stopped) return;
    stopped = true;
    events?.off?.('participantJoined', onJoined);
    events?.off?.('contextChanged', onChanged);
    events?.off?.('participantLeft', onLeft);
    limiter.close();
    await rooms.close();
  }
  signal?.addEventListener('abort', () => {
    void stop();
  }, { once: true });

  async function handle(req, res) {
    try {
      const wsContext = requireWebSpeak(req);
      const parsed = new URL(req.url || '/', 'http://app.local');
      const method = String(req.method || 'GET').toUpperCase();
      const pathname = parsed.pathname;

      if (pathname === '/api/webspeak/status') {
        if (method !== 'GET' && method !== 'HEAD') {
          throw new AppError('METHOD_NOT_ALLOWED', 'Method not allowed', 405);
        }
        const roomInfo = rooms.info(wsContext, cfg.controlPolicy);
        replyJson(res, statusView(cfg, wsContext, roomInfo));
        return;
      }

      if (pathname === '/api/webspeak/health') {
        if (method !== 'GET' && method !== 'HEAD') {
          throw new AppError('METHOD_NOT_ALLOWED', 'Method not allowed', 405);
        }
        const upstreamBase = resolveUpstreamUrl(cfg, wsContext);
        if (!upstreamBase) {
          replyJson(res, { reachable: false, code: 'UNCONFIGURED' }, 503);
          return;
        }
        const result = await probeHealth({ upstreamBase, cfg, shutdownSignal: signal, fetchImpl });
        replyJson(res, result, result.reachable ? 200 : 502);
        return;
      }

      if (pathname === '/api/webspeak/cover') {
        if (method !== 'GET' && method !== 'HEAD') {
          throw new AppError('METHOD_NOT_ALLOWED', 'Method not allowed', 405);
        }
        await proxyCover(req, res, {
          rawUrl: parsed.searchParams.get('url') || '',
          cfg,
          shutdownSignal: signal,
          fetchImpl,
          lookupFn
        });
        return;
      }

      if (pathname === '/api/webspeak/host/claim') {
        if (method !== 'POST') {
          throw new AppError('METHOD_NOT_ALLOWED', 'Method not allowed', 405);
        }
        if (cfg.controlPolicy !== 'host') {
          throw new AppError('HOST_MODE_DISABLED', 'Control policy is not set to host mode', 400);
        }
        const claimed = rooms.claimHost(wsContext);
        if (!claimed.ok) {
          throw new AppError(claimed.code, 'Unable to claim room host', 409);
        }
        replyJson(res, claimed);
        return;
      }

      if (pathname === '/api/webspeak/host/transfer') {
        if (method !== 'POST') {
          throw new AppError('METHOD_NOT_ALLOWED', 'Method not allowed', 405);
        }
        if (cfg.controlPolicy !== 'host') {
          throw new AppError('HOST_MODE_DISABLED', 'Control policy is not set to host mode', 400);
        }
        const bodyRaw = await readBody(req, 16 * 1024);
        let parsedBody = {};
        try {
          parsedBody = JSON.parse(bodyRaw.toString('utf8') || '{}');
        } catch {
          throw new AppError('INVALID_JSON', 'Invalid JSON body', 400);
        }
        const transferred = rooms.transferHost(wsContext, parsedBody?.targetId);
        if (!transferred.ok) {
          const status = transferred.code === 'NOT_HOST' ? 403 : 404;
          throw new AppError(transferred.code, 'Unable to transfer room host', status);
        }
        replyJson(res, transferred);
        return;
      }

      if (!pathname.startsWith('/api/') && pathname !== '/api') {
        throw new AppError('ROUTE_NOT_FOUND', 'Route not found', 404);
      }

      const apiPath = pathname === '/api' ? '/' : pathname.slice(4);
      const route = classifyRoute(method, apiPath, cfg);
      if (route.action === 'invalid' || route.action === 'deny') {
        throw new AppError(route.code, route.message, route.status);
      }

      const rl = limiter.allow(wsContext.scope.key, wsContext.self.id, cfg.rateLimitPerMinute);
      if (!rl.allowed) {
        replyJson(
          res,
          { error: { code: 'RATE_LIMITED', message: 'Too many requests; retry shortly' } },
          429,
          { 'retry-after': String(rl.retryAfterSec) }
        );
        return;
      }

      if (route.action === 'synthetic-auth') {
        rooms.touchParticipant(wsContext);
        replyJson(res, {
          initialized: true,
          authenticated: false,
          must_change_password: false,
          username: '',
          csrf_token: ''
        });
        return;
      }

      if (route.requiresControl && !rooms.canControl(wsContext, cfg.controlPolicy)) {
        const message =
          cfg.controlPolicy === 'readonly'
            ? '当前插件处于只读模式，仅允许浏览与查看状态'
            : '当前仅频道房主可执行播控操作';
        throw new AppError('CONTROL_FORBIDDEN', message, 403);
      }

      const upstreamBase = resolveUpstreamUrl(cfg, wsContext);
      if (!upstreamBase) {
        throw new AppError(
          cfg.configured ? 'UNMAPPED_TARGET' : 'UNCONFIGURED',
          cfg.configured ? '当前 TeamSpeak 服务器未匹配到可用的 TSBot 实例' : '请先在 WebSpeak 后台配置 TSBot 地址',
          503
        );
      }

      rooms.touchParticipant(wsContext);
      await forwardApi(req, res, {
        upstreamBase,
        upstreamPath: apiPath,
        search: parsed.search,
        method,
        route,
        cfg,
        shutdownSignal: signal,
        fetchImpl
      });
    } catch (error) {
      if (!res.headersSent) {
        const e = error instanceof AppError ? error : new AppError('APPLICATION_FAILED', 'Internal plugin error', 500);
        replyJson(res, { detail: e.message, error: { code: e.code, message: e.message } }, e.status);
      } else if (!res.writableEnded) {
        res.end();
      }
    }
  }

  return { handle, stop };
}
