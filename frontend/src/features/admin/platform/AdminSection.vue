<script setup lang="ts">
/**
 * Small, focused operator form section: a quiet label, an optional one-line
 * explanation and the real controls. Separators instead of nested cards keep
 * long administration forms scannable at narrow widths.
 */
defineProps<{
  title: string
  description?: string
  headingId?: string
}>()
</script>

<template>
  <section class="space-y-3 border-t border-border pt-4 first:border-t-0 first:pt-0">
    <div class="flex flex-wrap items-start justify-between gap-2">
      <div class="min-w-0">
        <h2
          :id="headingId"
          class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground"
        >
          {{ title }}
        </h2>
        <p v-if="description" class="mt-1 max-w-3xl text-xs text-muted-foreground">
          {{ description }}
        </p>
      </div>
      <div v-if="$slots.actions" class="flex flex-wrap items-center gap-2">
        <slot name="actions" />
      </div>
    </div>
    <slot />
  </section>
</template>
