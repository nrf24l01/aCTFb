<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import { requestPasswordReset } from '@/features/auth/api/auth'
import { validateEmail } from '@/features/auth/validation'
import { passwordResetRequestMessage } from './authMessaging'

const { t } = useI18n()
const email = ref('')
const problem = ref<string | undefined>()
const pending = ref(false)
const error = ref<unknown>(null)
const sent = ref(false)
const sentMessage = ref<string | null>(null)

async function submit() {
  problem.value = validateEmail(email.value.trim())
  if (problem.value) return

  pending.value = true
  error.value = null
  try {
    const response = await requestPasswordReset({ email: email.value.trim() })
    sentMessage.value = passwordResetRequestMessage(response)
    sent.value = true
  } catch (caught) {
    error.value = caught
  } finally {
    pending.value = false
  }
}
</script>

<template>
  <div class="space-y-6">
    <header>
      <h1 class="text-2xl font-semibold tracking-tight">{{ t('auth.resetPassword') }}</h1>
      <p class="mt-1 text-sm text-muted-foreground">{{ t('auth.resetRequestSubtitle') }}</p>
    </header>

    <Alert v-if="sent" class="rounded-none border-status-success-border bg-status-success-surface">
      <AlertTitle>{{ t('auth.resetRequestAccepted') }}</AlertTitle>
      <AlertDescription class="text-status-success-ink">{{ sentMessage }}</AlertDescription>
    </Alert>

    <ErrorAlert v-if="error" :error="error" :title="t('auth.errors.couldNotRequestReset')" />

    <form v-if="!sent" class="space-y-4" novalidate @submit.prevent="submit">
      <FormField :label="t('auth.email')" for-id="reset-email" :error="problem">
        <Input
          id="reset-email"
          v-model="email"
          type="email"
          autocomplete="email"
          autocapitalize="none"
          spellcheck="false"
          :aria-invalid="Boolean(problem)"
          required
        />
      </FormField>
      <Button type="submit" class="w-full" :disabled="pending">
        {{ pending ? t('common.sending') : t('auth.sendResetLink') }}
      </Button>
    </form>

    <p class="text-sm">
      <RouterLink to="/sign-in" class="underline decoration-border underline-offset-4">{{ t('auth.backToSignIn') }}</RouterLink>
    </p>
  </div>
</template>
