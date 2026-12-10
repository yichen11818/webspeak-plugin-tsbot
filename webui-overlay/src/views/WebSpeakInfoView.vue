<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { ExternalLink, RefreshCw, Shield, Sliders, Users, Music2, Check, Trash2 } from 'lucide-vue-next'
import AudioPreferencesPanel from '../components/AudioPreferencesPanel.vue'
import {
  claimWebSpeakHost,
  refreshWebSpeakStatus,
  transferWebSpeakHost,
  wsPluginState,
} from '../webspeak'
import { readServerStorage, removeServerStorage, writeServerStorage } from '../servers'
import { clearLikesCache } from '../utils/likesCache'
import { useI18n } from '../i18n'

const USER_COOKIE_KEY = 'tsbot_user_netease_cookie'
const { bi } = useI18n()

const busy = ref(false)
const feedback = ref('')
const feedbackError = ref('')
const cookieInput = ref(readServerStorage(USER_COOKIE_KEY))
const hasPersonalCookie = computed(() => Boolean(cookieInput.value.trim()))

const policyLabel = computed(() => {
  if (wsPluginState.controlPolicy === 'host') return bi('房主控制（Host）', 'Host Control (host)')
  if (wsPluginState.controlPolicy === 'readonly') return bi('只读浏览（Read-only）', 'Read-only (readonly)')
  return bi('全员协同控制（Everyone）', 'Shared Control (everyone)')
})

async function handleRefresh() {
  busy.value = true
  feedback.value = ''
  feedbackError.value = ''
  try {
    await refreshWebSpeakStatus()
    feedback.value = bi('状态已刷新', 'Status refreshed')
  } catch (err: any) {
    feedbackError.value = err?.message || bi('刷新失败', 'Refresh failed')
  } finally {
    busy.value = false
  }
}

async function handleClaimHost() {
  busy.value = true
  feedback.value = ''
  feedbackError.value = ''
  try {
    await claimWebSpeakHost()
    feedback.value = bi('已接管当前房间播控房主', 'Claimed playback host for this room')
  } catch (err: any) {
    feedbackError.value = err?.message || bi('接管房主失败', 'Failed to claim host')
  } finally {
    busy.value = false
  }
}

async function handleTransferHost(targetId: string) {
  busy.value = true
  feedback.value = ''
  feedbackError.value = ''
  try {
    await transferWebSpeakHost(targetId)
    feedback.value = bi('已移交房主权限', 'Host control transferred')
  } catch (err: any) {
    feedbackError.value = err?.message || bi('移交失败', 'Transfer failed')
  } finally {
    busy.value = false
  }
}

function savePersonalCookie() {
  const val = cookieInput.value.trim()
  if (!val) {
    clearPersonalCookie()
    return
  }
  writeServerStorage(USER_COOKIE_KEY, val)
  feedbackError.value = ''
  feedback.value = bi(
    '已在本浏览器为当前应用源保存个人网易云 Cookie',
    'Saved personal Netease cookie in this browser for the current app origin',
  )
}

function clearPersonalCookie() {
  cookieInput.value = ''
  removeServerStorage(USER_COOKIE_KEY)
  void clearLikesCache()
  feedbackError.value = ''
  feedback.value = bi('已清除本地网易云 Cookie', 'Cleared local Netease cookie')
}

onMounted(() => {
  if (wsPluginState.isWebSpeak) {
    void refreshWebSpeakStatus()
  }
})
</script>

<template>
  <div class="h-full overflow-y-auto px-4 py-6 md:px-8">
    <div class="mx-auto max-w-4xl space-y-6">
      <div class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="text-xl font-bold text-gray-900">{{ bi('WebSpeak 协同与插件信息', 'WebSpeak Collaboration & Plugin Info') }}</h2>
          <p class="mt-1 text-sm text-gray-500">{{ bi('查看当前语音房间权限策略、输出音效设置与个人歌单账号', 'Inspect room playback permissions, output audio FX, and personal Netease likes cookie') }}</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button
            type="button"
            class="btn-secondary flex items-center gap-1.5 text-sm"
            :disabled="busy || wsPluginState.statusLoading"
            @click="handleRefresh"
          >
            <RefreshCw :size="15" :class="{ 'animate-spin': busy || wsPluginState.statusLoading }" />
            <span>{{ bi('刷新状态', 'Refresh Status') }}</span>
          </button>
          <a
            v-if="wsPluginState.webUiUrl"
            :href="wsPluginState.webUiUrl"
            target="_blank"
            rel="noopener noreferrer"
            class="btn-primary flex items-center gap-1.5 text-sm"
          >
            <span>{{ bi('打开 TSBot 独立管理后台', 'Open TSBot Admin Console') }}</span>
            <ExternalLink :size="14" />
          </a>
        </div>
      </div>

      <div v-if="feedback" class="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-sm text-emerald-700">
        {{ feedback }}
      </div>
      <div v-if="feedbackError || wsPluginState.statusError" class="rounded-xl border border-red-200 bg-red-50 px-4 py-2.5 text-sm text-red-700">
        {{ feedbackError || wsPluginState.statusError }}
      </div>

      <section class="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
        <div class="flex items-center gap-2 text-base font-semibold text-gray-900">
          <Shield :size="18" class="text-blue-600" />
          <span>{{ bi('连接与权限边界', 'Connection & Security Boundary') }}</span>
        </div>
        <div class="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 text-sm">
          <div class="rounded-xl border border-gray-200 bg-gray-50/70 p-3.5">
            <div class="text-xs text-gray-500">{{ bi('播控策略', 'Control Policy') }}</div>
            <div class="mt-1 font-semibold text-gray-900">{{ policyLabel }}</div>
          </div>
          <div class="rounded-xl border border-gray-200 bg-gray-50/70 p-3.5">
            <div class="text-xs text-gray-500">{{ bi('作用域与目标', 'Scope & Target') }}</div>
            <div class="mt-1 font-semibold text-gray-900 truncate">
              {{ wsPluginState.scopeType === 'server' ? bi('TS 服务器', 'TS Server') : bi('网关实例', 'Gateway Instance') }}
              <span v-if="wsPluginState.target"> · {{ wsPluginState.target }}</span>
            </div>
          </div>
          <div class="rounded-xl border border-gray-200 bg-gray-50/70 p-3.5">
            <div class="text-xs text-gray-500">{{ bi('当前身份', 'Current Identity') }}</div>
            <div class="mt-1 font-semibold text-gray-900 truncate">
              {{ wsPluginState.selfNickname || wsPluginState.selfId || bi('WebSpeak 用户', 'WebSpeak User') }}
              <span v-if="wsPluginState.controlPolicy === 'host' && wsPluginState.isHost" class="ml-1 text-blue-600">{{ bi('（房主）', '(Host)') }}</span>
            </div>
          </div>
        </div>
        <p class="mt-3 text-xs text-gray-500">
          {{ bi(
            '安全说明：插件代理仅开放点歌、队列、播控与歌词等用户功能；TSBot 管理员配置、密码修改、共享平台 Cookie 授权与大文件上传统一在 TSBot 独立控制台管理。',
            'Security note: This plugin proxy exposes only listener playback, search, queue, and lyrics routes. Admin settings, password management, shared account login, and large media uploads remain on the standalone TSBot console.',
          ) }}
        </p>
      </section>

      <section v-if="wsPluginState.controlPolicy === 'host'" class="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div class="flex items-center gap-2 text-base font-semibold text-gray-900">
            <Users :size="18" class="text-blue-600" />
            <span>{{ bi('房主权限管理', 'Room Host Control') }}</span>
          </div>
          <button
            v-if="!wsPluginState.isHost"
            type="button"
            class="btn-primary text-xs"
            :disabled="busy"
            @click="handleClaimHost"
          >
            {{ bi('接管房主', 'Claim Host') }}
          </button>
        </div>
        <p class="mt-2 text-sm text-gray-600">
          {{ bi('当前房主：', 'Current host: ') }}<b>{{ wsPluginState.hostNickname || wsPluginState.hostId || bi('暂无（点击接管即可获得控制权）', 'None (click Claim Host to take control)') }}</b>
        </p>
        <div v-if="wsPluginState.members.length" class="mt-3 flex flex-wrap gap-2">
          <div
            v-for="m in wsPluginState.members"
            :key="String(m.id)"
            class="flex items-center gap-2 rounded-lg border border-gray-200 bg-gray-50 px-3 py-1.5 text-xs"
          >
            <span class="font-medium text-gray-800">{{ m.nickname || m.id }}</span>
            <span v-if="String(m.id) === String(wsPluginState.hostId)" class="rounded bg-blue-100 px-1.5 py-0.5 text-[10px] font-semibold text-blue-700">{{ bi('房主', 'Host') }}</span>
            <button
              v-else-if="wsPluginState.isHost"
              type="button"
              class="text-blue-600 hover:underline"
              :disabled="busy"
              @click="handleTransferHost(String(m.id))"
            >
              {{ bi('移交', 'Transfer') }}
            </button>
          </div>
        </div>
      </section>

      <section v-if="wsPluginState.allowAudioFx && wsPluginState.canControl" class="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
        <div class="mb-3 flex items-center gap-2 text-base font-semibold text-gray-900">
          <Sliders :size="18" class="text-blue-600" />
          <span>{{ bi('频道输出音效', 'Channel Output Audio FX') }}</span>
        </div>
        <AudioPreferencesPanel />
      </section>

      <section v-if="wsPluginState.allowPersonalNetease" class="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm">
        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-2 text-base font-semibold text-gray-900">
            <Music2 :size="18" class="text-blue-600" />
            <span>{{ bi('个人网易云 Cookie（用于「我喜欢的」）', 'Personal Netease Cookie (for Liked Songs)') }}</span>
          </div>
          <span class="text-xs" :class="hasPersonalCookie ? 'text-emerald-600' : 'text-gray-400'">
            {{ hasPersonalCookie ? bi('已保存', 'Saved') : bi('未设置', 'Not set') }}
          </span>
        </div>
        <p class="mt-2 text-xs text-gray-500">
          {{ bi(
            '仅保存在当前浏览器的本地存储中（不上传到插件后端持久存储），用于拉取您自己的网易云「我喜欢的」歌单。',
            'Stored only in this browser local storage (never persisted by the plugin backend) to fetch your personal Netease Liked Songs.',
          ) }}
        </p>
        <div class="mt-3 flex flex-col gap-2 sm:flex-row">
          <input
            v-model="cookieInput"
            type="password"
            autocomplete="off"
            :placeholder="bi('粘贴 MUSIC_U=... 完整 Cookie', 'Paste full MUSIC_U=... cookie')"
            class="flex-1 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-sm text-gray-900 outline-none focus:border-blue-500 focus:bg-white"
          />
          <div class="flex gap-2">
            <button type="button" class="btn-primary flex items-center gap-1 text-xs" @click="savePersonalCookie">
              <Check :size="14" />
              <span>{{ bi('保存', 'Save') }}</span>
            </button>
            <button v-if="hasPersonalCookie" type="button" class="btn-secondary flex items-center gap-1 text-xs" @click="clearPersonalCookie">
              <Trash2 :size="14" />
              <span>{{ bi('清除', 'Clear') }}</span>
            </button>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>
