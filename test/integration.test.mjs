import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import activate from '../server/main.mjs';

async function startMockTsBot() {
  const seen = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const c of req) chunks.push(c);
    seen.push({
      method: req.method,
      url: req.url,
      headers: req.headers,
      body: Buffer.concat(chunks).toString('utf8')
    });

    if (req.url === '/config/public') {
      res.writeHead(200, { 'content-type': 'application/json', 'set-cookie': 'tsbot_session=leak' });
      res.end(
        JSON.stringify({
          app_name: 'My TSBot',
          audio_fx_admin_only: false,
          features: { saved_queues_enabled: true, upload_media_enabled: true, kugou_enabled: true, jellyfin_enabled: true }
        })
      );
      return;
    }
    if (req.url === '/features') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify({
          saved_queues_enabled: true,
          upload_media_enabled: true,
          upload_media_max_mb: 200,
          kugou_enabled: true,
          jellyfin_enabled: true
        })
      );
      return;
    }
    if (req.url?.startsWith('/assets/web-app-icon') || req.url?.startsWith('/jellyfin/image/')) {
      res.writeHead(200, { 'content-type': 'image/png' });
      res.end(Buffer.from([137, 80, 78, 71]));
      return;
    }
    if (req.url === '/saved-queues' && req.method === 'POST') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, saved_queue: { id: 1, name: 'Night Mix' } }));
      return;
    }
    if (req.url === '/resolve/share' && req.method === 'POST') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, platform: 'kugou' }));
      return;
    }
    if (req.url?.startsWith('/queue') && req.method === 'GET') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ items: [{ id: 1, title: 'Demo Song' }], current_index: 0 }));
      return;
    }
    if (req.url === '/voice/pause' && req.method === 'POST') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, paused: true }));
      return;
    }
    if (req.url?.startsWith('/netease/likes')) {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ songs: [], has_more: false, sawCookie: req.headers['x-netease-cookie'] || '' }));
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{"detail":"not found"}');
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    seen,
    close: () => new Promise((resolve) => server.close(resolve))
  };
}

async function callPlugin(app, { method = 'GET', url, context, headers = {}, body }) {
  const srv = http.createServer((req, res) => {
    req.webspeak = context;
    void app.handle(req, res);
  });
  await new Promise((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address();
  try {
    const resp = await fetch(`http://127.0.0.1:${addr.port}${url}`, {
      method,
      headers,
      body: body !== undefined ? body : undefined
    });
    const buf = Buffer.from(await resp.arrayBuffer());
    return { status: resp.status, headers: resp.headers, buf, text: buf.toString('utf8') };
  } finally {
    await new Promise((resolve) => srv.close(resolve));
  }
}

test('unconfigured plugin returns guide status without crashing', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tsbot-int-unconf-'));
  const events = new EventEmitter();
  const ac = new AbortController();
  try {
    const app = await activate({ dataDir: dir, config: {}, publicConfig: {}, events, signal: ac.signal });
    const ctx = {
      apiVersion: 2,
      appId: 'app-1',
      self: { id: 'u1', nickname: 'Alice' },
      connection: { target: 'ts.example.com:9987', channelId: '1' },
      scope: { type: 'server', key: 'scope-1' }
    };
    const status = await callPlugin(app, { url: '/api/webspeak/status', context: ctx });
    assert.equal(status.status, 200);
    const json = JSON.parse(status.text);
    assert.equal(json.configured, false);
    assert.ok(json.issues.includes('missing_base_url'));

    const q = await callPlugin(app, { url: '/api/queue', context: ctx });
    assert.equal(q.status, 503);
    await app.stop();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('configured plugin proxies WebUI APIs, enforces policies, blocks admin routes, and protects SSRF cover proxy', async () => {
  const upstream = await startMockTsBot();
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tsbot-int-ok-'));
  const events = new EventEmitter();
  const ac = new AbortController();

  const alice = {
    apiVersion: 2,
    appId: 'app-a',
    self: { id: 'u1', nickname: 'Alice' },
    connection: { target: 'ts.example.com:9987', channelId: '1' },
    scope: { type: 'server', key: 'scope-a' }
  };
  const bob = {
    apiVersion: 2,
    appId: 'app-b',
    self: { id: 'u2', nickname: 'Bob' },
    connection: { target: 'ts.example.com:9987', channelId: '1' },
    scope: { type: 'server', key: 'scope-a' }
  };

  try {
    const app = await activate({
      dataDir: dir,
      config: { baseUrl: upstream.baseUrl, apiToken: 'tsbot-secret-token' },
      publicConfig: { controlPolicy: 'host', allowAudioFx: false },
      events,
      signal: ac.signal,
      lookupFn: async (host) => {
        if (host === 'p1.music.126.net' || host === 'imge.kugou.com' || host === 'i.ytimg.com') {
          return [{ address: '93.184.216.34', family: 4 }];
        }
        return [{ address: '127.0.0.1', family: 4 }];
      },
      fetchImpl: async (url, init) => {
        if (
          String(url).startsWith('https://p1.music.126.net/') ||
          String(url).startsWith('https://imge.kugou.com/') ||
          String(url).startsWith('https://i.ytimg.com/')
        ) {
          return new Response(Buffer.from([137, 80, 78, 71]), { status: 200, headers: { 'content-type': 'image/png' } });
        }
        return fetch(url, init);
      }
    });

    const authRes = await callPlugin(app, { url: '/api/auth/status', context: alice });
    assert.equal(authRes.status, 200);
    assert.equal(JSON.parse(authRes.text).authenticated, false);

    const cfgRes = await callPlugin(app, { url: '/api/config/public', context: alice });
    assert.equal(cfgRes.status, 200);
    const cfgJson = JSON.parse(cfgRes.text);
    assert.equal(cfgJson.audio_fx_admin_only, true);
    assert.equal(cfgJson.features.upload_media_enabled, false);
    assert.equal(cfgJson.features.kugou_enabled, true);
    assert.equal(cfgRes.headers.get('set-cookie'), null);

    const featRes = await callPlugin(app, { url: '/api/features', context: alice });
    assert.equal(featRes.status, 200);
    const featJson = JSON.parse(featRes.text);
    assert.equal(featJson.upload_media_enabled, false);
    assert.equal(featJson.saved_queues_enabled, true);
    assert.equal(featJson.jellyfin_enabled, true);

    const uploadBlocked = await callPlugin(app, { method: 'POST', url: '/api/upload/media', context: alice, body: 'raw' });
    assert.equal(uploadBlocked.status, 403);

    const iconRes = await callPlugin(app, { url: '/api/assets/web-app-icon', context: alice });
    assert.equal(iconRes.status, 200);
    assert.equal(iconRes.headers.get('content-type'), 'image/png');

    const jfImgRes = await callPlugin(app, { url: '/api/jellyfin/image/item123?tag=abc', context: alice });
    assert.equal(jfImgRes.status, 200);
    assert.equal(jfImgRes.headers.get('content-type'), 'image/png');
    assert.equal(jfImgRes.headers.get('cache-control'), 'private, max-age=300');

    const deniedAdmin = await callPlugin(app, { url: '/api/admin/settings', context: alice });
    assert.equal(deniedAdmin.status, 403);

    const bobPause = await callPlugin(app, { method: 'POST', url: '/api/voice/pause', context: bob, body: '{}' });
    assert.equal(bobPause.status, 403);

    const bobSaveQueue = await callPlugin(app, { method: 'POST', url: '/api/saved-queues', context: bob, body: '{"name":"Mix"}' });
    assert.equal(bobSaveQueue.status, 403);

    const aliceSaveQueue = await callPlugin(app, { method: 'POST', url: '/api/saved-queues', context: alice, body: '{"name":"Mix"}' });
    assert.equal(aliceSaveQueue.status, 200);

    const aliceShare = await callPlugin(app, { method: 'POST', url: '/api/resolve/share', context: alice, body: '{"text":"https://kugou.com"}' });
    assert.equal(aliceShare.status, 200);

    const alicePause = await callPlugin(app, { method: 'POST', url: '/api/voice/pause', context: alice, body: '{}' });
    assert.equal(alicePause.status, 200);
    const lastCall = upstream.seen.at(-1);
    assert.equal(lastCall.headers.authorization, 'Bearer tsbot-secret-token');

    const likesRes = await callPlugin(app, {
      url: '/api/netease/likes',
      context: alice,
      headers: { 'x-netease-cookie': 'MUSIC_U=user_cookie_123', cookie: 'session=should_strip' }
    });
    assert.equal(likesRes.status, 200);
    assert.equal(JSON.parse(likesRes.text).sawCookie, 'MUSIC_U=user_cookie_123');
    assert.equal(upstream.seen.at(-1).headers.cookie, undefined);

    const coverOk = await callPlugin(app, {
      url: `/api/webspeak/cover?url=${encodeURIComponent('https://p1.music.126.net/demo.png')}`,
      context: alice
    });
    assert.equal(coverOk.status, 200);
    assert.equal(coverOk.headers.get('content-type'), 'image/png');

    const kugouCoverOk = await callPlugin(app, {
      url: `/api/webspeak/cover?url=${encodeURIComponent('https://imge.kugou.com/stdmusic/240/demo.png')}`,
      context: alice
    });
    assert.equal(kugouCoverOk.status, 200);

    const ytCoverOk = await callPlugin(app, {
      url: `/api/webspeak/cover?url=${encodeURIComponent('https://i.ytimg.com/vi/abc/hqdefault.jpg')}`,
      context: alice
    });
    assert.equal(ytCoverOk.status, 200);

    const coverSsrf = await callPlugin(app, {
      url: `/api/webspeak/cover?url=${encodeURIComponent('https://p2.music.126.net/internal.png')}`,
      context: alice
    });
    assert.equal(coverSsrf.status, 403);

    events.emit('participantLeft', { scopeKey: 'scope-a', selfId: 'u1' });
    const bobPauseAfterLeave = await callPlugin(app, { method: 'POST', url: '/api/voice/pause', context: bob, body: '{}' });
    assert.equal(bobPauseAfterLeave.status, 200);

    await app.stop();
  } finally {
    await upstream.close();
    await rm(dir, { recursive: true, force: true });
  }
});
