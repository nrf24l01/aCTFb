<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, type CSSProperties } from 'vue'
import { useI18n } from 'vue-i18n'
import { CircleCheckIcon, DropletIcon } from '@lucide/vue'
import { formatPoints } from '@/shared/lib/format'

/**
 * The §7 accepted-state strip: one persistent result, replacing the composer
 * in place. Text is immediate; the mint check draws into its ring, the real
 * awarded delta settles at the right, and a short sweep crosses the strip.
 * First Blood renders one gold variant with more sparks instead of a second
 * effect. All decorative motion finishes within 950ms and is skipped entirely
 * under prefers-reduced-motion. The demo's sound/score/timer are not copied:
 * points come only from the server response.
 */
const props = defineProps<{
  /** The server-confirmed awarded delta; null/undefined means unknown. */
  points: number | null | undefined
  firstBlood: boolean
  /** Set false for a static strip (e.g. already solved before this mount). */
  animate?: boolean
}>()

const { t } = useI18n()

/** Reduced motion is detected live; before mount the strip is static. */
const reducedMotion = ref(true)
onMounted(() => {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return
  const query = window.matchMedia('(prefers-reduced-motion: reduce)')
  reducedMotion.value = query.matches
  const listener = (event: MediaQueryListEvent) => {
    reducedMotion.value = event.matches
  }
  query.addEventListener?.('change', listener)
  onBeforeUnmount(() => query.removeEventListener?.('change', listener))
})

const sparkCount = computed(() => (props.firstBlood ? 32 : 18))
const animated = computed(() => props.animate !== false && !reducedMotion.value)

/** Deterministic spark geometry: spread across the strip, never random. */
function sparkStyle(index: number): CSSProperties {
  const total = sparkCount.value
  const angle = (index / total) * Math.PI - Math.PI / 2
  const distance = 26 + (index % 5) * 9
  const x = Math.cos(angle) * distance
  const y = Math.sin(angle) * distance * 0.45
  return {
    '--spark-x': `${x.toFixed(1)}px`,
    '--spark-y': `${y.toFixed(1)}px`,
    '--spark-delay': `${(index % 6) * 28}ms`,
    '--spark-rotate': `${(index * 47) % 360}deg`,
  } as CSSProperties
}

const deltaLabel = computed(() => {
  if (props.points === null || props.points === undefined) return null
  return `+${formatPoints(props.points)}`
})
</script>

<template>
  <div
    data-slot="solve-result"
    class="solve-result"
    :class="{
      'solve-result--animated': animated,
      'solve-result--first-blood': firstBlood,
    }"
    role="status"
    aria-live="polite"
    aria-atomic="true"
  >
    <span class="solve-result__ring" aria-hidden="true">
      <svg viewBox="0 0 28 28" class="solve-result__ring-svg">
        <circle cx="14" cy="14" r="12" class="solve-result__ring-track" />
        <circle cx="14" cy="14" r="12" class="solve-result__ring-check" />
      </svg>
      <CircleCheckIcon class="solve-result__check" />
    </span>
    <span class="solve-result__text">
      {{ t('submissions.accepted') }}
      <span
        v-if="firstBlood"
        data-slot="solve-first-blood"
        class="solve-result__first-blood"
      >
        <DropletIcon aria-hidden="true" class="solve-result__droplet" />
        {{ t('submissions.firstBlood') }}
      </span>
    </span>
    <span
      v-if="deltaLabel"
      data-slot="solve-delta"
      class="solve-result__delta"
      :aria-label="t('submissions.pointsAwarded')"
    >{{ deltaLabel }}</span>
    <span class="solve-result__sweep" aria-hidden="true" />
    <span class="solve-result__sparks" aria-hidden="true">
      <span
        v-for="index in sparkCount"
        :key="index"
        class="solve-result__spark"
        :style="sparkStyle(index - 1)"
      />
    </span>
  </div>
</template>

<style scoped>
.solve-result {
  position: relative;
  display: flex;
  align-items: center;
  gap: 0.75rem;
  min-height: 44px;
  padding: 0.625rem 0.75rem;
  overflow: hidden;
  border: 1px solid var(--border);
  border-radius: var(--radius);
  background: var(--card);
  color: var(--foreground);
  font-size: 0.9375rem;
}

.solve-result--first-blood {
  border-color: var(--gold, #d4af37);
}

.solve-result__ring {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 28px;
  height: 28px;
  flex: none;
}

.solve-result__ring-svg {
  position: absolute;
  inset: 0;
}

.solve-result__ring-track {
  fill: none;
  stroke: var(--border);
  stroke-width: 2;
}

.solve-result__ring-check {
  fill: none;
  stroke: var(--status-success-ink, #22c55e);
  stroke-width: 2;
  stroke-dasharray: 75.4;
  stroke-dashoffset: 75.4;
  transform: rotate(-90deg);
  transform-origin: center;
}

.solve-result__check {
  position: relative;
  width: 18px;
  height: 18px;
  color: var(--status-success-ink, #22c55e);
  opacity: 0;
}

.solve-result--first-blood .solve-result__check,
.solve-result--first-blood .solve-result__ring-check {
  color: var(--gold, #d4af37);
  stroke: var(--gold, #d4af37);
}

.solve-result__text {
  min-width: 0;
  display: inline-flex;
  align-items: center;
  gap: 0.5rem;
  flex-wrap: wrap;
}

.solve-result__first-blood {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  color: var(--gold, #d4af37);
  font-weight: 600;
}

.solve-result__droplet {
  width: 0.875rem;
  height: 0.875rem;
}

.solve-result__delta {
  margin-left: auto;
  font-variant-numeric: tabular-nums;
  font-weight: 600;
}

.solve-result__sweep {
  position: absolute;
  inset: 0;
  pointer-events: none;
  background: linear-gradient(
    100deg,
    transparent 35%,
    color-mix(in srgb, var(--foreground) 10%, transparent) 50%,
    transparent 65%
  );
  transform: translateX(-100%);
  opacity: 0;
}

.solve-result__sparks {
  position: absolute;
  right: 3.25rem;
  top: 50%;
  pointer-events: none;
}

.solve-result__spark {
  position: absolute;
  width: 3px;
  height: 3px;
  border-radius: 999px;
  background: var(--status-success-ink, #22c55e);
  opacity: 0;
}

.solve-result--first-blood .solve-result__spark {
  background: var(--gold, #d4af37);
}

/* Decorative motion only when requested and motion is allowed: all within 950ms. */
.solve-result--animated .solve-result__ring-check {
  animation: solve-ring 260ms cubic-bezier(0.2, 0.8, 0.2, 1) 120ms forwards;
}

.solve-result--animated .solve-result__check {
  animation: solve-check 140ms ease-out 300ms forwards;
}

.solve-result--animated .solve-result__delta {
  animation: solve-delta 460ms cubic-bezier(0.2, 1.4, 0.4, 1) 180ms both;
}

.solve-result--animated .solve-result__sweep {
  animation: solve-sweep 600ms ease-in-out 200ms;
}

.solve-result--animated .solve-result__spark {
  animation: solve-spark 620ms ease-out var(--spark-delay, 0ms) both;
}

@keyframes solve-ring {
  to {
    stroke-dashoffset: 0;
  }
}

@keyframes solve-check {
  to {
    opacity: 1;
  }
}

@keyframes solve-delta {
  from {
    opacity: 0;
    transform: translateY(6px) scale(0.94);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

@keyframes solve-sweep {
  0% {
    transform: translateX(-100%);
    opacity: 0;
  }
  20% {
    opacity: 1;
  }
  100% {
    transform: translateX(100%);
    opacity: 0;
  }
}

@keyframes solve-spark {
  0% {
    opacity: 1;
    transform: translate(0, 0) rotate(var(--spark-rotate, 0deg));
  }
  100% {
    opacity: 0;
    transform: translate(var(--spark-x, 0), var(--spark-y, 0)) rotate(var(--spark-rotate, 0deg));
  }
}

@media (prefers-reduced-motion: reduce) {
  .solve-result__ring-check {
    stroke-dashoffset: 0;
  }

  .solve-result__check {
    opacity: 1;
  }
}
</style>
