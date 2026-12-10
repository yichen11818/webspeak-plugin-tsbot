import { getCsrfToken } from './session'
import { DEMO_MODE } from './demoMode'
import { currentServerId } from './servers'
import { getWebSpeakApiBase, getWebSpeakSignal, isWebSpeakRuntime, wsPluginState } from './webspeak'

const RAW_API_BASE = (import.meta as any).env?.VITE_API_BASE || '/api'
const DEFAULT_API_BASE = String(RAW_API_BASE).replace(/\/+$/, '')
const RAW_API_TOKEN = (import.meta as any).env?.VITE_API_TOKEN || ''
const API_TOKEN = String(RAW_API_TOKEN).trim()

function apiBase(): string {
  const wsBase = getWebSpeakApiBase()
  if (wsBase) return wsBase
  const id = currentServerId()
  return id ? `/api/servers/${id}` : DEFAULT_API_BASE
}

export function apiUrl(path: string): string {
  if (/^https?:\/\//i.test(path)) return path
  const normalized = path.startsWith('/') ? path : `/${path}`
  return `${apiBase()}${normalized}`
}

function buildHeaders(extraHeaders?: Record<string, string>, contentType?: string): Record<string, string> {
  const headers: Record<string, string> = { ...(extraHeaders || {}) }

  const hasAuthHeader = Object.keys(headers).some((key) => {
    const lower = key.toLowerCase()
    return lower === 'authorization' || lower === 'x-api-token'
  })

  if (API_TOKEN && !hasAuthHeader) {
    headers.Authorization = `Bearer ${API_TOKEN}`
  }

  const hasContentType = Object.keys(headers).some((key) => key.toLowerCase() === 'content-type')
  if (contentType && !hasContentType) {
    headers['Content-Type'] = contentType
  }

  const csrfToken = getCsrfToken()
  if (csrfToken && !isWebSpeakRuntime() && !Object.keys(headers).some((key) => key.toLowerCase() === 'x-csrf-token')) {
    headers['X-CSRF-Token'] = csrfToken
  }

  return headers
}

function looksLikeHtml(text: string): boolean {
  const sample = text.trimStart().slice(0, 512).toLowerCase()
  return (
    sample.startsWith('<!doctype html') ||
    sample.startsWith('<html') ||
    sample.includes('<html') ||
    sample.includes('<head>') ||
    sample.includes('<body') ||
    sample.includes('<title>')
  )
}

function humanizeHtmlHttpError(status: number): string {
  switch (status) {
    case 413:
      return '请求体积超出反向代理上限（HTTP 413）'
    case 502:
    case 503:
      return `后端服务暂时不可用（HTTP ${status}）`
    case 504:
      return '请求处理超时，请稍后重试（HTTP 504）'
    default:
      return status > 0 ? `服务返回错误页面（HTTP ${status}）` : '网络请求失败'
  }
}

function parseErrorMessage(text: string, status: number): string {
  let msg = (text || '').trim()
  let parsedJson = false
  try {
    const obj = JSON.parse(text)
    if (obj && typeof obj === 'object') {
      parsedJson = true
      const anyObj = obj as any
      const detail = anyObj?.detail
      const message = anyObj?.message
      const nestedMessage = anyObj?.error?.message
      if (typeof detail === 'string' && detail.trim()) {
        msg = detail.trim()
      } else if (detail?.fields && typeof detail.fields === 'object') {
        msg = Object.entries(detail.fields)
          .map(([field, error]) => `${field}: ${String(error)}`)
          .join('；')
      } else if (typeof nestedMessage === 'string' && nestedMessage.trim()) {
        msg = nestedMessage.trim()
      } else if (typeof message === 'string' && message.trim()) {
        msg = message.trim()
      }
    }
  } catch {
  }
  if (!parsedJson && msg && looksLikeHtml(msg)) {
    return humanizeHtmlHttpError(status)
  }
  if (!msg) {
    msg = `HTTP ${status}`
  }
  return msg.replace(/^\s*\d{3}:\s*/g, '')
}

async function requestJson<T>(
  path: string,
  init: RequestInit,
): Promise<T> {
  if (DEMO_MODE) {
    throw new Error('Demo mode is not active in WebSpeak plugin build')
  }
  if (wsPluginState.revoked) {
    throw new Error('插件会话已结束，请重新打开应用面板')
  }
  const signal = getWebSpeakSignal()
  const r = await fetch(`${apiBase()}${path}`, {
    ...init,
    credentials: isWebSpeakRuntime() ? 'omit' : 'include',
    signal: init.signal ?? signal,
  })
  if (!r.ok) {
    const text = await r.text()
    throw new Error(parseErrorMessage(text, r.status))
  }
  return (await r.json()) as T
}

export async function apiGet<T>(path: string, extraHeaders?: Record<string, string>): Promise<T> {
  return await requestJson<T>(
    path,
    {
      headers: buildHeaders(extraHeaders),
    },
  )
}

export async function apiPost<T>(path: string, body: any, extraHeaders?: Record<string, string>): Promise<T> {
  return await requestJson<T>(
    path,
    {
      method: 'POST',
      headers: buildHeaders(extraHeaders, 'application/json'),
      body: JSON.stringify(body),
    },
  )
}

export async function apiPut<T>(path: string, body: any, extraHeaders?: Record<string, string>): Promise<T> {
  return await requestJson<T>(
    path,
    {
      method: 'PUT',
      headers: buildHeaders(extraHeaders, 'application/json'),
      body: JSON.stringify(body),
    },
  )
}

export async function apiDelete<T>(path: string, extraHeaders?: Record<string, string>): Promise<T> {
  return await requestJson<T>(
    path,
    {
      method: 'DELETE',
      headers: buildHeaders(extraHeaders),
    },
  )
}

export async function apiPutFile<T>(path: string, file: File, extraHeaders?: Record<string, string>): Promise<T> {
  return await requestJson<T>(
    path,
    {
      method: 'PUT',
      headers: buildHeaders(extraHeaders, file.type || 'application/octet-stream'),
      body: file,
    },
  )
}

export async function apiPostFile<T>(
  path: string,
  file: File,
  options?: {
    extraHeaders?: Record<string, string>
    onProgress?: (percent: number) => void
  },
): Promise<T> {
  if (DEMO_MODE) {
    throw new Error('Demo mode is not active in WebSpeak plugin build')
  }
  if (wsPluginState.revoked) {
    throw new Error('插件会话已结束，请重新打开应用面板')
  }
  const headers = buildHeaders(options?.extraHeaders, file.type || 'application/octet-stream')
  if (typeof XMLHttpRequest === 'undefined') {
    return await requestJson<T>(path, { method: 'POST', headers, body: file })
  }
  const signal = getWebSpeakSignal()
  if (signal?.aborted) {
    throw new Error('Upload aborted')
  }
  return await new Promise<T>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    const onAbort = () => xhr.abort()
    const cleanup = () => signal?.removeEventListener('abort', onAbort)
    signal?.addEventListener('abort', onAbort, { once: true })

    xhr.open('POST', `${apiBase()}${path}`, true)
    xhr.withCredentials = !isWebSpeakRuntime()
    for (const [k, v] of Object.entries(headers)) {
      xhr.setRequestHeader(k, v)
    }
    xhr.upload.onprogress = (ev) => {
      if (ev.lengthComputable && ev.total > 0 && options?.onProgress) {
        options.onProgress(Math.min(100, Math.round((ev.loaded / ev.total) * 100)))
      }
    }
    xhr.onload = () => {
      cleanup()
      const text = (xhr.responseText || '').trim()
      if (xhr.status >= 200 && xhr.status < 300) {
        try {
          resolve(JSON.parse(text) as T)
        } catch {
          reject(new Error('Invalid JSON response'))
        }
        return
      }
      reject(new Error(parseErrorMessage(text, xhr.status)))
    }
    xhr.onerror = () => {
      cleanup()
      reject(new Error('Network error during upload'))
    }
    xhr.onabort = () => {
      cleanup()
      reject(new Error('Upload aborted'))
    }
    xhr.send(file)
  })
}
