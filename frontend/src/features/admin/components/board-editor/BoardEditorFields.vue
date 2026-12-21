<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import FormField from '@/components/layout/FormField.vue'
import { MarkdownEditorLazy } from '@/shared/components/MarkdownEditorLazy'
import { boardAccessModes, type BoardEditor } from './useBoardEditorForm'

/**
 * The board settings fields, shared by the dialog and the full editor page.
 *
 * Both surfaces own only their chrome; every field, ID and validation message
 * is rendered here exactly once so the two presentations cannot diverge.
 */
defineProps<{ editor: BoardEditor }>()

const { t } = useI18n()
</script>

<template>
  <div class="authoring-layout" data-slot="authoring-layout">
    <div class="authoring-main space-y-4" data-slot="authoring-main">
      <FormField :label="t('studio.boardEditor.name')" for-id="board-name" :error="editor.problems.value.name">
        <Input id="board-name" v-model="editor.form.name" autocomplete="off" />
      </FormField>

      <div class="space-y-2">
        <p class="text-sm font-medium">{{ t('studio.description') }}</p>
        <p
          v-if="editor.descriptionError.value"
          id="board-description-error"
          role="alert"
          class="text-xs text-status-error-ink"
        >
          {{ editor.descriptionError.value }}
        </p>
        <MarkdownEditorLazy
          id="board-description"
          v-model="editor.form.description"
          :label="t('studio.boardEditor.descriptionLabel')"
          :max-length="editor.descriptionMaxCharacters"
          :show-length-error="false"
          :invalid="Boolean(editor.descriptionError.value)"
          :described-by="editor.descriptionError.value ? 'board-description-error' : undefined"
        />
      </div>
    </div>

    <div class="authoring-settings space-y-4" data-slot="authoring-settings">
      <fieldset class="space-y-2 border border-border p-3">
        <legend class="px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('studio.boardEditor.access') }}</legend>
        <p v-if="editor.legacyMode.value" class="border border-status-attention-border bg-status-attention-surface px-3 py-2 text-xs text-status-attention-ink">
          {{ t('studio.boardEditor.legacyBody') }}
        </p>
        <label
          v-for="mode in boardAccessModes"
          :key="mode.value"
          class="flex cursor-pointer items-start gap-3 border border-border p-3 text-sm"
          :class="editor.form.accessMode === mode.value ? 'border-primary bg-muted' : ''"
        >
          <input
            v-model="editor.form.accessMode"
            type="radio"
            name="board-access-mode"
            :value="mode.value"
            class="mt-1"
          />
          <span>
            <span class="block font-medium">{{ t(mode.labelKey) }}</span>
            <span class="mt-0.5 block text-xs text-muted-foreground">{{ t(mode.descriptionKey) }}</span>
          </span>
        </label>

        <div v-if="editor.showAudience.value" class="space-y-2 border-t border-border pt-3">
          <p class="text-sm font-medium">{{ t('studio.boardEditor.chooseGroups') }}</p>
          <ErrorAlert v-if="editor.accessGroupsError.value" :error="editor.accessGroupsError.value" :title="t('admin.usersPage.loadGroupsFailed')">
            <Button type="button" variant="ghost" class="mt-2" @click="editor.loadAccessGroups">{{ t('common.retry') }}</Button>
          </ErrorAlert>
          <p v-else-if="editor.accessGroupsLoading.value" class="text-xs text-muted-foreground">{{ t('studio.boardEditor.groupsLoading') }}</p>
          <template v-else-if="editor.canManageAccessGroups.value">
            <Input
              v-model="editor.accessGroupQuery.value"
              :placeholder="t('admin.picker.groupPlaceholder')"
              :aria-label="t('admin.groupsPage.searchLabel')"
              @update:model-value="editor.loadAccessGroups"
            />
            <label v-for="group in editor.accessGroups.value" :key="group.uuid" class="flex min-h-10 items-center gap-2 text-sm">
              <Checkbox
                :model-value="editor.form.accessGroupUuids.includes(group.uuid)"
                @update:model-value="editor.toggleAccessGroup(group.uuid)"
              />
              {{ group.name }} <span class="text-xs text-muted-foreground">{{ t('studio.boardEditor.groupMembers', { count: group.usersCount }, group.usersCount) }}</span>
            </label>
            <p v-if="editor.accessGroups.value.length === 0" class="text-xs text-muted-foreground">{{ t('admin.usersPage.noGroupsYet') }}</p>
          </template>
          <p v-else class="text-xs text-muted-foreground">
            {{ t('studio.boardEditor.groupsGateReadOnly', { count: editor.form.accessGroupUuids.length }, editor.form.accessGroupUuids.length) }}
          </p>
        </div>

        <div v-if="editor.showInvite.value" class="space-y-2 border-t border-border pt-3">
          <p class="text-sm font-medium">{{ t('boards.joinCode.heading') }}</p>
          <p class="text-xs text-muted-foreground">
            {{ t('studio.boardEditor.joinCodeBody') }}
          </p>
        </div>
      </fieldset>

      <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('studio.boardEditor.participationSchedule') }}</p>
      <div class="grid gap-3">
        <FormField :label="t('studio.boardEditor.participation')" for-id="board-participation">
          <select id="board-participation" v-model="editor.form.participationMode" class="h-9 w-full border border-border bg-background px-2 text-sm">
            <option value="INDIVIDUAL">{{ t('boards.participation.individual') }}</option>
            <option value="TEAM">{{ t('boards.participation.teams') }}</option>
          </select>
        </FormField>
        <FormField :label="t('studio.boardEditor.startsAt')" for-id="board-starts" :hint="t('studio.boardEditor.timezoneHint', { timezone: editor.timezone })">
          <Input id="board-starts" v-model="editor.form.startsAt" type="datetime-local" />
        </FormField>
        <FormField :label="t('studio.boardEditor.endsAt')" for-id="board-ends" :error="editor.problems.value.window" :hint="t('studio.boardEditor.timezoneHint', { timezone: editor.timezone })">
          <Input id="board-ends" v-model="editor.form.endsAt" type="datetime-local" />
        </FormField>
      </div>

      <details class="border border-border p-3">
        <summary class="cursor-pointer text-sm font-medium">{{ t('studio.boardEditor.advanced') }}</summary>
        <div class="mt-3 space-y-3">
          <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('studio.boardEditor.identityScoring') }}</p>
          <FormField :label="t('studio.boardEditor.slug')" for-id="board-slug" :hint="t('studio.boardEditor.slugHint')" :error="editor.problems.value.slug">
            <Input id="board-slug" v-model="editor.form.slug" autocomplete="off" spellcheck="false" @input="editor.slugTouched.value = true" />
          </FormField>
          <FormField :label="t('studio.boardEditor.rating')" for-id="board-rating">
            <select id="board-rating" v-model="editor.form.rating" class="h-9 w-full border border-border bg-background px-2 text-sm">
              <option value="PUBLIC">{{ t('studio.boardEditor.ratingPublic') }}</option>
              <option value="HIDDEN">{{ t('studio.boardEditor.ratingHidden') }}</option>
            </select>
          </FormField>
          <div v-if="editor.form.participationMode === 'TEAM'" class="space-y-3 border-t border-border pt-3">
            <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{{ t('studio.boardEditor.teamSettings') }}</p>
            <div class="grid gap-3 sm:grid-cols-2">
              <FormField :label="t('studio.boardEditor.teamMin')" for-id="team-min">
                <Input id="team-min" v-model.number="editor.form.teamMinMembers" type="number" min="1" max="100" />
              </FormField>
              <FormField :label="t('studio.boardEditor.teamMax')" for-id="team-max">
                <Input id="team-max" v-model.number="editor.form.teamMaxMembers" type="number" min="1" max="100" />
              </FormField>
            </div>
            <label class="flex min-h-11 items-center gap-2 text-sm">
              <Checkbox v-model="editor.form.teamAllowSelfCreate" />
              {{ t('studio.boardEditor.teamAllowSelfCreate') }}
            </label>
            <label class="flex min-h-11 items-center gap-2 text-sm">
              <Checkbox v-model="editor.form.teamAllowLeaveAfterStart" />
              {{ t('studio.boardEditor.teamAllowLeave') }}
            </label>
          </div>
        </div>
      </details>
    </div>
  </div>
</template>
