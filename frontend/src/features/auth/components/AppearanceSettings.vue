<script setup lang="ts">
import { computed, ref } from 'vue'
import { currentThemeId, selectTheme, themeLabel, themeOptions } from './appearance'
import type { ThemeId } from '@/shared/theme'

const options = themeOptions()
const selected = ref<ThemeId>(currentThemeId())
const selectedLabel = computed(() => themeLabel(selected.value))

function onSelect(event: Event) {
  const target = event.target as HTMLInputElement | null
  if (!target) return
  selected.value = selectTheme(target.value)
}
</script>

<template>
  <div class="space-y-3">
    <p class="text-sm text-muted-foreground">
      Saved in this browser only. It does not change your account or other devices.
    </p>

    <fieldset class="space-y-2">
      <legend class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
        Theme
      </legend>
      <div class="grid gap-2 sm:grid-cols-2">
        <label
          v-for="option in options"
          :key="option.id"
          class="flex cursor-pointer items-start gap-3 border border-border px-3 py-2.5 text-sm has-[:checked]:border-primary has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/50"
        >
          <input
            type="radio"
            name="appearance-theme"
            class="mt-1 size-4 shrink-0 accent-primary"
            :value="option.id"
            :checked="selected === option.id"
            @change="onSelect"
          />
          <span class="min-w-0">
            <span class="block font-medium">{{ option.label }}</span>
            <span class="block text-xs text-muted-foreground">
              {{ option.colorScheme === 'dark' ? 'Dark' : 'Light' }} palette
            </span>
          </span>
        </label>
      </div>
    </fieldset>

    <p class="text-xs text-muted-foreground" role="status" aria-live="polite">
      Current theme: {{ selectedLabel }}
    </p>
  </div>
</template>
