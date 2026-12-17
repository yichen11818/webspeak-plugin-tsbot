const READ_EXACT = new Set([
  '/voice/status',
  '/voice/fx',
  '/voice/sleep-timer',
  '/queue',
  '/history',
  '/history/stats',
  '/search',
  '/playlist/detail',
  '/netease/song/url',
  '/netease/search/suggest',
  '/netease/search/hot',
  '/netease/search/default',
  '/netease/playlist/categories',
  '/netease/playlist/hot',
  '/netease/playlist/top',
  '/netease/playlist/highquality',
  '/netease/recommend/playlists',
  '/netease/toplist',
  '/bilibili/search/videos',
  '/bilibili/video/pages',
  '/bilibili/collections/resolve',
  '/bilibili/user/collections',
  '/qqmusic/search',
  '/qqmusic/search/songs',
  '/saved-queues',
  '/sources/ytdlp/search',
  '/sources/local',
  '/kugou/status',
  '/kugou/search',
  '/kugou/playlists',
  '/kugou/fm',
  '/jellyfin/status',
  '/jellyfin/library',
  '/jellyfin/search',
  '/jellyfin/fm'
]);

const PERSONAL_NETEASE_EXACT = new Set([
  '/netease/qr/key',
  '/netease/qr/create',
  '/netease/qr/check',
  '/netease/account',
  '/netease/likelist',
  '/netease/likes',
  '/netease/playlists',
  '/netease/recommend/songs',
  '/netease/personal-fm'
]);

const PERSONAL_QQ_GET_EXACT = new Set([
  '/qqmusic/likes',
  '/qqmusic/user/info',
  '/qqmusic/user/playlists',
  '/qqmusic/user/qr/check'
]);

const PERSONAL_QQ_POST_EXACT = new Set([
  '/qqmusic/user/qr/start',
  '/qqmusic/user/cookie/validate',
  '/qqmusic/user/refresh'
]);

const PERSONAL_BILIBILI_GET_EXACT = new Set([
  '/bilibili/user/qr/check'
]);

const PERSONAL_BILIBILI_POST_EXACT = new Set([
  '/bilibili/user/qr/start',
  '/bilibili/user/cookie/validate'
]);

const WRITE_POST_EXACT = new Set([
  '/voice/play',
  '/voice/pause',
  '/voice/stop',
  '/voice/next',
  '/voice/skip',
  '/voice/previous',
  '/voice/seek',
  '/voice/shuffle',
  '/voice/repeat',
  '/queue',
  '/queue/netease',
  '/queue/qqmusic',
  '/queue/qqmusic/playlist',
  '/queue/bilibili',
  '/queue/bilibili/collection',
  '/queue/reorder',
  '/queue/deduplicate',
  '/queue/shuffle-order',
  '/sources/ytdlp/resolve',
  '/queue/ytdlp',
  '/queue/url',
  '/queue/local',
  '/queue/kugou',
  '/queue/jellyfin',
  '/queue/jellyfin/collection',
  '/resolve/share',
  '/saved-queues'
]);

function hasUnsafePathSegments(rawPathname) {
  if (typeof rawPathname !== 'string' || !rawPathname.startsWith('/')) return true;
  if (rawPathname.includes('\\') || rawPathname.includes('\0') || rawPathname.includes('//')) return true;
  for (const segment of rawPathname.split('/')) {
    if (segment === '.' || segment === '..') return true;
    try {
      const decoded = decodeURIComponent(segment);
      if (decoded.includes('/') || decoded.includes('\\') || decoded.includes('\0') || decoded === '.' || decoded === '..') {
        return true;
      }
    } catch {
      return true;
    }
  }
  return false;
}

function isAdminDenied(pathname) {
  return (
    pathname === '/admin' ||
    pathname.startsWith('/admin/') ||
    pathname === '/auth/login' ||
    pathname === '/auth/change-password' ||
    pathname === '/auth/logout' ||
    pathname === '/qqmusic/login' ||
    pathname.startsWith('/qqmusic/login/') ||
    pathname === '/external' ||
    pathname.startsWith('/external/') ||
    pathname === '/api/manager' ||
    pathname.startsWith('/api/manager/') ||
    pathname === '/manager' ||
    pathname.startsWith('/manager/')
  );
}

export function classifyRoute(method, rawPathname, cfg = {}) {
  const upperMethod = String(method || 'GET').toUpperCase();
  if (hasUnsafePathSegments(rawPathname)) {
    return { action: 'invalid', status: 400, code: 'INVALID_PATH', message: 'Invalid request path' };
  }

  const pathname = rawPathname.length > 1 ? rawPathname.replace(/\/+$/, '') : '/';

  if (isAdminDenied(pathname)) {
    return {
      action: 'deny',
      status: 403,
      code: 'ADMIN_DISABLED',
      message: '管理与账号配置接口已在插件内禁用，请使用 TSBot 独立管理页面操作。'
    };
  }

  if (pathname === '/auth/status') {
    if (upperMethod === 'GET' || upperMethod === 'HEAD') {
      return { action: 'synthetic-auth', requiresControl: false, forwardNeteaseCookie: false };
    }
    return { action: 'deny', status: 405, code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' };
  }

  if (pathname === '/upload/media' || pathname.startsWith('/upload/media/')) {
    return {
      action: 'deny',
      status: 403,
      code: 'UPLOAD_DISABLED',
      message: '网页大文件上传功能已在插件代理中禁用，请使用 TSBot 独立控制台操作。'
    };
  }

  if (pathname === '/config/public') {
    if (upperMethod === 'GET' || upperMethod === 'HEAD') {
      return { action: 'public-config', requiresControl: false, forwardNeteaseCookie: false };
    }
    return { action: 'deny', status: 403, code: 'ADMIN_DISABLED', message: 'Configuration writes are disabled' };
  }

  if (pathname === '/features') {
    if (upperMethod === 'GET' || upperMethod === 'HEAD') {
      return { action: 'public-features', requiresControl: false, forwardNeteaseCookie: false };
    }
    return { action: 'deny', status: 405, code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' };
  }

  if (pathname.startsWith('/assets/')) {
    if (upperMethod !== 'GET' && upperMethod !== 'HEAD') {
      return { action: 'deny', status: 403, code: 'ADMIN_DISABLED', message: 'Asset writes are disabled' };
    }
    if (/^\/assets\/[A-Za-z0-9._-]{1,80}$/.test(pathname)) {
      return { action: 'asset', requiresControl: false, forwardNeteaseCookie: false };
    }
    return { action: 'deny', status: 400, code: 'INVALID_ASSET_KEY', message: 'Invalid asset key' };
  }

  if (pathname.startsWith('/jellyfin/image/')) {
    if (upperMethod !== 'GET' && upperMethod !== 'HEAD') {
      return { action: 'deny', status: 405, code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' };
    }
    if (/^\/jellyfin\/image\/[A-Za-z0-9_-]{1,120}$/.test(pathname)) {
      return { action: 'asset', requiresControl: false, forwardNeteaseCookie: false };
    }
    return { action: 'deny', status: 400, code: 'INVALID_ASSET_KEY', message: 'Invalid Jellyfin image key' };
  }

  if (upperMethod === 'GET' || upperMethod === 'HEAD') {
    if (READ_EXACT.has(pathname)) {
      const forwardBilibiliCookie =
        pathname === '/bilibili/user/collections' || pathname === '/bilibili/collections/resolve';
      return { action: 'proxy', requiresControl: false, forwardNeteaseCookie: false, forwardBilibiliCookie };
    }
    if (PERSONAL_NETEASE_EXACT.has(pathname)) {
      if (cfg.allowPersonalNetease === false) {
        return { action: 'deny', status: 403, code: 'PERSONAL_NETEASE_DISABLED', message: 'Personal Netease login is disabled' };
      }
      return { action: 'proxy', requiresControl: false, forwardNeteaseCookie: true };
    }
    if (PERSONAL_QQ_GET_EXACT.has(pathname)) {
      if (cfg.allowPersonalNetease === false) {
        return { action: 'deny', status: 403, code: 'PERSONAL_ACCOUNT_DISABLED', message: 'Personal music account login is disabled' };
      }
      return { action: 'proxy', requiresControl: false, forwardNeteaseCookie: false, forwardQqCookie: true };
    }
    if (PERSONAL_BILIBILI_GET_EXACT.has(pathname)) {
      if (cfg.allowPersonalNetease === false) {
        return { action: 'deny', status: 403, code: 'PERSONAL_ACCOUNT_DISABLED', message: 'Personal music account login is disabled' };
      }
      return { action: 'proxy', requiresControl: false, forwardNeteaseCookie: false, forwardBilibiliCookie: true };
    }
    if (/^\/qqmusic\/playlist\/[A-Za-z0-9_-]+(?:\/(?:songs|name|detail))?$/.test(pathname)) {
      return { action: 'proxy', requiresControl: false, forwardNeteaseCookie: false, forwardQqCookie: true };
    }
    if (
      /^\/lyrics\/[0-9]+$/.test(pathname) ||
      /^\/netease\/playlist\/[0-9]+\/detail$/.test(pathname) ||
      /^\/netease\/song\/[0-9]+\/lyric$/.test(pathname) ||
      /^\/qqmusic\/song\/[A-Za-z0-9_-]+\/(?:url|lyric)$/.test(pathname) ||
      /^\/qqmusic\/album\/[A-Za-z0-9_-]+(?:\/(?:name|cover))?$/.test(pathname) ||
      /^\/qqmusic\/singer\/[A-Za-z0-9_-]+$/.test(pathname) ||
      /^\/qqmusic\/mv\/[A-Za-z0-9_-]+$/.test(pathname) ||
      /^\/kugou\/playlist\/[A-Za-z0-9_:@.%-]+$/.test(pathname) ||
      /^\/kugou\/song\/[A-Za-z0-9_:@.|%-]+\/lyric$/.test(pathname) ||
      /^\/jellyfin\/album\/[A-Za-z0-9_-]+$/.test(pathname) ||
      /^\/jellyfin\/playlist\/[A-Za-z0-9_-]+$/.test(pathname) ||
      /^\/jellyfin\/song\/[A-Za-z0-9_-]+\/lyric$/.test(pathname)
    ) {
      return { action: 'proxy', requiresControl: false, forwardNeteaseCookie: false };
    }
    return { action: 'deny', status: 404, code: 'ROUTE_NOT_ALLOWED', message: 'Route not allowed' };
  }

  if (upperMethod === 'PUT') {
    if (pathname === '/voice/volume' || pathname === '/voice/sleep-timer') {
      return { action: 'proxy', requiresControl: true, forwardNeteaseCookie: false };
    }
    if (pathname === '/voice/fx') {
      if (cfg.allowAudioFx === false) {
        return { action: 'deny', status: 403, code: 'AUDIO_FX_DISABLED', message: 'Audio effects are disabled in plugin settings' };
      }
      return { action: 'proxy', requiresControl: true, forwardNeteaseCookie: false };
    }
    return { action: 'deny', status: 404, code: 'ROUTE_NOT_ALLOWED', message: 'Route not allowed' };
  }

  if (upperMethod === 'POST') {
    if (PERSONAL_QQ_POST_EXACT.has(pathname)) {
      if (cfg.allowPersonalNetease === false) {
        return { action: 'deny', status: 403, code: 'PERSONAL_ACCOUNT_DISABLED', message: 'Personal music account login is disabled' };
      }
      return { action: 'proxy', requiresControl: false, forwardNeteaseCookie: false, forwardQqCookie: true };
    }
    if (PERSONAL_BILIBILI_POST_EXACT.has(pathname)) {
      if (cfg.allowPersonalNetease === false) {
        return { action: 'deny', status: 403, code: 'PERSONAL_ACCOUNT_DISABLED', message: 'Personal music account login is disabled' };
      }
      return { action: 'proxy', requiresControl: false, forwardNeteaseCookie: false, forwardBilibiliCookie: true };
    }
    if (
      WRITE_POST_EXACT.has(pathname) ||
      /^\/queue\/[0-9]+\/play$/.test(pathname) ||
      /^\/history\/[0-9]+\/replay$/.test(pathname) ||
      /^\/saved-queues\/[0-9]+\/load$/.test(pathname)
    ) {
      return {
        action: 'proxy',
        requiresControl: true,
        forwardNeteaseCookie: false,
        forwardQqCookie: pathname === '/queue/qqmusic/playlist',
        forwardBilibiliCookie: pathname === '/queue/bilibili/collection'
      };
    }
    return { action: 'deny', status: 404, code: 'ROUTE_NOT_ALLOWED', message: 'Route not allowed' };
  }

  if (upperMethod === 'DELETE') {
    if (
      pathname === '/queue' ||
      pathname === '/voice/sleep-timer' ||
      /^\/queue\/[0-9]+$/.test(pathname) ||
      /^\/saved-queues\/[0-9]+$/.test(pathname)
    ) {
      return { action: 'proxy', requiresControl: true, forwardNeteaseCookie: false };
    }
    return { action: 'deny', status: 404, code: 'ROUTE_NOT_ALLOWED', message: 'Route not allowed' };
  }

  return { action: 'deny', status: 405, code: 'METHOD_NOT_ALLOWED', message: 'Method not allowed' };
}
