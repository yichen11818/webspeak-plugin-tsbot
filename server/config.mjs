import { normalizeTarget } from './util.mjs';

export const PLUGIN_VERSION = '1.1.10';
export const DEFAULT_BASE_URL_HINT = 'http://127.0.0.1:8009';
export const DEFAULT_COVER_HOST_SUFFIXES = Object.freeze([
  'music.126.net',
  'hdslb.com',
  'y.qq.com',
  'gtimg.cn',
  'kugou.com',
  'ytimg.com',
  'ggpht.com'
]);

const CONTROL_POLICIES = new Set(['everyone', 'host', 'readonly']);
const LOCALES = new Set(['auto', 'zh', 'en']);

function clampInt(value, fallback, min, max) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  const rounded = Math.trunc(num);
  if (rounded < min) return min;
  if (rounded > max) return max;
  return rounded;
}

function cleanHttpUrl(raw) {
  if (typeof raw !== 'string') return { url: '', present: false };
  const trimmed = raw.trim();
  if (!trimmed) return { url: '', present: false };
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return { url: '', present: true, error: 'unsupported_protocol' };
    }
    if (parsed.username || parsed.password) {
      return { url: '', present: true, error: 'embedded_credentials' };
    }
    const clean = `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
    return { url: clean, present: true };
  } catch {
    return { url: '', present: true, error: 'malformed_url' };
  }
}

function cleanOptionalPublicUrl(raw) {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed) return '';
  try {
    const parsed = new URL(trimmed);
    if ((parsed.protocol !== 'http:' && parsed.protocol !== 'https:') || parsed.username || parsed.password) {
      return '';
    }
    return parsed.toString().replace(/\/+$/, '');
  } catch {
    return '';
  }
}

function normalizeUrlMap(rawMap, keyNormalizer, issueCode, issues) {
  const result = {};
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return result;
  for (const [rawKey, rawVal] of Object.entries(rawMap)) {
    const key = keyNormalizer(String(rawKey));
    if (!key) continue;
    const checked = cleanHttpUrl(rawVal);
    if (checked.url) {
      result[key] = checked.url;
    } else if (checked.present) {
      issues.push(issueCode);
    }
  }
  return result;
}

function normalizeHostList(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const host = entry.trim().toLowerCase().replace(/^\.+|\.+$/g, '');
    if (host && /^[a-z0-9.-]+$/.test(host)) {
      out.push(host);
    }
  }
  return Array.from(new Set(out));
}

export function normalizeConfig(privateConfig = {}, publicConfig = {}) {
  const priv = privateConfig && typeof privateConfig === 'object' && !Array.isArray(privateConfig) ? privateConfig : {};
  const pub = publicConfig && typeof publicConfig === 'object' && !Array.isArray(publicConfig) ? publicConfig : {};
  const issues = [];

  const baseCheck = cleanHttpUrl(priv.baseUrl);
  if (baseCheck.error) {
    issues.push('invalid_base_url');
  }

  const baseUrlByTarget = normalizeUrlMap(priv.baseUrlByTarget, normalizeTarget, 'invalid_target_url', issues);
  const baseUrlByScope = normalizeUrlMap(priv.baseUrlByScope, (k) => k.trim(), 'invalid_scope_url', issues);

  const hasBaseUrl = Boolean(baseCheck.url);
  const hasMappedTargets = Object.keys(baseUrlByTarget).length > 0 || Object.keys(baseUrlByScope).length > 0;
  const configured = hasBaseUrl || hasMappedTargets;

  if (!configured && !baseCheck.error) {
    issues.push('missing_base_url');
  }

  const apiToken = typeof priv.apiToken === 'string' ? priv.apiToken.trim() : '';
  const policyRaw = typeof pub.controlPolicy === 'string' ? pub.controlPolicy.trim() : 'everyone';
  const controlPolicy = CONTROL_POLICIES.has(policyRaw) ? policyRaw : 'everyone';
  const localeRaw = typeof pub.locale === 'string' ? pub.locale.trim() : 'auto';
  const locale = LOCALES.has(localeRaw) ? localeRaw : 'auto';

  return {
    configured,
    hasBaseUrl,
    hasMappedTargets,
    baseUrl: baseCheck.url,
    baseUrlByTarget,
    baseUrlByScope,
    apiToken,
    requestTimeoutMs: clampInt(priv.requestTimeoutMs, 12000, 1000, 60000),
    maxResponseBytes: clampInt(priv.maxResponseBytes, 4 * 1024 * 1024, 64 * 1024, 16 * 1024 * 1024),
    maxRequestBytes: clampInt(priv.maxRequestBytes, 256 * 1024, 4096, 2 * 1024 * 1024),
    maxCoverBytes: clampInt(priv.maxCoverBytes, 2 * 1024 * 1024, 64 * 1024, 8 * 1024 * 1024),
    coverAllowedHosts: normalizeHostList(priv.coverAllowedHosts),
    controlPolicy,
    allowAudioFx: pub.allowAudioFx !== false,
    allowPersonalNetease: pub.allowPersonalNetease !== false,
    coverProxyEnabled: pub.coverProxyEnabled !== false,
    webUiUrl: cleanOptionalPublicUrl(pub.webUiUrl),
    rateLimitPerMinute: clampInt(pub.rateLimitPerMinute, 240, 30, 1200),
    locale,
    issues: Array.from(new Set(issues))
  };
}

export function resolveUpstreamUrl(cfg, wsContext) {
  if (!cfg?.configured) return null;
  const scopeKey = typeof wsContext?.scope?.key === 'string' ? wsContext.scope.key.trim() : '';
  if (scopeKey && cfg.baseUrlByScope[scopeKey]) {
    return cfg.baseUrlByScope[scopeKey];
  }
  const target = normalizeTarget(wsContext?.connection?.target || '');
  if (target && cfg.baseUrlByTarget[target]) {
    return cfg.baseUrlByTarget[target];
  }
  return cfg.baseUrl || null;
}

export function statusView(cfg, wsContext, roomInfo) {
  const upstream = resolveUpstreamUrl(cfg, wsContext);
  const targetMatched = Boolean(upstream);
  const issues = [...cfg.issues];
  if (cfg.configured && !targetMatched) {
    issues.push('unmapped_target');
  }

  return {
    pluginVersion: PLUGIN_VERSION,
    configured: cfg.configured && targetMatched,
    hasConfig: cfg.configured,
    hasBaseUrl: cfg.hasBaseUrl,
    hasMappedTargets: cfg.hasMappedTargets,
    hasApiToken: Boolean(cfg.apiToken),
    targetMatched,
    issues: Array.from(new Set(issues)),
    controlPolicy: cfg.controlPolicy,
    allowAudioFx: cfg.allowAudioFx,
    allowPersonalNetease: cfg.allowPersonalNetease,
    coverProxyEnabled: cfg.coverProxyEnabled,
    coverAllowedHosts: cfg.coverAllowedHosts.length ? [...cfg.coverAllowedHosts] : [...DEFAULT_COVER_HOST_SUFFIXES],
    webUiUrl: cfg.webUiUrl,
    locale: cfg.locale,
    defaultBaseUrl: DEFAULT_BASE_URL_HINT,
    scope: wsContext?.scope ? { type: wsContext.scope.type, key: wsContext.scope.key } : null,
    self: wsContext?.self ? { id: wsContext.self.id, nickname: wsContext.self.nickname } : null,
    hostId: roomInfo?.hostId ?? null,
    hostNickname: roomInfo?.hostNickname ?? null,
    isHost: Boolean(roomInfo?.isHost),
    canControl: Boolean(roomInfo?.canControl),
    members: Array.isArray(roomInfo?.members) ? roomInfo.members : []
  };
}
