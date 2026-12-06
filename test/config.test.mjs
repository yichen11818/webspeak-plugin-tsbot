import assert from 'node:assert/strict';
import test from 'node:test';
import { normalizeConfig, resolveUpstreamUrl, statusView } from '../server/config.mjs';

test('normalizeConfig handles unconfigured empty values without throwing', () => {
  const cfg = normalizeConfig({}, {});
  assert.equal(cfg.configured, false);
  assert.deepEqual(cfg.issues, ['missing_base_url']);
  assert.equal(cfg.controlPolicy, 'everyone');
  assert.equal(cfg.allowAudioFx, true);
  assert.equal(cfg.allowPersonalNetease, true);
  assert.equal(cfg.coverProxyEnabled, true);
});

test('normalizeConfig validates URLs, clamps bounds, and rejects unsafe webUiUrl', () => {
  const cfg = normalizeConfig(
    {
      baseUrl: 'http://127.0.0.1:8009/',
      baseUrlByTarget: { 'ts.example.com#9987': 'http://127.0.0.1:8010/' },
      baseUrlByScope: { 'scope-a': 'ftp://bad.example.com' },
      requestTimeoutMs: 999999,
      maxCoverBytes: 10,
      apiToken: 'secret-token-xyz'
    },
    {
      controlPolicy: 'host',
      allowAudioFx: false,
      webUiUrl: 'javascript:alert(1)',
      rateLimitPerMinute: 10
    }
  );
  assert.equal(cfg.configured, true);
  assert.equal(cfg.baseUrl, 'http://127.0.0.1:8009');
  assert.equal(cfg.baseUrlByTarget['ts.example.com:9987'], 'http://127.0.0.1:8010');
  assert.ok(cfg.issues.includes('invalid_scope_url'));
  assert.equal(cfg.requestTimeoutMs, 60000);
  assert.equal(cfg.maxCoverBytes, 65536);
  assert.equal(cfg.webUiUrl, '');
  assert.equal(cfg.rateLimitPerMinute, 30);
});

test('resolveUpstreamUrl prioritizes scope > target > baseUrl and statusView omits secrets', () => {
  const cfg = normalizeConfig(
    {
      baseUrl: 'http://127.0.0.1:8009',
      baseUrlByTarget: { 'voice.example.com:9987': 'http://127.0.0.1:8011' },
      baseUrlByScope: { 'scope-vip': 'http://127.0.0.1:8012' },
      apiToken: 'top-secret-api-token'
    },
    { controlPolicy: 'everyone', webUiUrl: 'https://bot.example.com' }
  );

  const ctxScope = { scope: { type: 'server', key: 'scope-vip' }, connection: { target: 'voice.example.com#9987' }, self: { id: '1', nickname: 'Alice' } };
  assert.equal(resolveUpstreamUrl(cfg, ctxScope), 'http://127.0.0.1:8012');

  const ctxTarget = { scope: { type: 'server', key: 'other' }, connection: { target: 'VOICE.EXAMPLE.COM#9987' }, self: { id: '1', nickname: 'Alice' } };
  assert.equal(resolveUpstreamUrl(cfg, ctxTarget), 'http://127.0.0.1:8011');

  const view = statusView(cfg, ctxTarget, { hostId: '1', hostNickname: 'Alice', isHost: true, canControl: true, members: [] });
  const serialized = JSON.stringify(view);
  assert.equal(serialized.includes('top-secret-api-token'), false);
  assert.equal(serialized.includes('127.0.0.1:8011'), false);
  assert.equal(view.configured, true);
  assert.equal(view.hasApiToken, true);
  assert.equal(view.webUiUrl, 'https://bot.example.com');
});
