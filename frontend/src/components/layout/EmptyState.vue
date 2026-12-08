<script setup lang="ts">
/**
 * Compact empty state: one heading, one optional sentence and an optional
 * action. It is deliberately not a large dashed zero-state panel, and the
 * heading is a real heading so screen-reader navigation still finds it.
 */
withDefaults(
  defineProps<{
    title: string
    description?: string
    /** Heading level keeps the document outline valid on each surface. */
    headingLevel?: 2 | 3 | 4
  }>(),
  { headingLevel: 2 },
)
</script>

<template>
  <div data-slot="empty-state" class="py-4">
    <component
      :is="`h${headingLevel}`"
      class="text-sm font-semibold text-foreground"
    >
      {{ title }}
    </component>
    <p v-if="description" class="mt-1 max-w-2xl text-sm leading-5 text-muted-foreground">
      {{ description }}
    </p>
    <div v-if="$slots.default" class="mt-3 flex flex-wrap items-center gap-2">
      <slot />
    </div>
  </div>
</template>
