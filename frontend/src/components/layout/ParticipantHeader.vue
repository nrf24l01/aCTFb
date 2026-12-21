<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { boardsApi } from '@/features/boards/api/boards'
import type { Board, BoardListItem, ModuleListItem } from '@/shared/types/api'

const props = defineProps<{ authenticated: boolean; principalUuid?: string }>()
const emit = defineEmits<{ context: [board: Board | null] }>()
const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const board = ref<Board | null>(null)
const modules = ref<ModuleListItem[]>([])
const joinedBoards = ref<BoardListItem[]>([])
let request = 0
let boardRequest = 0
onBeforeUnmount(() => { request += 1; boardRequest += 1 })

watch([() => props.authenticated, () => props.principalUuid], async ([authenticated]) => {
  const id = ++boardRequest
  joinedBoards.value = []
  if (!authenticated) return
  try {
    let offset = 0
    do {
      const page = await boardsApi.listBoards({ limit: 100, offset })
      if (id !== boardRequest) return
      joinedBoards.value.push(...page.items.filter((item) => item.joined))
      offset += page.items.length
      if (!page.items.length || offset >= page.total) break
    } while (id === boardRequest)
  } catch {
    // Unknown discovery data grants no switcher destination; All boards remains available.
    if (id === boardRequest) joinedBoards.value = []
  }
}, { immediate: true })

watch([() => route.params.boardUuid, () => props.authenticated, () => props.principalUuid], async ([uuid, authenticated]) => {
  const id = ++request
  board.value = null
  emit('context', null)
  modules.value = []
  if (typeof uuid !== 'string' || !authenticated) return
  try {
    const [context, page] = await Promise.all([
      boardsApi.getBoard(uuid),
      boardsApi.listModules(uuid, { limit: 100 }),
    ])
    if (id !== request) return
    board.value = context
    emit('context', context)
    modules.value = page.items
    let offset = page.items.length
    while (offset < page.total) {
      const next = await boardsApi.listModules(uuid, { limit: 100, offset })
      if (id !== request) return
      modules.value.push(...next.items)
      if (!next.items.length) break
      offset += next.items.length
    }
  } catch {
    // The page owns the error/denied UI. No previous private context survives.
  }
}, { immediate: true, flush: 'sync' })

function selectBoard(value: unknown) {
  if (value === '__all__') {
    void router.push('/boards')
    return
  }
  if (joinedBoards.value.some((item) => item.uuid === value)) void router.push(`/boards/${value}`)
}

function selectModule(value: unknown) {
  const module = modules.value.find((item) => item.uuid === value)
  if (!module || !board.value) return
  const suffix = module.type === 'ATTACK_DEFENSE' ? '/attack-defense' : module.type === 'PENTEST' ? '/pentest' : ''
  void router.push(`/boards/${board.value.uuid}/modules/${module.uuid}${suffix}`)
}
</script>

<template>
  <nav class="grid grid-cols-2 items-stretch gap-1 px-2 pb-1 md:flex md:items-center md:gap-3 md:px-0 md:pb-0" :aria-label="t('navigation.participantContext')">
    <Select :model-value="board?.uuid ?? '__all__'" @update:model-value="selectBoard">
      <SelectTrigger :aria-label="t('navigation.switchBoard')" :title="board?.name ?? t('navigation.allBoards')" class="h-10 min-w-0 w-full border-border text-sm md:h-9 md:w-auto md:min-w-0 md:max-w-64 md:border-transparent md:bg-transparent md:px-2">
        <SelectValue :placeholder="t('navigation.allBoards')" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value="__all__">{{ t('navigation.allBoards') }}</SelectItem>
        <SelectItem v-if="board && !joinedBoards.some((item) => item.uuid === board?.uuid)" :value="board.uuid">{{ board.name }}</SelectItem>
        <SelectItem v-for="item in joinedBoards" :key="item.uuid" :value="item.uuid">{{ item.name }}</SelectItem>
      </SelectContent>
    </Select>
    <Select v-if="modules.length" :model-value="String(route.params.moduleUuid ?? '')" @update:model-value="selectModule">
      <SelectTrigger :aria-label="t('navigation.switchModule')" class="h-10 min-w-0 w-full border-border text-sm md:h-9 md:w-auto md:min-w-0 md:max-w-64">
        <SelectValue :placeholder="t('navigation.chooseModule')" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem v-for="module in modules" :key="module.uuid" :value="module.uuid">{{ module.name }}</SelectItem>
      </SelectContent>
    </Select>
    <RouterLink
      v-if="board?.rating.visibility === 'PUBLIC'"
      :to="`/boards/${board.uuid}/scoreboard`"
      class="hidden md:inline-flex md:min-h-9 md:items-center md:text-sm md:hover:underline"
    >{{ t('navigation.scoreboard') }}</RouterLink>
  </nav>
</template>
