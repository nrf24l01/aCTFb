<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import PageContainer from '@/components/layout/PageContainer.vue'
import PageHeader from '@/components/layout/PageHeader.vue'
import AppearanceSettings from '@/features/auth/components/AppearanceSettings.vue'
import LocaleSwitcher from '@/components/layout/LocaleSwitcher.vue'
import { isApiError } from '@/shared/api/errors'
import { changePassword, requestEmailVerification, updateMe } from '@/features/auth/api/auth'
import { useSession } from '@/features/auth/session'
import { validatePassword, validateUsername } from '@/features/auth/validation'
import { verificationRequestMessage } from './authMessaging'

const router = useRouter()
const { state, refreshUser, forgetSession } = useSession()

const username = ref(state.user?.username ?? '')
const usernameError = ref<string | undefined>()
const usernamePending = ref(false)
const usernameSaved = ref(false)
const usernameServerError = ref<unknown>(null)

const password = reactive({ current: '', next: '', confirm: '' })
const passwordProblems = ref<Record<string, string | undefined>>({})
const passwordPending = ref(false)
const passwordError = ref<unknown>(null)

const verifyPending = ref(false)
const verifyMessage = ref<string | null>(null)
const verifyError = ref<unknown>(null)

const user = computed(() => state.user)

async function saveUsername() {
  usernameServerError.value = null
  usernameSaved.value = false
  usernameError.value = validateUsername(username.value.trim())
  if (usernameError.value || !user.value) return

  usernamePending.value = true
  try {
    await updateMe({ username: username.value.trim() })
    await refreshUser()
    usernameSaved.value = true
  } catch (caught) {
    if (isApiError(caught)) usernameError.value = caught.fieldIssue('username')
    usernameServerError.value = caught
  } finally {
    usernamePending.value = false
  }
}

async function savePassword() {
  passwordError.value = null
  passwordProblems.value = {
    current: password.current ? undefined : 'Enter your current password.',
    next: validatePassword(password.next),
    confirm: password.next === password.confirm ? undefined : 'The passwords do not match.',
  }
  if (Object.values(passwordProblems.value).some(Boolean)) return

  passwordPending.value = true
  try {
    await changePassword({ currentPassword: password.current, newPassword: password.next })
    // The server revokes every session on password change; the client drops its
    // in-memory session before returning to sign-in.
    forgetSession()
    await router.replace({ name: 'sign-in', query: { notice: 'password-changed' } })
  } catch (caught) {
    passwordError.value = caught
  } finally {
    passwordPending.value = false
  }
}

async function resendVerification() {
  verifyError.value = null
  verifyMessage.value = null
  verifyPending.value = true
  try {
    const response = await requestEmailVerification()
    verifyMessage.value = verificationRequestMessage(response)
  } catch (caught) {
    verifyError.value = caught
  } finally {
    verifyPending.value = false
  }
}
</script>

<template>
  <PageContainer bounded>
    <PageHeader title="Profile" description="Account details, security, email verification and appearance." />

    <EmptyState v-if="!user" title="Not signed in" description="Sign in to view your profile.">
      <Button as-child variant="outline">
        <RouterLink to="/sign-in">Sign in</RouterLink>
      </Button>
    </EmptyState>

    <div v-else class="space-y-6">
      <section aria-labelledby="profile-account-heading" class="border border-border">
        <div class="border-b border-border px-4 py-3">
          <h2 id="profile-account-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            Account
          </h2>
        </div>
        <dl class="grid gap-3 px-4 py-4 text-sm sm:grid-cols-2">
          <div class="min-w-0">
            <dt class="text-xs text-muted-foreground">Email</dt>
            <dd class="break-words">{{ user.email }}</dd>
          </div>
          <div class="min-w-0">
            <dt class="text-xs text-muted-foreground">Global roles</dt>
            <dd>{{ user.roles.length ? user.roles.join(', ') : 'None' }}</dd>
          </div>
          <div class="min-w-0">
            <dt class="text-xs text-muted-foreground">Created</dt>
            <dd><time :datetime="user.createdAt">{{ user.createdAt }}</time></dd>
          </div>
        </dl>
        <form class="space-y-4 border-t border-border px-4 py-4" novalidate @submit.prevent="saveUsername">
          <ErrorAlert v-if="usernameServerError" :error="usernameServerError" title="Could not update username" />
          <Alert v-if="usernameSaved" class="rounded-none border-status-success-border bg-status-success-surface">
            <AlertDescription class="text-status-success-ink">Username updated.</AlertDescription>
          </Alert>
          <FormField label="Username" for-id="profile-username" :error="usernameError">
            <Input id="profile-username" v-model="username" autocomplete="username" autocapitalize="none" spellcheck="false" />
          </FormField>
          <Button type="submit" :disabled="usernamePending">{{ usernamePending ? 'Saving…' : 'Save username' }}</Button>
        </form>
      </section>

      <section aria-labelledby="profile-security-heading" class="border border-border">
        <div class="border-b border-border px-4 py-3">
          <h2 id="profile-security-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            Security
          </h2>
        </div>
        <form class="space-y-4 px-4 py-4" novalidate @submit.prevent="savePassword">
          <p class="text-sm text-muted-foreground">
            Changing your password signs out every session. You will sign in again.
          </p>
          <ErrorAlert v-if="passwordError" :error="passwordError" title="Could not change password" />
          <FormField label="Current password" for-id="profile-current-password" :error="passwordProblems.current">
            <Input
              id="profile-current-password"
              v-model="password.current"
              type="password"
              autocomplete="current-password"
            />
          </FormField>
          <FormField label="New password" for-id="profile-new-password" hint="8–128 characters." :error="passwordProblems.next">
            <Input
              id="profile-new-password"
              v-model="password.next"
              type="password"
              autocomplete="new-password"
            />
          </FormField>
          <FormField label="Confirm new password" for-id="profile-confirm-password" :error="passwordProblems.confirm">
            <Input
              id="profile-confirm-password"
              v-model="password.confirm"
              type="password"
              autocomplete="new-password"
            />
          </FormField>
          <Button type="submit" variant="outline" :disabled="passwordPending">
            {{ passwordPending ? 'Changing…' : 'Change password' }}
          </Button>
        </form>
      </section>

      <section aria-labelledby="profile-email-heading" class="border border-border">
        <div class="border-b border-border px-4 py-3">
          <h2 id="profile-email-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            Email
          </h2>
        </div>
        <div class="space-y-3 px-4 py-4">
          <p class="text-sm">
            <span class="text-muted-foreground">Status: </span>
            <span :class="user.emailVerified ? 'text-status-success-ink' : 'text-status-attention-ink'">
              {{ user.emailVerified ? 'Verified' : 'Not verified' }}
            </span>
          </p>

          <template v-if="!user.emailVerified">
            <p class="max-w-2xl text-sm text-muted-foreground">
              Request a new confirmation link. Delivery depends on this deployment's email configuration.
            </p>
            <ErrorAlert v-if="verifyError" :error="verifyError" title="Could not request verification" />
            <Alert v-if="verifyMessage" class="rounded-none border-status-success-border bg-status-success-surface">
              <AlertDescription class="text-status-success-ink">{{ verifyMessage }}</AlertDescription>
            </Alert>
            <Button variant="outline" :disabled="verifyPending" @click="resendVerification">
              {{ verifyPending ? 'Requesting…' : 'Resend verification email' }}
            </Button>
          </template>
          <p v-else class="max-w-2xl text-sm text-muted-foreground">
            This address is confirmed for your account.
          </p>
        </div>
      </section>

      <section aria-labelledby="profile-language-heading" class="border border-border">
        <div class="border-b border-border px-4 py-3">
          <h2 id="profile-language-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            Language
          </h2>
        </div>
        <div class="flex items-center justify-between gap-3 px-4 py-4">
          <p class="text-sm text-muted-foreground">Interface language. Switching is immediate and keeps your unsaved work.</p>
          <LocaleSwitcher />
        </div>
      </section>

      <section aria-labelledby="profile-appearance-heading" class="border border-border">
        <div class="border-b border-border px-4 py-3">
          <h2 id="profile-appearance-heading" class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
            Appearance
          </h2>
        </div>
        <div class="px-4 py-4">
          <AppearanceSettings />
        </div>
      </section>
    </div>
  </PageContainer>
</template>
