import { computed, type ComputedRef } from 'vue'
import {
  getWebSpeakHostTheme,
  getWebSpeakPreferredLanguage,
  isWebSpeakRuntime,
  registerHostLanguageSync,
  registerHostThemeSync,
  scopedKey,
  wsPluginState,
} from './webspeak'

export interface HostStatusBanner {
  text: string
  actionLabel?: string
  actionTo?: string
}

export interface HostRouteOverride {
  to: string
  label?: string
}

export type HostThemeTone = 'light' | 'dark'
export type BiTextFn = (zh: string, en: string) => string

export function hostStorageKey(key: string): string {
  return scopedKey(key)
}

export function hostDatabaseName(name: string): string {
  return scopedKey(name)
}

export function getHostPreferredTheme(): HostThemeTone | null {
  return isWebSpeakRuntime() ? getWebSpeakHostTheme() : null
}

export function onHostThemeChange(listener: (theme: HostThemeTone) => void): void {
  registerHostThemeSync(listener)
}

export function getHostPreferredLanguage(): string | null {
  return isWebSpeakRuntime() ? getWebSpeakPreferredLanguage() : null
}

export function onHostLanguageChange(listener: (lang: string) => void): void {
  registerHostLanguageSync(listener)
}

export function hostSupportsRealtimeEvents(): boolean {
  return !isWebSpeakRuntime()
}

export function hostCookieConfigRoute(bi: BiTextFn): HostRouteOverride | null {
  return {
    to: '/settings',
    label: bi('配置与说明', 'Settings & Info'),
  }
}

export function useHostStatusBanner(bi: BiTextFn): ComputedRef<HostStatusBanner | null> {
  return computed<HostStatusBanner | null>(() => {
    if (wsPluginState.revoked) {
      return {
        text: bi('WebSpeak 应用会话已结束，请重新打开面板', 'WebSpeak session ended. Reopen the app panel.'),
      }
    }
    if (wsPluginState.isWebSpeak && wsPluginState.controlPolicy === 'readonly') {
      return {
        text: bi('只读模式 · 仅可浏览与查看状态', 'Read-only mode · Browse & view status only'),
      }
    }
    if (wsPluginState.isWebSpeak && wsPluginState.controlPolicy === 'host' && !wsPluginState.canControl) {
      const hostName = wsPluginState.hostNickname || wsPluginState.hostId || bi('房主', 'Host')
      return {
        text: bi(`房主模式 · 当前由「${hostName}」控制播放`, `Host mode · Controlled by "${hostName}"`),
        actionLabel: bi('权限设置', 'Permissions'),
        actionTo: '/settings',
      }
    }
    return null
  })
}
