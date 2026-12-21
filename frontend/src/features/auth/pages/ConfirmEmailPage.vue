<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import { confirmEmailVerification } from '@/features/auth/api/auth'
import { useSession } from '@/features/auth/session'

const route = useRoute()
const { t } = useI18n()
const { state: sessionState, refreshUser } = useSession()
const token = ref(typeof route.query.token === 'string' ? route.query.token : '')
const registered = route.query.registered === '1'
const email = typeof route.query.email === 'string' ? route.query.email : ''
const pending = ref(false)
const error = ref<unknown>(null)
const done = ref(false)

const authenticated = computed(() => sessionState.status === 'authenticated')

async function submit() {
  if (!token.value.trim()) return
  pending.value = true
  error.value = null
  try {
    await confirmEmailVerification({ token: token.value.trim() })
    done.value = true
    token.value = ''
    await refreshUser().catch(() => undefined)
  } catch (caught) {
    error.value = caught
  } finally {
    pending.value = false
  }
}

onMounted(() => {
  if (token.value) void submit()
})
</script>

<template>
  <div class="space-y-6">
    <header>
      <h1 class="text-2xl font-semibold tracking-tight">{{ t('auth.confirmEmail') }}</h1>
      <p class="mt-1 text-sm text-muted-foreground">
        {{ registered ? t('auth.confirmEmailSent', { email: email || t('auth.yourEmailAddress') }) : t('auth.confirmEmailOpenLink') }}
      </p>
    </header>

    <Alert v-if="done" class="rounded-none border-status-success-border bg-status-success-surface">
      <AlertTitle>{{ t('auth.emailVerified') }}</AlertTitle>
      <AlertDescription class="text-status-success-ink">{{ t('auth.addressConfirmed') }}</AlertDescription>
    </Alert>

    <ErrorAlert v-if="error" :error="error" :title="t('auth.errors.couldNotVerifyEmail')" />
    <Alert v-if="!done && !token.trim() && !registered" class="border-border bg-card">
      <AlertTitle>{{ t('auth.verificationCodeMissing') }}</AlertTitle>
      <AlertDescription>
        {{ t('auth.verificationCodeMissingBody') }}
        <RouterLink to="/profile" class="underline">{{ t('auth.requestAnotherCode') }}</RouterLink>
        {{ t('auth.fromProfileAfterSignIn') }}
      </AlertDescription>
    </Alert>

    <form v-if="!done" class="space-y-4" novalidate @submit.prevent="submit">
      <FormField :label="t('auth.verificationToken')" for-id="verification-token">
        <Input id="verification-token" v-model="token" autocomplete="off" spellcheck="false" required />
      </FormField>
      <Button type="submit" class="w-full" :disabled="pending || !token.trim()">
        {{ pending ? t('auth.confirming') : t('auth.confirmEmail') }}
      </Button>
    </form>

    <p class="text-sm">
      <RouterLink
        :to="authenticated ? '/boards' : '/sign-in'"
        class="underline decoration-border underline-offset-4"
      >{{ authenticated ? t('auth.continueToBoards') : t('auth.continueToSignIn') }}</RouterLink>
    </p>
  </div>
</template>
