<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { boardsApi } from '@/features/boards/api/boards'
import type { Board, ModuleListItem } from '@/shared/types/api'

const props = defineProps<{ authenticated: boolean }>()
const emit = defineEmits<{ context: [board: Board | null] }>()
const route = useRoute()
const router = useRouter()
const board = ref<Board | null>(null)
const modules = ref<ModuleListItem[]>([])
let request = 0
onBeforeUnmount(() => { request += 1 })

watch([() => route.params.boardUuid, () => props.authenticated], async ([uuid, authenticated]) => {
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
  } catch {
    // The page owns the error/denied UI. No previous private context survives.
  }
}, { immediate: true })

function selectModule(value: unknown) {
  const module = modules.value.find((item) => item.uuid === value)
  if (!module || !board.value) return
  const suffix = module.type === 'ATTACK_DEFENSE' ? '/attack-defense' : module.type === 'PENTEST' ? '/pentest' : ''
  void router.push(`/boards/${board.value.uuid}/modules/${module.uuid}${suffix}`)
}
</script>

<template>
  <nav class="flex min-w-0 flex-1 items-center gap-3" aria-label="Participant context">
    <RouterLink v-if="board" :to="`/boards/${board.uuid}`" class="hidden min-w-0 max-w-64 truncate text-sm hover:underline sm:block">
      {{ board.name }}
    </RouterLink>
    <RouterLink v-else to="/boards" class="text-sm">Boards</RouterLink>
    <Select v-if="modules.length" :model-value="String(route.params.moduleUuid ?? '')" @update:model-value="selectModule">
      <SelectTrigger aria-label="Switch module" class="h-11 min-w-0 max-w-64 flex-1 sm:flex-none">
        <SelectValue placeholder="Choose module" />
      </SelectTrigger>
      <SelectContent>
        <SelectItem v-for="module in modules" :key="module.uuid" :value="module.uuid">{{ module.name }}</SelectItem>
      </SelectContent>
    </Select>
    <RouterLink
      v-if="board?.rating.visibility === 'PUBLIC'"
      :to="`/boards/${board.uuid}/scoreboard`"
      class="hidden shrink-0 text-sm hover:underline lg:block"
    >Scoreboard</RouterLink>
  </nav>
</template>
