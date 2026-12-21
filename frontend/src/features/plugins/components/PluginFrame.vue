<script setup lang="ts">
import { computed, onMounted, onUnmounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { pluginIframeOrigin } from '@/shared/config/env'
import { PluginBridge, createChannelNonce, isAllowedPluginIframeUrl } from '@/features/plugins/bridge'
import type { PluginContext } from '@/features/plugins/bridge'

const props = defineProps<{
  pluginId: string
  iframeUrl: string
  context: PluginContext
}>()

const { t } = useI18n()
const router = useRouter()
const frame = ref<HTMLIFrameElement | null>(null)
let bridge: PluginBridge | null = null

const appHost = typeof window !== 'undefined' ? window.location.hostname : ''
const allowed = computed(() => isAllowedPluginIframeUrl(props.iframeUrl, pluginIframeOrigin, appHost))
const bridgeNonce = createChannelNonce()
const iframeSrc = computed(() => {
  if (!allowed.value) return props.iframeUrl
  const url = new URL(props.iframeUrl)
  url.hash = new URLSearchParams({ actfbChannel: bridgeNonce, pluginId: props.pluginId }).toString()
  return url.toString()
})

onMounted(() => {
  if (!frame.value || !allowed.value) return
  bridge = new PluginBridge({
    iframe: frame.value,
    pluginId: props.pluginId,
    context: props.context,
    nonce: bridgeNonce,
    navigate: (path) => void router.push(path),
  })
  bridge.start()
})

onUnmounted(() => bridge?.stop())
</script>

<template>
  <div class="space-y-3">
    <Alert class="rounded-none border-gold/60 bg-black">
      <AlertTitle>{{ t('admin.pluginFrame.title') }}</AlertTitle>
      <AlertDescription>
        <span class="block">{{ t('admin.pluginFrame.sandbox') }}</span>
        <span class="mt-1 block">{{ t('admin.pluginFrame.trustedNote') }}</span>
      </AlertDescription>
    </Alert>
    <div v-if="!allowed" class="border border-love/60 bg-black p-4 text-sm text-love">
      {{ t('admin.pluginFrame.rejectedLead') }}
      <code>{{ pluginIframeOrigin }}</code>{{ t('admin.pluginFrame.rejectedTail') }}
    </div>
    <div v-else class="space-y-2">
      <div class="flex flex-wrap items-center gap-2">
        <Badge variant="outline" class="rounded-none">{{ pluginId }}</Badge>
        <span class="break-all text-xs text-muted-foreground">{{ iframeUrl }}</span>
      </div>
      <iframe
        ref="frame"
        :src="iframeSrc"
        sandbox="allow-scripts allow-forms"
        referrerpolicy="no-referrer"
        class="h-[70dvh] w-full border border-border bg-black"
        :title="t('admin.pluginFrame.iframeTitle')"
      />
    </div>
  </div>
</template>