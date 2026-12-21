<script setup lang="ts">
import { reactive, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import { isApiError } from '@/shared/api/errors'
import { useSession } from '@/features/auth/session'
import { hasProblems, validateRegistration } from '@/features/auth/validation'

const router = useRouter()
const { t } = useI18n()
const { signUp } = useSession()

const form = reactive({ email: '', username: '', password: '', confirmPassword: '' })
const problems = ref<Record<string, string | undefined>>({})
const error = ref<unknown>(null)
const pending = ref(false)

async function submit() {
  error.value = null
  problems.value = validateRegistration(
    form.email.trim(),
    form.username.trim(),
    form.password,
    form.confirmPassword,
  )
  if (hasProblems(problems.value)) return

  pending.value = true
  try {
    const verificationRequired = await signUp(form.email.trim(), form.username.trim(), form.password)
    if (verificationRequired) {
      // Confirmation gates every session: show the code entry screen.
      await router.replace({ path: '/confirm-email', query: { registered: '1', email: form.email.trim() } })
      return
    }
    await router.replace({ path: '/boards', query: { notice: 'registered' } })
  } catch (caught) {
    if (isApiError(caught)) {
      problems.value = {
        email: caught.fieldIssue('email'),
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
      <h1 class="text-2xl font-semibold tracking-tight">{{ t('auth.registerHeading') }}</h1>
      <p class="mt-1 text-sm text-muted-foreground">{{ t('auth.registerSubtitle') }}</p>
    </header>

    <ErrorAlert v-if="error" :error="error" :title="t('auth.errors.couldNotRegister')" />

    <Alert class="rounded-none border-border bg-card">
      <AlertTitle>{{ t('auth.emailVerification') }}</AlertTitle>
      <AlertDescription>
        {{ t('auth.emailVerificationBody') }}
      </AlertDescription>
    </Alert>

    <form class="space-y-4" novalidate @submit.prevent="submit">
      <FormField :label="t('auth.email')" for-id="register-email" :error="problems.email">
        <Input
          id="register-email"
          v-model="form.email"
          name="email"
          type="email"
          autocomplete="email"
          autocapitalize="none"
          spellcheck="false"
          :aria-invalid="Boolean(problems.email)"
          required
        />
      </FormField>

      <FormField :label="t('auth.username')" for-id="register-username" :hint="t('auth.validation.usernameHint')" :error="problems.username">
        <Input
          id="register-username"
          v-model="form.username"
          name="username"
          autocomplete="username"
          autocapitalize="none"
          spellcheck="false"
          :aria-invalid="Boolean(problems.username)"
          required
        />
      </FormField>

      <FormField :label="t('auth.password')" for-id="register-password" :hint="t('auth.validation.passwordHint')" :error="problems.password">
        <Input
          id="register-password"
          v-model="form.password"
          name="password"
          type="password"
          autocomplete="new-password"
          :aria-invalid="Boolean(problems.password)"
          required
        />
      </FormField>

      <FormField :label="t('auth.confirmPassword')" for-id="register-confirm" :error="problems.confirmPassword">
        <Input
          id="register-confirm"
          v-model="form.confirmPassword"
          name="confirmPassword"
          type="password"
          autocomplete="new-password"
          :aria-invalid="Boolean(problems.confirmPassword)"
          required
        />
      </FormField>

      <Button type="submit" class="w-full" :disabled="pending">
        {{ pending ? t('auth.creatingAccount') : t('auth.registerHeading') }}
      </Button>
    </form>

    <p class="text-sm">
      {{ t('auth.alreadyRegistered') }}
      <RouterLink to="/sign-in" class="underline decoration-border underline-offset-4">{{ t('auth.signIn') }}</RouterLink>
    </p>
  </div>
</template>
