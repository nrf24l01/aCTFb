<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { MenuIcon, TrophyIcon } from '@lucide/vue'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { useSession } from '@/features/auth/session'
import ConfirmDialog from './ConfirmDialog.vue'
import { hasUnsavedChanges } from '@/shared/lib/dirtyState'
import { pluginsApi } from '@/features/plugins/api'
import { isSafeVisiblePluginPath } from '@/features/plugins/bridge'
import ParticipantHeader from './ParticipantHeader.vue'
import AccountMenu from './AccountMenu.vue'
import LocaleSwitcher from './LocaleSwitcher.vue'
import ConnectionStatus from './ConnectionStatus.vue'
import { boardsApi } from '@/features/boards/api/boards'
import { useRecentModuleLifecycle } from '@/features/boards/recentModules'
import { buildShellNavigation, isShellEntryActive, type ShellEntry } from './shellNavigation'
import { routedViewKey } from '@/app/router/viewKey'
import type { Board, BoardPermissionsResponse } from '@/shared/types/api'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const { state, signOut } = useSession()
// Resume hints belong to the signed-in principal: an explicit sign-out or an
// account switch drops the previous account's hint (never on bootstrap states).
useRecentModuleLifecycle()
const mobileOpen = ref(false)
const warning = ref<string | null>(null)
const signOutConfirmOpen = ref(false)
const signingOut = ref(false)

const isAdmin = computed(() => state.user?.roles.includes('admin') ?? false)
const participant = computed(() =>
  ['landing', 'boards', 'board', 'module', 'task', 'scoreboard', 'pentest', 'attack-defense', 'profile', 'forbidden', 'not-found'].includes(String(route.name)),
)
const participantBoard = ref<Board | null>(null)
const studio = computed(() => ['admin-board', 'admin-board-settings', 'admin-module-new', 'admin-module-edit', 'admin-task-new', 'admin-task-edit', 'board-staff'].includes(String(route.name)))
const shellPermissions = ref<BoardPermissionsResponse | null>(null)
let permissionRequest = 0
let pluginRequest = 0
onBeforeUnmount(() => { permissionRequest += 1; pluginRequest += 1 })

watch([() => route.params.boardUuid, studio, () => state.status, () => state.user?.uuid], async ([board, , status]) => {
  const id = ++permissionRequest
  shellPermissions.value = null
  if (typeof board !== 'string' || status !== 'authenticated') return
  try {
    const permissions = await boardsApi.getMyPermissions(board)
    if (id === permissionRequest) shellPermissions.value = permissions
  } catch {
    // The destination owns the error/denied UI; unknown permissions grant no navigation.
  }
}, { immediate: true })

const studioPath = computed(() => {
  const permissions = shellPermissions.value
  if (!permissions || permissions.boardUuid !== route.params.boardUuid) return undefined
  const manageable = ['module.create', 'module.update', 'module.tasks.manage', 'module.submissions.read', 'board.update']
  if (isAdmin.value || permissions.permissions.some((code) => manageable.includes(code)) ||
      permissions.modules.some((module) => module.permissions.some((code) => manageable.includes(code)))) {
    return `/admin/boards/${permissions.boardUuid}`
  }
  return undefined
})

watch(
  () => state.sessionLost,
  async (lost) => {
    if (lost && !route.meta.public) {
      const redirect = route.fullPath
      // Unmount private editors before navigation so a dirty guard cannot keep
      // a revoked principal's page alive or block the session-ended route.
      await nextTick()
      if (state.sessionLost) void router.replace({ name: 'sign-in', query: { redirect } })
    }
  },
)
const nav = computed(() => buildShellNavigation({
  mode: studio.value ? 'studio' : participant.value ? 'participant' : 'platform',
  authenticated: state.status === 'authenticated',
  isAdmin: isAdmin.value,
  boardUuid: typeof route.params.boardUuid === 'string' ? route.params.boardUuid : undefined,
  permissions: shellPermissions.value,
}, t))

const pluginMenu = ref<Array<{ label: string; to: string }>>([])

watch(
  [() => state.status, () => state.user?.uuid],
  async ([status]) => {
    const id = ++pluginRequest
    pluginMenu.value = []
    if (status !== 'authenticated') {
      pluginMenu.value = []
      return
    }
    try {
      const response = await pluginsApi.visible()
      if (id !== pluginRequest) return
      pluginMenu.value = response.items.flatMap((plugin) =>
        plugin.menu
          .filter((item) => isSafeVisiblePluginPath(plugin.id, item.path))
          .map((item) => ({ label: item.label, to: item.path })),
      )
    } catch {
      if (id === pluginRequest) pluginMenu.value = []
    }
  },
  { immediate: true },
)

function isActive(entry: ShellEntry): boolean {
  return isShellEntryActive(entry, route.path, route.query.section)
}

async function handleSignOut() {
  if (hasUnsavedChanges()) {
    signOutConfirmOpen.value = true
    return
  }
  await completeSignOut()
}

async function completeSignOut() {
  if (signingOut.value) return
  signingOut.value = true
  warning.value = await signOut()
  signOutConfirmOpen.value = false
  mobileOpen.value = false
  await router.push('/sign-in')
  signingOut.value = false
}
</script>

<template>
  <ConfirmDialog
    :open="signOutConfirmOpen"
    :title="t('auth.signOutDiscardTitle')"
    :description="t('auth.signOutDiscardBody')"
    :confirm-label="t('auth.signOutDiscardConfirm')"
    destructive
    :pending="signingOut"
    @update:open="signOutConfirmOpen = $event"
    @confirm="completeSignOut"
  />
  <div v-if="route.meta.bare" class="min-h-dvh bg-black">
    <header class="flex h-12 items-center border-b border-border px-4">
      <RouterLink to="/" class="font-bold tracking-wider">aCTFb</RouterLink>
    </header>
    <main class="mx-auto w-full max-w-md px-4 py-10">
      <Alert v-if="warning" class="mb-6 rounded-none border-gold/60 bg-black">
        <AlertTitle>{{ t('auth.signOutWarning') }}</AlertTitle>
        <AlertDescription>{{ warning }}</AlertDescription>
      </Alert>
      <RouterView />
    </main>
  </div>

  <div v-else class="min-h-dvh bg-black">
    <header class="sticky top-0 z-30 flex flex-wrap items-center border-b border-border bg-background" :class="participant ? 'min-h-14' : 'h-12 max-md:h-14'">
      <Sheet v-model:open="mobileOpen">
        <SheetTrigger as-child>
          <Button variant="ghost" class="h-14 min-h-11 w-12 shrink-0 rounded-none border-r border-border md:hidden" :aria-label="t('navigation.openMenu')">
            <MenuIcon class="size-5" />
          </Button>
        </SheetTrigger>
        <SheetContent side="left" class="w-72 rounded-none border-border bg-black p-0">
          <SheetHeader class="border-b border-border px-4 py-3 text-left">
            <SheetTitle>aCTFb</SheetTitle>
            <SheetDescription class="sr-only">{{ t('navigation.menuDescription') }}</SheetDescription>
          </SheetHeader>
          <nav class="flex flex-col p-2" :aria-label="t('navigation.navigation')">
            <RouterLink
              v-for="entry in nav"
              :key="entry.to"
              :to="entry.to"
              class="flex min-h-11 items-center border-l-2 px-3 text-sm"
              :class="isActive(entry) ? 'border-primary bg-muted text-foreground' : 'border-transparent text-muted-foreground hover:bg-muted hover:text-foreground'"
              @click="mobileOpen = false"
            >
              {{ entry.label }}
            </RouterLink>
            <RouterLink
              v-if="participant && participantBoard?.rating.visibility === 'PUBLIC'"
              :to="`/boards/${participantBoard.uuid}/scoreboard`"
              class="flex min-h-11 items-center px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
              @click="mobileOpen = false"
            >{{ t('navigation.scoreboard') }}</RouterLink>
            <div v-if="pluginMenu.length > 0" class="mt-2 border-t border-border pt-2">
              <p class="px-3 py-1 text-[11px] uppercase tracking-[0.08em] text-muted-foreground">{{ t('navigation.plugins') }}</p>
              <RouterLink
                v-for="entry in pluginMenu"
                :key="entry.to"
                :to="entry.to"
                class="flex min-h-11 items-center border-l-2 border-transparent px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
                @click="mobileOpen = false"
              >
                {{ entry.label }}
              </RouterLink>
            </div>
            <Button v-if="state.status === 'authenticated'" variant="ghost" class="mt-3 justify-start" @click="handleSignOut">{{ t('auth.signOut') }}</Button>
          </nav>
        </SheetContent>
      </Sheet>

      <RouterLink :to="participant ? '/boards' : '/'" class="flex shrink-0 items-center px-4 font-bold tracking-wider" :class="participant ? 'w-auto' : 'w-[212px] border-r border-border max-md:w-auto max-md:border-r-0'">
        aCTFb
      </RouterLink>
      <!-- RF09: authorized scoreboard action lives in the top row on phones;
           the context row is only the board/module switchers. -->
      <RouterLink
        v-if="participant && participantBoard?.rating.visibility === 'PUBLIC'"
        :to="`/boards/${participantBoard.uuid}/scoreboard`"
        class="inline-flex shrink-0 items-center justify-center rounded-none px-2 text-muted-foreground hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring md:hidden"
        :aria-label="t('navigation.scoreboard')"
      >
        <TrophyIcon aria-hidden="true" class="size-5" />
      </RouterLink>
      <!-- V4 mobile shell: board context and module switcher drop to their own
           full-width row below the Menu | aCTFb | Account top bar, so names
           stay meaningfully readable. -->
      <div
        v-if="participant"
        class="max-md:order-last max-md:basis-full max-md:w-full md:contents"
        data-slot="participant-context-row"
      >
        <ParticipantHeader :authenticated="state.status === 'authenticated'" :principal-uuid="state.user?.uuid" @context="participantBoard = $event" />
      </div>

      <div class="flex min-w-0 items-center justify-end gap-2 px-2" :class="participant ? 'shrink-0' : 'flex-1'">
        <!-- §8.2: language is always reachable from the shell, including phones. -->
        <LocaleSwitcher class="max-md:hidden" />
        <AccountMenu
          v-if="state.status === 'authenticated' && state.user"
          :username="state.user.username"
          :studio-path="studioPath"
          :platform-admin="isAdmin"
          @sign-out="handleSignOut"
        />
        <Button v-else as-child variant="outline" class="h-10 rounded-none max-md:h-11">
          <RouterLink to="/sign-in">{{ t('auth.signIn') }}</RouterLink>
        </Button>
      </div>
    </header>

    <div class="flex">
      <aside v-if="!participant" class="sticky top-12 hidden h-[calc(100dvh-3rem)] w-[232px] shrink-0 border-r border-border bg-sidebar md:block">
        <nav class="flex flex-col p-2" :aria-label="t('navigation.navigation')">
          <RouterLink
            v-for="entry in nav"
            :key="entry.to"
            :to="entry.to"
            class="flex min-h-10 items-center border-l-2 px-3 text-sm"
            :class="isActive(entry) ? 'border-primary bg-muted text-foreground' : 'border-transparent text-muted-foreground hover:bg-muted hover:text-foreground'"
          >
            {{ entry.label }}
          </RouterLink>
          <div v-if="pluginMenu.length > 0" class="mt-2 border-t border-border pt-2">
            <p class="px-3 py-1 text-[11px] uppercase tracking-[0.08em] text-muted-foreground">{{ t('navigation.plugins') }}</p>
            <RouterLink
              v-for="entry in pluginMenu"
              :key="entry.to"
              :to="entry.to"
              class="flex min-h-10 items-center border-l-2 border-transparent px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              {{ entry.label }}
            </RouterLink>
          </div>
        </nav>
        <p class="mt-auto px-4 py-4 text-xs text-muted-foreground">{{ studio ? t('navigation.boardStudio') : t('navigation.admin') }}</p>
      </aside>

      <main class="min-w-0 flex-1 max-md:[&>*]:pt-2">
        <!-- App-level connectivity hint: renders nothing while online, so it
             never shifts the measured surfaces. -->
        <ConnectionStatus class="mx-auto mt-4 w-full max-w-[1600px] px-4 sm:px-6" />
        <div v-if="state.sessionLost || warning" class="mx-auto w-full max-w-[1600px] px-4 pt-4 sm:px-6">
          <Alert v-if="state.sessionLost" class="rounded-none border-love/60 bg-black">
            <AlertTitle>{{ t('auth.sessionEnded') }}</AlertTitle>
            <AlertDescription>{{ t('auth.sessionExpired') }}</AlertDescription>
          </Alert>
          <Alert v-if="warning" class="mt-2 rounded-none border-gold/60 bg-black">
            <AlertTitle>{{ t('auth.signOutWarning') }}</AlertTitle>
            <AlertDescription>{{ warning }}</AlertDescription>
          </Alert>
        </div>
        <RouterView v-slot="{ Component }">
          <component
            :is="Component"
            v-if="route.meta.public || state.status === 'authenticated'"
            :key="`${state.user?.uuid ?? 'public'}:${routedViewKey(route)}`"
          />
        </RouterView>
      </main>
    </div>
  </div>
</template>
