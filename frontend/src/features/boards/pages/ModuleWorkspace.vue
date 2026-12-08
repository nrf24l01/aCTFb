<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { useRoute } from 'vue-router'
import ModulePage from './ModulePage.vue'
import type { Task } from '@/shared/types/api'

const route = useRoute()
const grid = ref<{
  refreshProgress: () => Promise<void>
  taskTypeFor?: (uuid: string) => Task['type'] | null
} | null>(null)
const element = ref<HTMLElement | null>(null)
const selected = computed(() => typeof route.params.taskUuid === 'string')
const selectedTaskType = ref<Task['type'] | null>(null)
// Geometry only. A list item is not authority for content or participation:
// the keyed reader still clears old content and requires a fresh task read.
const loadingType = ref<Task['type'] | null>(null)
const expanded = computed(() => route.query.view === 'expanded')
const scope = computed(() => `${route.params.boardUuid}/${route.params.moduleUuid}`)
const split = computed(() => selected.value && (selectedTaskType.value ?? loadingType.value) === 'FLAG' && !expanded.value)
let returnScroll = 0
let returnGridScroll = 0
watch([scope, () => route.params.taskUuid], ([nextScope, uuid], [previousScope]) => {
  selectedTaskType.value = null
  loadingType.value = nextScope === previousScope && typeof uuid === 'string'
    ? grid.value?.taskTypeFor?.(uuid) ?? null
    : null
}, { flush: 'sync' })
function onLoaded(task: Task | null) {
  loadingType.value = null
  selectedTaskType.value = task?.type ?? null
}
watch([split, () => route.params.taskUuid], async ([available]) => {
  if (!available) return
  await nextTick()
  if (!split.value || !window.matchMedia('(min-width: 1200px)').matches) return
  // A narrower grid changes row positions. Anchor the selected tile once when
  // the authorized split opens, not on subsequent updates/user scrolling.
  const tile = Array.from(element.value?.querySelectorAll<HTMLElement>('[data-task-uuid]') ?? [])
    .find((item) => item.dataset.taskUuid === route.params.taskUuid)
  tile?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
})

watch(() => route.params.taskUuid, (task, previous) => {
  if (task && !previous) {
    returnScroll = window.scrollY
    returnGridScroll = element.value?.querySelector('.module-workspace__grid')?.scrollTop ?? 0
  }
})
watch(() => route.params.taskUuid, async (task, previous) => {
  await nextTick()
  if (task) {
    if (window.matchMedia('(max-width: 1199px)').matches) window.scrollTo(0, 0)
    element.value?.querySelector<HTMLElement>('[data-task-heading]')?.focus({ preventScroll: true })
  } else if (previous) {
    window.scrollTo(0, returnScroll)
    const gridElement = element.value?.querySelector('.module-workspace__grid')
    if (gridElement) gridElement.scrollTop = returnGridScroll
    const link = Array.from(element.value?.querySelectorAll<HTMLElement>('[data-task-uuid]') ?? [])
      .find((item) => item.dataset.taskUuid === previous)
    link?.focus({ preventScroll: true })
  }
}, { flush: 'post' })
</script>

<template>
  <div
    ref="element"
    class="module-workspace"
    :class="{ 'module-workspace--selected': selected, 'module-workspace--split': split }"
  >
    <div class="module-workspace__grid" :key="scope">
      <ModulePage ref="grid" />
    </div>
    <div v-if="selected" class="module-workspace__detail">
      <RouterView v-slot="{ Component }">
        <component
          :is="Component"
          :key="`${scope}/${route.params.taskUuid}`"
          :embedded="selectedTaskType === 'FLAG'"
          @loaded="onLoaded"
          @submitted="grid?.refreshProgress()"
        />
      </RouterView>
    </div>
  </div>
</template>

<style scoped>
.module-workspace, .module-workspace__grid, .module-workspace__detail { min-width: 0; }
.module-workspace--selected .module-workspace__grid { display: none; }
@media (min-width: 1200px) {
  .module-workspace {
    display: grid;
    height: calc(100dvh - 56px);
  }
  .module-workspace__grid, .module-workspace__detail { overflow-y: auto; }
  .module-workspace--split {
    grid-template-columns: minmax(0, 1fr) minmax(480px, 46%);
  }
  .module-workspace--split .module-workspace__grid { display: block; }
  .module-workspace__detail { border-left: 1px solid var(--border); }
}
</style>
