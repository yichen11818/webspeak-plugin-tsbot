import { reactive } from 'vue'

export const STORAGE_PREFIX = 'community.webspeak-tsbot:'

export interface WebSpeakMember {
  id: string | number
  nickname: string
  uid?: string
}

export interface WebSpeakContext {
  apiVersion: 2
  plugin?: Record<string, any>
  self?: { id: string; nickname: string; uid?: string }
  connection?: { target: string; channelId: string; members?: WebSpeakMember[] }
  scope?: { type: 'server' | 'instance'; key: string }
  config?: Record<string, any>
  theme?: 'light' | 'dark'
  language?: string
  appId?: string
  serverUrl?: string | null
  socketUrl?: string | null
  contextUrl?: string
}

declare global {
  interface Window {
    webspeak?: {
      ready: Promise<WebSpeakContext>
      getContext?: () => WebSpeakContext
      onContextChange?: (handler: (next: WebSpeakContext) => void) => () => void
      signal?: AbortSignal
    }
  }
}

export const wsPluginState = reactive({
  isWebSpeak: false,
  initialized: false,
  revoked: false,
  configured: true,
  controlPolicy: 'everyone' as 'everyone' | 'host' | 'readonly',
  allowAudioFx: true,
  allowPersonalNetease: true,
  coverProxyEnabled: true,
  webUiUrl: '',
  hostId: null as string | null,
  hostNickname: null as string | null,
  isHost: false,
  canControl: true,
  selfId: '',
  selfNickname: '',
  target: '',
  channelId: '',
  scopeType: 'instance' as 'server' | 'instance',
  hostTheme: 'light' as 'light' | 'dark',
  hostLanguage: '',
  configLocale: 'auto' as 'auto' | 'zh' | 'en',
  members: [] as WebSpeakMember[],
  statusLoading: false,
  statusError: '',
})

let activeServerUrl = ''
let themeListener: ((theme: 'light' | 'dark') => void) | null = null
let languageListener: ((language: string) => void) | null = null
let unsubscribeContext: (() => void) | null = null

const DEFAULT_COVER_HOST_SUFFIXES = [
  'music.126.net',
  'hdslb.com',
  'y.qq.com',
  'gtimg.cn',
  'kugou.com',
  'ytimg.com',
  'ggpht.com',
]
let activeCoverHostSuffixes: string[] = [...DEFAULT_COVER_HOST_SUFFIXES]

export function scopedKey(key: string): string {
  return key.startsWith(STORAGE_PREFIX) ? key : `${STORAGE_PREFIX}${key}`
}

export function isWebSpeakRuntime(): boolean {
  return wsPluginState.isWebSpeak
}

export function getWebSpeakApiBase(): string {
  if (activeServerUrl) {
    return `${activeServerUrl}/api`
  }
  return ''
}

export function getWebSpeakSignal(): AbortSignal | undefined {
  return typeof window !== 'undefined' ? window.webspeak?.signal : undefined
}

export function getWebSpeakHostTheme(): 'light' | 'dark' {
  return wsPluginState.hostTheme
}

export function getWebSpeakPreferredLanguage(): string {
  if (wsPluginState.configLocale === 'zh' || wsPluginState.configLocale === 'en') {
    return wsPluginState.configLocale
  }
  return wsPluginState.hostLanguage
}

export function registerHostThemeSync(listener: (theme: 'light' | 'dark') => void): void {
  themeListener = listener
}

export function registerHostLanguageSync(listener: (language: string) => void): void {
  languageListener = listener
}

function applyContextSnapshot(ctx: WebSpeakContext | null | undefined): void {
  if (!ctx) return
  if (typeof ctx.serverUrl === 'string' && ctx.serverUrl.trim()) {
    activeServerUrl = ctx.serverUrl.trim().replace(/\/+$/, '')
  }
  wsPluginState.selfId = String(ctx.self?.id || '')
  wsPluginState.selfNickname = String(ctx.self?.nickname || '')
  wsPluginState.target = String(ctx.connection?.target || '')
  wsPluginState.channelId = String(ctx.connection?.channelId || '')
  wsPluginState.scopeType = ctx.scope?.type === 'server' ? 'server' : 'instance'

  const nextLanguage = typeof ctx.language === 'string' ? ctx.language.trim() : ''
  const languageChanged = Boolean(nextLanguage) && wsPluginState.hostLanguage !== nextLanguage
  if (nextLanguage) {
    wsPluginState.hostLanguage = nextLanguage
  }

  if (Array.isArray(ctx.connection?.members)) {
    wsPluginState.members = ctx.connection.members
  }

  const nextTheme = ctx.theme === 'dark' ? 'dark' : 'light'
  const themeChanged = wsPluginState.hostTheme !== nextTheme
  wsPluginState.hostTheme = nextTheme
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.theme = nextTheme
  }
  if (themeChanged && themeListener) {
    themeListener(nextTheme)
  }
  if (languageChanged && wsPluginState.configLocale === 'auto' && languageListener) {
    languageListener(nextLanguage)
  }
}

export async function refreshWebSpeakStatus(): Promise<void> {
  if (!wsPluginState.isWebSpeak || !activeServerUrl || wsPluginState.revoked) return
  wsPluginState.statusLoading = true
  wsPluginState.statusError = ''
  try {
    const resp = await fetch(`${activeServerUrl}/api/webspeak/status`, {
      method: 'GET',
      credentials: 'omit',
      headers: { accept: 'application/json' },
      signal: getWebSpeakSignal(),
    })
    const data = await resp.json().catch(() => ({}))
    if (!resp.ok) {
      throw new Error(data?.error?.message || `HTTP ${resp.status}`)
    }
    wsPluginState.configured = Boolean(data.configured)
    if (data.controlPolicy === 'host' || data.controlPolicy === 'readonly' || data.controlPolicy === 'everyone') {
      wsPluginState.controlPolicy = data.controlPolicy
    }
    wsPluginState.allowAudioFx = data.allowAudioFx !== false
    wsPluginState.allowPersonalNetease = data.allowPersonalNetease !== false
    wsPluginState.coverProxyEnabled = data.coverProxyEnabled !== false
    if (Array.isArray(data.coverAllowedHosts) && data.coverAllowedHosts.length > 0) {
      const normalized = data.coverAllowedHosts
        .filter((h: unknown): h is string => typeof h === 'string')
        .map((h: string) => h.trim().toLowerCase().replace(/^\.+|\.+$/g, ''))
        .filter(Boolean)
      if (normalized.length > 0) {
        activeCoverHostSuffixes = normalized
      }
    }
    wsPluginState.webUiUrl = typeof data.webUiUrl === 'string' ? data.webUiUrl : ''
    if (data.locale === 'zh' || data.locale === 'en' || data.locale === 'auto') {
      wsPluginState.configLocale = data.locale
    }
    wsPluginState.hostId = data.hostId ?? null
    wsPluginState.hostNickname = data.hostNickname ?? null
    wsPluginState.isHost = Boolean(data.isHost)
    wsPluginState.canControl = data.canControl !== false
    if (Array.isArray(data.members) && data.members.length > 0) {
      wsPluginState.members = data.members
    }
  } catch (err: any) {
    if (err?.name !== 'AbortError') {
      wsPluginState.statusError = err?.message || '无法读取插件状态'
    }
  } finally {
    wsPluginState.statusLoading = false
  }
}

export async function claimWebSpeakHost(): Promise<void> {
  if (!activeServerUrl) return
  const resp = await fetch(`${activeServerUrl}/api/webspeak/host/claim`, {
    method: 'POST',
    credentials: 'omit',
    headers: { 'content-type': 'application/json' },
    body: '{}',
    signal: getWebSpeakSignal(),
  })
  const data = await resp.json().catch(() => ({}))
  if (!resp.ok) {
    throw new Error(data?.detail || data?.error?.message || `HTTP ${resp.status}`)
  }
  await refreshWebSpeakStatus()
}

export async function transferWebSpeakHost(targetId: string): Promise<void> {
  if (!activeServerUrl) return
  const resp = await fetch(`${activeServerUrl}/api/webspeak/host/transfer`, {
    method: 'POST',
    credentials: 'omit',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ targetId }),
    signal: getWebSpeakSignal(),
  })
  const data = await resp.json().catch(() => ({}))
  if (!resp.ok) {
    throw new Error(data?.detail || data?.error?.message || `HTTP ${resp.status}`)
  }
  await refreshWebSpeakStatus()
}

export function proxyCoverUrl(normalizedUrl: string): string {
  if (!wsPluginState.isWebSpeak || !wsPluginState.coverProxyEnabled || !activeServerUrl) {
    return normalizedUrl
  }
  try {
    const parsed = new URL(normalizedUrl)
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return normalizedUrl
    }
    const host = parsed.hostname.toLowerCase()
    const allowed = activeCoverHostSuffixes.some((suffix) => host === suffix || host.endsWith(`.${suffix}`))
    if (!allowed) {
      return normalizedUrl
    }
    return `${activeServerUrl}/api/webspeak/cover?url=${encodeURIComponent(normalizedUrl)}`
  } catch {
    return normalizedUrl
  }
}

export async function initWebSpeakBridge(): Promise<void> {
  if (typeof window === 'undefined' || !window.webspeak?.ready) {
    wsPluginState.initialized = true
    return
  }
  wsPluginState.isWebSpeak = true
  try {
    const ctx = await window.webspeak.ready
    applyContextSnapshot(ctx)
    if (window.webspeak.signal?.aborted) {
      wsPluginState.revoked = true
    } else {
      window.webspeak.signal?.addEventListener(
        'abort',
        () => {
          wsPluginState.revoked = true
          unsubscribeContext?.()
          unsubscribeContext = null
        },
        { once: true },
      )
      if (window.webspeak.onContextChange) {
        unsubscribeContext = window.webspeak.onContextChange((next) => {
          applyContextSnapshot(next)
        })
      }
      await refreshWebSpeakStatus()
    }
  } catch {
    wsPluginState.revoked = true
  } finally {
    wsPluginState.initialized = true
  }
}
