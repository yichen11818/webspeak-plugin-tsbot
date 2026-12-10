import { scopedKey } from './webspeak'

export interface ServerEntry {
  readonly id: string
  readonly name: string
}

export function serverIdFromPath(_path?: string): string {
  return ''
}

export function currentServerId(): string {
  return ''
}

export function serverPageUrl(_id?: string): string {
  return '#/search'
}

export function routerBase(): string {
  return './'
}

export function serverStorageKey(key: string): string {
  return scopedKey(key)
}

export function readServerStorage(key: string): string {
  try {
    return localStorage.getItem(serverStorageKey(key)) || ''
  } catch {
    return ''
  }
}

export function writeServerStorage(key: string, value: string): void {
  try {
    localStorage.setItem(serverStorageKey(key), value)
  } catch {
  }
}

export function removeServerStorage(key: string): void {
  try {
    localStorage.removeItem(serverStorageKey(key))
  } catch {
  }
}

export function parseServerCatalog(_value?: unknown): readonly ServerEntry[] {
  return []
}

export async function loadServerCatalog(): Promise<readonly ServerEntry[]> {
  return []
}

export function validateServerSelection(_servers?: readonly ServerEntry[]): void {
}
