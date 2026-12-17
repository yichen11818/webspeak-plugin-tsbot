import { apiUrl } from '../api'
import { proxyCoverUrl } from '../webspeak'

// Old search results, browser favorites, and proxied Jellyfin/asset paths need normalization.
export function artworkUrl(value: unknown): string {
  const raw = String(value ?? '').trim()
  if (!raw || raw.startsWith('?')) return ''
  if (raw.startsWith('/api/')) {
    return apiUrl(raw.slice(4))
  }
  if (raw.startsWith('/jellyfin/image/') || raw.startsWith('/assets/')) {
    return apiUrl(raw)
  }
  const url = raw.startsWith('//') ? `https:${raw}` : raw
  try {
    const parsed = new URL(url)
    if (
      parsed.protocol === 'http:'
      && (
        parsed.hostname === 'hdslb.com'
        || parsed.hostname.endsWith('.hdslb.com')
        || parsed.hostname === 'y.gtimg.cn'
        || parsed.hostname.endsWith('.gtimg.cn')
      )
    ) {
      return proxyCoverUrl(url.replace(/^http:/i, 'https:'))
    }
  } catch { /* Keep local demo assets and relative URLs unchanged. */ }
  return proxyCoverUrl(url)
}

export function playlistCoverUrl(value: unknown, neteaseParam = '300y300'): string {
  const raw = String(value ?? '').trim()
  if (!raw || raw.startsWith('?')) return ''
  const url = raw.startsWith('//') ? `https:${raw}` : raw
  if (neteaseParam && /^https?:\/\/[^/]*music\.126\.net\//i.test(url) && !url.includes('?')) {
    return artworkUrl(`${url}?param=${neteaseParam}`)
  }
  return artworkUrl(url)
}
