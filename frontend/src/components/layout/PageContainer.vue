<script setup lang="ts">
import type { HTMLAttributes } from 'vue'
import { cn } from 'cn'

const props = defineProps<{
  class?: HTMLAttributes['class']
  /** Keep a simple purpose-specific form on the previous bounded width. */
  bounded?: boolean
  /** Dense collections may use the available workspace instead of a prose cap. */
  fluid?: boolean
}>()
</script>

<template>
  <div
    data-slot="page-container"
    :class="cn(
      'page-workspace mx-auto w-full px-4 max-md:pt-3 max-md:pb-6 md:py-6 sm:px-6',
      props.fluid ? 'max-w-none' : props.bounded ? 'max-w-6xl' : 'max-w-[1600px]',
      props.class,
    )"
  >
    <slot />
  </div>
</template>
