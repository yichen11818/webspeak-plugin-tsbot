import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { classifyRoute } from '../server/policy.mjs';
import { isPrivateIp } from '../server/util.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('classifyRoute denies admin, auth login, qqmusic login write, external API, upload media, and traversal paths', () => {
  for (const [method, p] of [
    ['GET', '/admin/settings'],
    ['PUT', '/admin/settings'],
    ['GET', '/admin/cache'],
    ['POST', '/admin/cache/clear'],
    ['GET', '/admin/kugou/status'],
    ['POST', '/admin/jellyfin/test'],
    ['POST', '/auth/login'],
    ['POST', '/auth/change-password'],
    ['POST', '/auth/logout'],
    ['POST', '/qqmusic/login/cookie'],
    ['POST', '/external/queue'],
    ['PUT', '/config/public'],
    ['PUT', '/assets/web-app-icon'],
    ['GET', '/upload/media'],
    ['POST', '/upload/media'],
    ['DELETE', '/upload/media/abc123']
  ]) {
    const res = classifyRoute(method, p, {});
    assert.equal(res.action, 'deny', `${method} ${p}`);
    assert.equal(res.status, 403, `${method} ${p}`);
  }

  assert.equal(classifyRoute('POST', '/features', {}).status, 405);
  assert.equal(classifyRoute('POST', '/jellyfin/image/item_1', {}).status, 405);

  for (const p of ['/../admin/settings', '/%2e%2e/admin', '/queue\\1', '/queue//2', '/jellyfin/image/..%2fadmin', '/kugou/song/..%2fadmin/lyric']) {
    const res = classifyRoute('GET', p, {});
    assert.equal(res.action, 'invalid', p);
    assert.equal(res.status, 400, p);
  }
});

test('classifyRoute permits TSBot WebUI user routes and tags write permissions', () => {
  assert.equal(classifyRoute('GET', '/auth/status', {}).action, 'synthetic-auth');
  assert.equal(classifyRoute('GET', '/config/public', {}).action, 'public-config');
  assert.equal(classifyRoute('GET', '/features', {}).action, 'public-features');
  assert.equal(classifyRoute('GET', '/assets/web-app-icon', {}).action, 'asset');
  assert.equal(classifyRoute('GET', '/jellyfin/image/item_123', {}).action, 'asset');
  assert.equal(classifyRoute('GET', '/lyrics/42', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/voice/sleep-timer', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/history/stats', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/qqmusic/song/001abc/lyric', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/saved-queues', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/sources/ytdlp/search', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/sources/local', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/kugou/status', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/kugou/search', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/kugou/playlists', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/kugou/fm', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/kugou/playlist/collection_3_12345_6_0', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/kugou/song/abc123|1|2/lyric', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/kugou/song/abc123%7C1%7C2/lyric', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/jellyfin/status', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/jellyfin/library', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/jellyfin/search', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/jellyfin/fm', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/jellyfin/album/album_1', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/jellyfin/playlist/pl_1', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/jellyfin/song/item_1/lyric', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/netease/toplist', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/netease/recommend/songs', { allowPersonalNetease: true }).forwardNeteaseCookie, true);
  assert.equal(classifyRoute('GET', '/netease/personal-fm', { allowPersonalNetease: true }).forwardNeteaseCookie, true);
  assert.equal(classifyRoute('GET', '/api/manager/capabilities', {}).status, 403);
  assert.equal(classifyRoute('GET', '/netease/likes', { allowPersonalNetease: true }).forwardNeteaseCookie, true);
  assert.equal(classifyRoute('GET', '/netease/likes', { allowPersonalNetease: false }).status, 403);
  assert.equal(classifyRoute('GET', '/qqmusic/likes', { allowPersonalNetease: true }).forwardQqCookie, true);
  assert.equal(classifyRoute('GET', '/qqmusic/likes', { allowPersonalNetease: false }).status, 403);
  assert.equal(classifyRoute('GET', '/qqmusic/playlist/9319884303/detail', {}).forwardQqCookie, true);
  assert.equal(classifyRoute('POST', '/qqmusic/user/qr/start', { allowPersonalNetease: true }).requiresControl, false);
  assert.equal(classifyRoute('GET', '/qqmusic/user/qr/check', { allowPersonalNetease: true }).forwardQqCookie, true);
  assert.equal(classifyRoute('POST', '/qqmusic/user/cookie/validate', { allowPersonalNetease: true }).forwardQqCookie, true);
  assert.equal(classifyRoute('POST', '/qqmusic/user/refresh', { allowPersonalNetease: true }).forwardQqCookie, true);
  assert.equal(classifyRoute('POST', '/qqmusic/user/refresh', { allowPersonalNetease: false }).status, 403);
  assert.equal(classifyRoute('GET', '/bilibili/user/collections', {}).forwardBilibiliCookie, true);
  assert.equal(classifyRoute('POST', '/bilibili/user/qr/start', { allowPersonalNetease: true }).requiresControl, false);
  assert.equal(classifyRoute('GET', '/bilibili/user/qr/check', { allowPersonalNetease: true }).forwardBilibiliCookie, true);
  assert.equal(classifyRoute('POST', '/bilibili/user/cookie/validate', { allowPersonalNetease: true }).forwardBilibiliCookie, true);
  assert.equal(classifyRoute('POST', '/bilibili/user/qr/start', { allowPersonalNetease: false }).status, 403);
  assert.equal(classifyRoute('PUT', '/voice/fx', { allowAudioFx: false }).status, 403);
  assert.equal(classifyRoute('PUT', '/voice/fx', { allowAudioFx: true }).requiresControl, true);
  assert.equal(classifyRoute('PUT', '/voice/sleep-timer', {}).requiresControl, true);
  for (const p of [
    '/queue/qqmusic/playlist',
    '/queue/bilibili/collection',
    '/queue/reorder',
    '/queue/deduplicate',
    '/queue/shuffle-order',
    '/history/99/replay',
    '/sources/ytdlp/resolve',
    '/queue/ytdlp',
    '/queue/url',
    '/queue/local',
    '/queue/kugou',
    '/queue/jellyfin',
    '/queue/jellyfin/collection',
    '/resolve/share',
    '/saved-queues',
    '/saved-queues/7/load'
  ]) {
    const res = classifyRoute('POST', p, {});
    assert.equal(res.action, 'proxy', `POST ${p}`);
    assert.equal(res.requiresControl, true, `POST ${p}`);
  }
  assert.equal(classifyRoute('DELETE', '/queue/99', {}).requiresControl, true);
  assert.equal(classifyRoute('DELETE', '/voice/sleep-timer', {}).requiresControl, true);
  assert.equal(classifyRoute('DELETE', '/saved-queues/7', {}).requiresControl, true);
  assert.equal(classifyRoute('GET', '/unknown/endpoint', {}).status, 404);
});

test('isPrivateIp detects IPv4, IPv6, and IPv4-mapped SSRF targets', () => {
  for (const ip of ['127.0.0.1', '10.0.0.1', '172.16.5.1', '192.168.1.20', '169.254.169.254', '100.64.0.5', '::1', '::', 'fc00::1', 'fe80::1', '::ffff:127.0.0.1', '::ffff:7f00:1', 'not-an-ip']) {
    assert.equal(isPrivateIp(ip), true, ip);
  }
  for (const ip of ['93.184.216.34', '1.1.1.1', '2606:4700:4700::1111']) {
    assert.equal(isPrivateIp(ip), false, ip);
  }
});

const ADMIN_ONLY_UI_FILES = new Set([
  'src/views/SettingsView.vue',
  'src/views/CookieView.vue',
  'src/views/LoginView.vue',
  'src/views/ChangePasswordView.vue',
  'src/views/SetupView.vue',
  'src/components/ChatCommandsEditor.vue',
  'src/components/CacheStatusCard.vue',
  'src/components/BotInstancesManager.vue',
  'src/components/BackupRestoreCard.vue',
  'src/components/VersionUpdateCard.vue',
  'src/components/DiagnosticsCenter.vue',
  'src/components/SetupWizardCard.vue',
  'src/auth.ts'
]);

async function listWebUiSourceFiles(dir, relPrefix = '') {
  const entries = await readdir(dir, { withFileTypes: true });
  const out = [];
  for (const entry of entries) {
    const rel = relPrefix ? `${relPrefix}/${entry.name}` : entry.name;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...(await listWebUiSourceFiles(full, rel)));
    } else if (/\.(?:vue|ts)$/.test(entry.name)) {
      out.push({ rel, full });
    }
  }
  return out;
}

test('all user-facing WebUI API routes are classified by server/policy.mjs (no accidental 404s)', async () => {
  const files = await listWebUiSourceFiles(path.join(root, 'webui', 'src'), 'src');
  const methodMap = {
    apiGet: 'GET',
    apiPost: 'POST',
    apiPut: 'PUT',
    apiDelete: 'DELETE',
    apiPostFile: 'POST',
    apiPutFile: 'PUT'
  };
  const callRe = /\b(apiGet|apiPost|apiPut|apiDelete|apiPostFile|apiPutFile)(?:<[^>]*>)?\(\s*(['"`])(\/[^'"`\n]+?)\2/g;
  const unknown = [];

  for (const file of files) {
    if (ADMIN_ONLY_UI_FILES.has(file.rel)) continue;
    const src = await readFile(file.full, 'utf8');
    let match;
    while ((match = callRe.exec(src)) !== null) {
      const method = methodMap[match[1]];
      let samplePath = match[3].split('?')[0];
      // Strip trailing optional query-string interpolations (e.g. `/qqmusic/likes${query}` or ternary ``/path${qs ? `?${qs}` : ''}``).
      samplePath = samplePath.replace(/\$\{(?:query|qs|params|search|suffix)\b[^}]*\}?$/i, '');
      samplePath = samplePath.replace(/\$\{[^}]*$/, '');
      // Replace template interpolations with safe sample segments matching route param types.
      samplePath = samplePath.replace(/(\/(?:lyrics|netease\/(?:playlist|song)|queue|history|saved-queues)\/)\$\{[^}]+\}/g, '$142');
      samplePath = samplePath.replace(/\$\{[^}]+\}/g, (expr) => {
        if (/id|track|song|item|page/i.test(expr) && !/mid|slug|hash|key/i.test(expr)) {
          return '42';
        }
        return 'sample_1';
      });
      if (samplePath.startsWith('/admin/') || samplePath.startsWith('/ws/') || samplePath === '/ws') continue;
      const result = classifyRoute(method, samplePath, { allowAudioFx: true, allowPersonalNetease: true });
      if (result.status === 404) {
        unknown.push(`${file.rel}: ${method} ${match[3]} (tested as ${samplePath})`);
      }
    }
  }

  assert.deepEqual(
    unknown,
    [],
    `Unclassified user-facing WebUI routes would 404 in WebSpeak proxy:\n${unknown.join('\n')}`
  );
});
