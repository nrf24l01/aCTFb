<script setup lang="ts">
import { computed, nextTick, onMounted, onUpdated, ref, useId, watch } from 'vue'
import type { FieldError } from '@/shared/types/api'

/**
 * A labelled form control with an associated hint and field error.
 *
 * The visible message ids are wired to the slotted control through
 * `aria-describedby`, so assistive technology reads the message with the
 * field. The association is additive: any `aria-describedby`, `aria-invalid`
 * or other attribute the consumer already set is preserved. The error is not
 * its own live region, so a form summary (or the focused field) is the single
 * announcement for the same validation event.
 */
const props = defineProps<{
  label: string
  forId?: string
  hint?: string
  error?: string | FieldError | null
}>()

const uid = useId()
const hintId = computed(() => `${props.forId || uid}-hint`)
const errorId = computed(() => `${props.forId || uid}-error`)

const issue = computed(() => {
  if (!props.error) return undefined
  return typeof props.error === 'string' ? props.error : props.error.issue
})

const root = ref<HTMLElement | null>(null)
/** Consumer's `aria-invalid` value while FormField overrode it. */
let previousInvalid: string | null = null
let invalidOverridden = false

function controlOf(scope: HTMLElement): HTMLElement | null {
  // Prefer the exact control the label points at, so a composite widget
  // (Select trigger, custom editor) is associated instead of a hidden native
  // input that happens to come first in the DOM.
  if (props.forId) {
    const byId = scope.querySelector<HTMLElement>(`[id="${cssEscape(props.forId)}"]`)
    if (byId) return byId
  }
  return scope.querySelector<HTMLElement>(
    'input, textarea, select, [contenteditable="true"], [role="combobox"], [role="textbox"]',
  )
}

function cssEscape(value: string): string {
  if (typeof CSS !== 'undefined' && typeof CSS.escape === 'function') return CSS.escape(value)
  return value.replace(/["\\]/g, '\\$&')
}

function associate() {
  const scope = root.value
  if (!scope) return
  const control = controlOf(scope)
  if (!control) return

  const wanted = [issue.value ? errorId.value : null, props.hint && !issue.value ? hintId.value : null]
    .filter((id): id is string => Boolean(id))
  const existing = (control.getAttribute('aria-describedby') || '')
    .split(/\s+/)
    .filter((token) => token && token !== hintId.value && token !== errorId.value)
  const next = [...existing, ...wanted]
  if (next.length) control.setAttribute('aria-describedby', next.join(' '))
  else control.removeAttribute('aria-describedby')

  if (issue.value) {
    if (control.getAttribute('aria-invalid') !== 'true') {
      previousInvalid = control.getAttribute('aria-invalid')
      invalidOverridden = true
      control.setAttribute('aria-invalid', 'true')
    }
  } else if (invalidOverridden) {
    // Restore exactly what the consumer had, including "no attribute".
    if (previousInvalid === null) control.removeAttribute('aria-invalid')
    else control.setAttribute('aria-invalid', previousInvalid)
    previousInvalid = null
    invalidOverridden = false
  }
}

onMounted(() => {
  void nextTick(associate)
})

// A consumer may swap the control (v-if branches) without changing the error;
// re-apply the association after each update. The attribute writes are
// idempotent and never trigger another render.
onUpdated(associate)

watch(
  () => [issue.value, props.hint, props.forId],
  () => {
    void nextTick(associate)
  },
)
</script>

<template>
  <div ref="root" data-slot="form-field" class="space-y-1.5">
    <label
      :for="forId"
      class="block text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground"
    >
      {{ label }}
    </label>
    <slot />
    <p v-if="hint && !issue" :id="hintId" class="text-xs text-muted-foreground">{{ hint }}</p>
    <p v-if="issue" :id="errorId" data-slot="field-error" class="text-xs text-status-error-ink">
      {{ issue }}
    </p>
  </div>
</template>
