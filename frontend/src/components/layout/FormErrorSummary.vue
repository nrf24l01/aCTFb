<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { FieldError } from '@/shared/types/api'

/**
 * Short linked summary of the invalid fields in a form.
 *
 * One live region announces the event once; each entry links to the control it
 * describes, so the user can jump to the field instead of re-reading the same
 * text in a toast. `fieldId` lets the form map a server field path
 * (`body.email`) to the actual control id; unmapped entries stay plain text
 * instead of pointing at a nonexistent anchor.
 */
const props = withDefaults(
  defineProps<{
    violations: FieldError[]
    title?: string
    /** Resolve a field path to the id of its control, when one exists. */
    fieldId?: (field: string) => string | undefined
    /** Focus the summary itself after a failed submit. */
    autofocus?: boolean
  }>(),
  { autofocus: false },
)

const { t } = useI18n()

/** A translated default lives here, not in the module-scope defaults object. */
const heading = computed(() => props.title ?? t('common.checkHighlightedFields'))

const root = ref<HTMLElement | null>(null)

const entries = computed(() =>
  props.violations.map((violation) => ({
    field: violation.field,
    issue: violation.issue,
    id: props.fieldId?.(violation.field),
  })),
)

function focusField(id: string) {
  const target = root.value?.ownerDocument.getElementById(id)
  target?.focus()
}

onMounted(() => {
  if (props.autofocus && entries.value.length) root.value?.focus()
})

defineExpose({
  focus(): void {
    root.value?.focus()
  },
})
</script>

<template>
  <div
    v-if="entries.length"
    ref="root"
    data-slot="form-error-summary"
    role="alert"
    tabindex="-1"
    class="rounded-none border px-3 py-2 text-sm"
    style="
      border-color: var(--status-error-border);
      background-color: var(--status-error-surface);
      color: var(--status-error-ink);
    "
  >
    <p class="font-medium">{{ heading }}</p>
    <ul class="mt-1 list-inside list-disc space-y-0.5">
      <li v-for="entry in entries" :key="entry.field">
        <a
          v-if="entry.id"
          :href="`#${entry.id}`"
          class="underline underline-offset-2"
          @click.prevent="focusField(entry.id)"
        >
          {{ entry.issue }}
        </a>
        <span v-else>{{ entry.issue }}</span>
      </li>
    </ul>
  </div>
</template>
