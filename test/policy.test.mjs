import assert from 'node:assert/strict';
import test from 'node:test';
import { classifyRoute } from '../server/policy.mjs';
import { isPrivateIp } from '../server/util.mjs';

test('classifyRoute denies admin, auth login, qqmusic login write, external API, and traversal paths', () => {
  for (const [method, p] of [
    ['GET', '/admin/settings'],
    ['PUT', '/admin/settings'],
    ['POST', '/auth/login'],
    ['POST', '/auth/change-password'],
    ['POST', '/auth/logout'],
    ['POST', '/qqmusic/login/cookie'],
    ['POST', '/external/queue'],
    ['PUT', '/config/public'],
    ['PUT', '/assets/web-app-icon']
  ]) {
    const res = classifyRoute(method, p, {});
    assert.equal(res.action, 'deny', `${method} ${p}`);
    assert.equal(res.status, 403, `${method} ${p}`);
  }

  for (const p of ['/../admin/settings', '/%2e%2e/admin', '/queue\\1', '/queue//2']) {
    const res = classifyRoute('GET', p, {});
    assert.equal(res.action, 'invalid', p);
    assert.equal(res.status, 400, p);
  }
});

test('classifyRoute permits TSBot WebUI user routes and tags write permissions', () => {
  assert.equal(classifyRoute('GET', '/auth/status', {}).action, 'synthetic-auth');
  assert.equal(classifyRoute('GET', '/config/public', {}).action, 'public-config');
  assert.equal(classifyRoute('GET', '/assets/web-app-icon', {}).action, 'asset');
  assert.equal(classifyRoute('GET', '/lyrics/42', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/qqmusic/song/001abc/lyric', {}).action, 'proxy');
  assert.equal(classifyRoute('GET', '/netease/likes', { allowPersonalNetease: true }).forwardNeteaseCookie, true);
  assert.equal(classifyRoute('GET', '/netease/likes', { allowPersonalNetease: false }).status, 403);
  assert.equal(classifyRoute('PUT', '/voice/fx', { allowAudioFx: false }).status, 403);
  assert.equal(classifyRoute('PUT', '/voice/fx', { allowAudioFx: true }).requiresControl, true);
  assert.equal(classifyRoute('POST', '/queue/reorder', {}).requiresControl, true);
  assert.equal(classifyRoute('POST', '/history/99/replay', {}).requiresControl, true);
  assert.equal(classifyRoute('DELETE', '/queue/99', {}).requiresControl, true);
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
