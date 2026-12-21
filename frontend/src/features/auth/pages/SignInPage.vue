<script setup lang="ts">
import { computed, reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import { isApiError } from '@/shared/api/errors'
import { useSession } from '@/features/auth/session'
import { hasProblems, validateSignIn } from '@/features/auth/validation'
import { safeRedirectPath, signInNotice } from './authMessaging'

const route = useRoute()
const router = useRouter()
const { t } = useI18n()
const { state, signIn } = useSession()

const form = reactive({ username: '', password: '' })
const problems = ref<Record<string, string | undefined>>({})
const error = ref<unknown>(null)
const pending = ref(false)
const emailNotVerified = computed(() => isApiError(error.value) && error.value.code === 'EMAIL_NOT_VERIFIED')
// The auth catalog owns the sign-in wording; the generic surface would say the
// session expired, which is false for a rejected password.
const invalidCredentials = computed(
  () => isApiError(error.value) && error.value.code === 'INVALID_CREDENTIALS',
)

const notice = computed(() => signInNotice(route.query.notice))

async function submit() {
  error.value = null
  problems.value = validateSignIn(form.username.trim(), form.password)
  if (hasProblems(problems.value)) return

  pending.value = true
  try {
    await signIn(form.username.trim(), form.password)
    // Only same-origin absolute paths are honoured; anything else returns to boards.
    await router.replace(safeRedirectPath(route.query.redirect))
  } catch (caught) {
    if (isApiError(caught)) {
      problems.value = {
        username: caught.fieldIssue('username'),
        password: caught.fieldIssue('password'),
      }
    }
    error.value = caught
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <div class="space-y-6">
    <header>
      <h1 class="text-2xl font-semibold tracking-tight">{{ t('auth.signIn') }}</h1>
      <p class="mt-1 text-sm text-muted-foreground">{{ t('auth.useYourAccount') }}</p>
    </header>

    <Alert v-if="state.sessionLost" class="rounded-none border-status-attention-border bg-status-attention-surface">
      <AlertTitle>{{ t('auth.sessionEnded') }}</AlertTitle>
      <AlertDescription class="text-status-attention-ink">
        {{ t('auth.signInAgainContinue') }}
        <span v-if="state.error" class="block">{{ state.error }}</span>
      </AlertDescription>
    </Alert>

    <Alert v-if="notice" class="rounded-none border-status-success-border bg-status-success-surface">
      <AlertTitle>{{ t('common.done') }}</AlertTitle>
      <AlertDescription class="text-status-success-ink">{{ notice }}</AlertDescription>
    </Alert>

    <Alert v-if="emailNotVerified" class="rounded-none border-status-attention-border bg-status-attention-surface">
      <AlertTitle>{{ t('auth.confirmEmailToSignIn') }}</AlertTitle>
      <AlertDescription class="text-status-attention-ink">
        {{ t('auth.confirmEmailCodeBody') }}
        <RouterLink :to="{ path: '/confirm-email', query: { email: form.username } }" class="underline">{{ t('auth.goToConfirmation') }}</RouterLink>
        {{ t('auth.confirmEmailCodeFooter') }}
      </AlertDescription>
    </Alert>

    <ErrorAlert
      v-if="error && !emailNotVerified"
      :error="error"
      :title="t('auth.errors.couldNotSignIn')"
      :message="invalidCredentials ? t('auth.errors.invalidCredentials') : undefined"
    >
      <p v-if="isApiError(error) && error.code === 'RATE_LIMITED'" class="mt-1 text-xs text-muted-foreground">
        {{ t('auth.errors.rateLimited') }}
      </p>
    </ErrorAlert>

    <form class="space-y-4" novalidate @submit.prevent="submit">
      <FormField :label="t('auth.username')" for-id="sign-in-username" :error="problems.username">
        <Input
          id="sign-in-username"
          v-model="form.username"
          name="username"
          autocomplete="username"
          autocapitalize="none"
          spellcheck="false"
          :aria-invalid="Boolean(problems.username)"
          required
        />
      </FormField>

      <FormField :label="t('auth.password')" for-id="sign-in-password" :error="problems.password">
        <Input
          id="sign-in-password"
          v-model="form.password"
          name="password"
          type="password"
          autocomplete="current-password"
          :aria-invalid="Boolean(problems.password)"
          required
        />
      </FormField>

      <Button type="submit" class="w-full" :disabled="pending">
        {{ pending ? t('auth.signingIn') : t('auth.signIn') }}
      </Button>
    </form>

    <div class="flex flex-wrap justify-between gap-3 text-sm">
      <RouterLink to="/register" class="underline decoration-border underline-offset-4">{{ t('auth.createAccount') }}</RouterLink>
      <RouterLink to="/reset-password" class="text-muted-foreground underline decoration-border underline-offset-4">
        {{ t('auth.forgotPassword') }}
      </RouterLink>
    </div>

    <p v-if="state.status === 'unavailable'" class="text-xs text-muted-foreground">
      {{ state.error || t('common.cannotReachServer') }}
      <button type="button" class="underline decoration-border underline-offset-4" @click="$router.go(0)">{{ t('common.retry') }}</button>
    </p>
  </div>
</template>
