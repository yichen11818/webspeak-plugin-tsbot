import { createApp } from 'vue'
import './style.css'
import { logger } from './utils/logger'
import { loadAppBranding } from './appConfig'
import { initializeTheme } from './theme'
import { applyPlayerSkin, getInitialPlayerSkin } from './playerSkin'
import { initI18n } from './i18n'
import StartupError from './components/StartupError.vue'
import { initWebSpeakBridge } from './webspeak'
import type { ServerEntry } from './servers'

logger.info('TSBot WebSpeak Plugin UI starting...')

async function start(): Promise<void> {
  await initWebSpeakBridge()
  initI18n()
  initializeTheme()
  applyPlayerSkin(getInitialPlayerSkin())
  await loadAppBranding()
  const [{ default: App }, { router }] = await Promise.all([import('./App.vue'), import('./router')])
  const servers: readonly ServerEntry[] = []
  const application = createApp(App, { servers }).use(router)
  await router.isReady()
  application.mount('#app')
}

function showStartupError(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error)
  logger.error('Control panel startup failed', message)
  createApp(StartupError, { message, servers: [] }).mount('#app')
}

start().catch(showStartupError)
