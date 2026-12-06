import { createHash } from 'node:crypto';
import net from 'node:net';

export class AppError extends Error {
  constructor(code, message, status = 400) {
    super(message);
    this.name = 'AppError';
    this.code = code;
    this.status = status;
  }
}

export function replyJson(res, data, status = 200, extraHeaders = {}) {
  const body = JSON.stringify(data);
  if (!res.headersSent) {
    res.writeHead(status, {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      ...extraHeaders
    });
  }
  if (!res.writableEnded) {
    res.end(body);
  }
}

export async function readBody(req, maxBytes) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > maxBytes) {
      throw new AppError('PAYLOAD_TOO_LARGE', 'Request body exceeds configured limit', 413);
    }
    chunks.push(buf);
  }
  return Buffer.concat(chunks, total);
}

export function requireWebSpeak(req) {
  const ctx = req?.webspeak;
  if (!ctx || ctx.apiVersion !== 2 || !ctx.self?.id || !ctx.scope?.key) {
    throw new AppError('FORBIDDEN', 'Missing verified WebSpeak API v2 request context', 403);
  }
  return ctx;
}

export function normalizeTarget(value) {
  if (typeof value !== 'string') return '';
  let raw = value.trim().toLowerCase();
  if (!raw) return '';
  raw = raw.replace(/#(\d+)$/, ':$1');
  return raw;
}

export function scopeHash(scopeKey) {
  return createHash('sha256').update(String(scopeKey)).digest('hex').slice(0, 32);
}

function isPrivateIpv4Number(num) {
  const b0 = (num >>> 24) & 0xff;
  const b1 = (num >>> 16) & 0xff;
  if (b0 === 0) return true; // 0.0.0.0/8
  if (b0 === 10) return true; // 10.0.0.0/8
  if (b0 === 100 && b1 >= 64 && b1 <= 127) return true; // 100.64.0.0/10 CGNAT
  if (b0 === 127) return true; // 127.0.0.0/8 loopback
  if (b0 === 169 && b1 === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (b0 === 172 && b1 >= 16 && b1 <= 31) return true; // 172.16.0.0/12
  if (b0 === 192 && b1 === 168) return true; // 192.168.0.0/16
  if (b0 === 192 && b1 === 0) {
    const b2 = (num >>> 8) & 0xff;
    if (b2 === 0 || b2 === 2) return true; // IETF protocol / TEST-NET-1
  }
  if (b0 === 198 && (b1 === 18 || b1 === 19)) return true; // benchmark
  if (b0 >= 224) return true; // multicast + reserved
  return false;
}

function parseIpv4Number(ip) {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let num = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n < 0 || n > 255) return null;
    num = ((num << 8) | n) >>> 0;
  }
  return num;
}

function expandIpv6Words(rawIp) {
  const zoneIndex = rawIp.indexOf('%');
  const ip = (zoneIndex >= 0 ? rawIp.slice(0, zoneIndex) : rawIp).toLowerCase();
  if (!ip) return null;

  let working = ip;
  const lastColon = working.lastIndexOf(':');
  if (lastColon >= 0 && working.slice(lastColon + 1).includes('.')) {
    const v4 = parseIpv4Number(working.slice(lastColon + 1));
    if (v4 === null) return null;
    const hi = ((v4 >>> 16) & 0xffff).toString(16);
    const lo = (v4 & 0xffff).toString(16);
    working = working.slice(0, lastColon + 1) + hi + ':' + lo;
  }

  const dbl = working.split('::');
  if (dbl.length > 2) return null;
  const head = dbl[0] ? dbl[0].split(':') : [];
  const tail = dbl.length === 2 && dbl[1] ? dbl[1].split(':') : [];
  const missing = dbl.length === 2 ? 8 - (head.length + tail.length) : 8 - head.length;
  if (dbl.length === 1 && head.length !== 8) return null;
  if (dbl.length === 2 && missing < 0) return null;

  const words = [...head, ...Array(Math.max(0, missing)).fill('0'), ...tail];
  if (words.length !== 8) return null;
  const nums = [];
  for (const w of words) {
    if (!/^[0-9a-f]{1,4}$/.test(w)) return null;
    nums.push(Number.parseInt(w, 16));
  }
  return nums;
}

export function isPrivateIp(rawIp) {
  if (typeof rawIp !== 'string') return true;
  const ip = rawIp.trim();
  const family = net.isIP(ip.split('%')[0]);
  if (family === 4) {
    const v4 = parseIpv4Number(ip);
    return v4 === null || isPrivateIpv4Number(v4);
  }
  if (family === 6) {
    const words = expandIpv6Words(ip);
    if (!words) return true;
    const isZeroPrefix = words[0] === 0 && words[1] === 0 && words[2] === 0 && words[3] === 0 && words[4] === 0;
    if (isZeroPrefix && words[5] === 0 && words[6] === 0 && (words[7] === 0 || words[7] === 1)) {
      return true; // :: / ::1
    }
    if (isZeroPrefix && (words[5] === 0xffff || words[5] === 0)) {
      const v4 = ((words[6] << 16) | words[7]) >>> 0;
      return isPrivateIpv4Number(v4); // IPv4-mapped / compatible
    }
    if ((words[0] & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
    if ((words[0] & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
    if ((words[0] & 0xff00) === 0xff00) return true; // ff00::/8 multicast
    if (words[0] === 0x2001 && words[1] === 0x0db8) return true; // documentation
    return false;
  }
  return true;
}
