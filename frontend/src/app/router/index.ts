import { createRouter, createWebHistory } from 'vue-router'
import AppShell from '@/components/layout/AppShell.vue'
import { initSession, useSession } from '@/features/auth/session'

const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      component: AppShell,
      children: [
        { path: '', name: 'landing', component: () => import('@/features/site/pages/LandingPage.vue'), meta: { public: true } },
        {
          path: 'sign-in',
          name: 'sign-in',
          component: () => import('@/features/auth/pages/SignInPage.vue'),
          meta: { public: true, bare: true },
        },
        {
          path: 'register',
          name: 'register',
          component: () => import('@/features/auth/pages/RegisterPage.vue'),
          meta: { public: true, bare: true },
        },
        {
          path: 'confirm-email',
          name: 'confirm-email',
          component: () => import('@/features/auth/pages/ConfirmEmailPage.vue'),
          meta: { public: true, bare: true },
        },
        {
          path: 'reset-password',
          name: 'reset-password-request',
          component: () => import('@/features/auth/pages/ResetPasswordRequestPage.vue'),
          meta: { public: true, bare: true },
        },
        {
          path: 'reset-password/confirm',
          name: 'reset-password-confirm',
          component: () => import('@/features/auth/pages/ResetPasswordPage.vue'),
          meta: { public: true, bare: true },
        },
        {
          path: 'boards',
          name: 'boards',
          component: () => import('@/features/boards/pages/BoardsPage.vue'),
          meta: { public: true },
        },
        {
          path: 'boards/:boardUuid',
          name: 'board',
          component: () => import('@/features/boards/pages/BoardPage.vue'),
          meta: { public: true },
        },
        {
          path: 'boards/:boardUuid/scoreboard',
          name: 'scoreboard',
          component: () => import('@/features/boards/pages/ScoreboardPage.vue'),
        },
        {
          // The module grid is the durable workspace. A selected task is an
          // overlay driven by `?task=<uuid>` on this same route, so opening and
          // closing it never remounts the grid or loses filter/scroll state.
          path: 'boards/:boardUuid/modules/:moduleUuid',
          name: 'module',
          component: () => import('@/features/boards/pages/ModuleWorkspace.vue'),
        },
        {
          // Canonical standalone task page for new tabs, shared links and long
          // work. Always the full page: never a forced grid or split pane.
          path: 'boards/:boardUuid/modules/:moduleUuid/tasks/:taskUuid',
          name: 'task',
          component: () => import('@/features/boards/pages/TaskPage.vue'),
        },
        {
          path: 'boards/:boardUuid/modules/:moduleUuid/pentest',
          name: 'pentest',
          component: () => import('@/features/pentest/pages/PentestPage.vue'),
        },
        {
          path: 'boards/:boardUuid/modules/:moduleUuid/attack-defense',
          name: 'attack-defense',
          component: () => import('@/features/attack-defense/pages/ADModulePage.vue'),
        },
        {
          path: 'boards/:boardUuid/staff',
          name: 'board-staff',
          component: () => import('@/features/boards/pages/BoardStaffPage.vue'),
        },
        {
          path: 'profile',
          name: 'profile',
          component: () => import('@/features/auth/pages/ProfilePage.vue'),
        },
        {
          path: 'admin',
          name: 'admin',
          redirect: '/admin/boards',
        },
        {
          path: 'admin/boards',
          name: 'admin-boards',
          component: () => import('@/features/admin/pages/AdminBoardsPage.vue'),
        },
        {
          path: 'admin/users',
          name: 'admin-users',
          component: () => import('@/features/admin/pages/AdminUsersPage.vue'),
        },
        {
          path: 'admin/access-groups',
          name: 'admin-access-groups',
          component: () => import('@/features/admin/pages/AdminAccessGroupsPage.vue'),
        },
        {
          path: 'admin/site',
          name: 'admin-site',
          component: () => import('@/features/site/pages/AdminSitePage.vue'),
        },
        {
          path: 'admin/integrations',
          name: 'admin-integrations',
          component: () => import('@/features/admin/pages/AdminIntegrationsPage.vue'),
        },
        {
          path: 'admin/templates',
          name: 'admin-templates',
          component: () => import('@/features/admin/pages/AdminTemplatesPage.vue'),
        },
        {
          path: 'admin/projects',
          name: 'admin-projects-library',
          component: () => import('@/features/admin/pages/AdminLibraryPage.vue'),
        },
        {
          path: 'admin/projects/:projectUuid',
          name: 'admin-project-workspace',
          component: () => import('@/features/admin/pages/AdminProjectPage.vue'),
        },
        {
          path: 'admin/templates/:templateUuid',
          name: 'admin-template-editor',
          component: () => import('@/features/admin/pages/AdminTemplateEditorPage.vue'),
        },
        {
          path: 'admin/instances',
          name: 'admin-instances',
          component: () => import('@/features/admin/pages/AdminInstancesPage.vue'),
        },
        {
          path: 'admin/plugins',
          name: 'admin-plugins',
          component: () => import('@/features/admin/pages/AdminPluginsPage.vue'),
        },
        {
          path: 'admin/plugins/:pluginId',
          name: 'admin-plugin-detail',
          component: () => import('@/features/admin/pages/AdminPluginsPage.vue'),
        },
        {
          path: 'plugins/:pluginId/:pagePath(.*)',
          name: 'plugin-page',
          component: () => import('@/features/plugins/pages/PluginPage.vue'),
        },
        {
          path: 'admin/boards/:boardUuid',
          name: 'admin-board',
          component: () => import('@/features/admin/pages/AdminBoardPage.vue'),
        },
        {
          path: 'admin/boards/new',
          name: 'admin-board-new',
          component: () => import('@/features/admin/pages/AdminBoardEditorPage.vue'),
        },
        {
          path: 'admin/boards/:boardUuid/settings',
          name: 'admin-board-settings',
          component: () => import('@/features/admin/pages/AdminBoardEditorPage.vue'),
        },
        {
          path: 'admin/boards/:boardUuid/modules/new',
          name: 'admin-module-new',
          component: () => import('@/features/admin/pages/AdminModuleEditorPage.vue'),
        },
        {
          path: 'admin/boards/:boardUuid/modules/:moduleUuid/edit',
          name: 'admin-module-edit',
          component: () => import('@/features/admin/pages/AdminModuleEditorPage.vue'),
        },
        {
          path: 'admin/boards/:boardUuid/modules/:moduleUuid/tasks/new',
          name: 'admin-task-new',
          component: () => import('@/features/admin/pages/AdminTaskEditorPage.vue'),
        },
        {
          path: 'admin/boards/:boardUuid/modules/:moduleUuid/tasks/:taskUuid/edit',
          name: 'admin-task-edit',
          component: () => import('@/features/admin/pages/AdminTaskEditorPage.vue'),
        },
        {
          path: 'forbidden',
          name: 'forbidden',
          component: () => import('@/features/auth/pages/ForbiddenPage.vue'),
          meta: { public: true },
        },
        {
          path: ':pathMatch(.*)*',
          name: 'not-found',
          component: () => import('@/features/auth/pages/NotFoundPage.vue'),
          meta: { public: true },
        },
      ],
    },
  ],
  scrollBehavior(to, from, savedPosition) {
    if (savedPosition) return savedPosition
    // Opening/closing the task overlay only changes the query of the same module
    // entry: keep the participant's scroll position untouched. A real page change
    // (standalone task, another module) starts at the top.
    if (
      to.name === 'module' &&
      from.name === 'module' &&
      to.params.boardUuid === from.params.boardUuid &&
      to.params.moduleUuid === from.params.moduleUuid
    ) return false
    return { top: 0 }
  },
})

let bootstrapped = false

router.beforeEach(async (to) => {
  const { state } = useSession()

  if (!bootstrapped) {
    bootstrapped = true
    await initSession()
  }

  const isPublic = to.meta.public === true

  if (isPublic) {
    if ((to.name === 'sign-in' || to.name === 'register') && state.status === 'authenticated') {
      return { name: 'boards' }
    }
    return true
  }

  if (state.status !== 'authenticated') {
    return { name: 'sign-in', query: { redirect: to.fullPath } }
  }

  return true
})

export default router
