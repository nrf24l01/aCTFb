<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { SUPPORTED_LOCALES, setLocale } from '@/shared/i18n'
import type { AppLocale } from '@/shared/i18n'

/**
 * Language switch (§8.2): native names for the supported languages, no flags.
 * Switching is immediate — no navigation, no reload, no lost drafts.
 */
const { t, locale } = useI18n()

function choose(next: AppLocale) {
  if (locale.value === next) return
  setLocale(next)
}
</script>

<template>
  <div class="locale-switcher" role="group" :aria-label="t('common.language')">
    <button
      v-for="code in SUPPORTED_LOCALES"
      :key="code"
      type="button"
      class="locale-switcher__option"
      :class="{ 'locale-switcher__option--active': locale === code }"
      :aria-pressed="locale === code"
      @click="choose(code)"
    >
      {{ t(`common.languages.${code}`) }}
    </button>
  </div>
</template>

<style scoped>
.locale-switcher {
  display: inline-flex;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  overflow: hidden;
}

.locale-switcher__option {
  min-height: 32px;
  padding: 0 0.625rem;
  font-size: 0.8125rem;
  color: var(--muted-foreground);
  background: transparent;
  border: 0;
  cursor: pointer;
}

.locale-switcher__option + .locale-switcher__option {
  border-left: 1px solid var(--border);
}

.locale-switcher__option--active {
  color: var(--foreground);
  background: var(--muted);
}

.locale-switcher__option:focus-visible {
  outline: 2px solid var(--ring);
  outline-offset: -2px;
}
</style>
