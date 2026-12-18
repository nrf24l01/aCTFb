<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useRoute } from 'vue-router'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import { confirmEmailVerification } from '@/features/auth/api/auth'
import { useSession } from '@/features/auth/session'

const route = useRoute()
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
      <h1 class="text-2xl font-semibold tracking-tight">Confirm email</h1>
      <p class="mt-1 text-sm text-muted-foreground">
        {{ registered ? `We sent a confirmation code to ${email || 'your email address'}. Enter it below to activate your account.` : 'Open the link from your verification email, or paste the token.' }}
      </p>
    </header>

    <Alert v-if="done" class="rounded-none border-status-success-border bg-status-success-surface">
      <AlertTitle>Email verified</AlertTitle>
      <AlertDescription class="text-status-success-ink">Your address is confirmed.</AlertDescription>
    </Alert>

    <ErrorAlert v-if="error" :error="error" title="Could not verify email" />
    <Alert v-if="!done && !token.trim() && !registered" class="border-border bg-card">
      <AlertTitle>Verification code is incomplete</AlertTitle>
      <AlertDescription>
        This link has no verification code. Enter the code from your email above, or
        <RouterLink to="/profile" class="underline">Request another code</RouterLink>
        from your profile after signing in.
      </AlertDescription>
    </Alert>

    <form v-if="!done" class="space-y-4" novalidate @submit.prevent="submit">
      <FormField label="Verification token" for-id="verification-token">
        <Input id="verification-token" v-model="token" autocomplete="off" spellcheck="false" required />
      </FormField>
      <Button type="submit" class="w-full" :disabled="pending || !token.trim()">
        {{ pending ? 'Confirming…' : 'Confirm email' }}
      </Button>
    </form>

    <p class="text-sm">
      <RouterLink
        :to="authenticated ? '/boards' : '/sign-in'"
        class="underline decoration-border underline-offset-4"
      >{{ authenticated ? 'Continue to boards' : 'Continue to sign in' }}</RouterLink>
    </p>
  </div>
</template>
