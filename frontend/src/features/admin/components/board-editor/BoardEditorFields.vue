<script setup lang="ts">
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
</script>

<template>
  <div class="authoring-layout" data-slot="authoring-layout">
    <div class="authoring-main space-y-4" data-slot="authoring-main">
      <FormField label="Name" for-id="board-name" :error="editor.problems.value.name">
        <Input id="board-name" v-model="editor.form.name" autocomplete="off" />
      </FormField>

      <div class="space-y-2">
        <p class="text-sm font-medium">Description</p>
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
          label="Board description"
          :max-length="editor.descriptionMaxCharacters"
          :show-length-error="false"
          :invalid="Boolean(editor.descriptionError.value)"
          :described-by="editor.descriptionError.value ? 'board-description-error' : undefined"
        />
      </div>
    </div>

    <div class="authoring-settings space-y-4" data-slot="authoring-settings">
      <fieldset class="space-y-2 border border-border p-3">
        <legend class="px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Access</legend>
        <p v-if="editor.legacyMode.value" class="border border-status-attention-border bg-status-attention-surface px-3 py-2 text-xs text-status-attention-ink">
          This board uses a legacy access combination, so none of the three modes is selected. Its current read and
          join behaviour is preserved when you save the name, dates or other details. Choosing a mode below is an
          explicit change; it replaces the old access rules.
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
            <span class="block font-medium">{{ mode.label }}</span>
            <span class="mt-0.5 block text-xs text-muted-foreground">{{ mode.description }}</span>
          </span>
        </label>

        <div v-if="editor.showAudience.value" class="space-y-2 border-t border-border pt-3">
          <p class="text-sm font-medium">Choose access groups</p>
          <ErrorAlert v-if="editor.accessGroupsError.value" :error="editor.accessGroupsError.value" title="Could not load access groups">
            <Button type="button" variant="ghost" class="mt-2" @click="editor.loadAccessGroups">Retry</Button>
          </ErrorAlert>
          <p v-else-if="editor.accessGroupsLoading.value" class="text-xs text-muted-foreground">Loading access groups…</p>
          <template v-else-if="editor.canManageAccessGroups.value">
            <Input
              v-model="editor.accessGroupQuery.value"
              placeholder="Search groups"
              aria-label="Search access groups"
              @update:model-value="editor.loadAccessGroups"
            />
            <label v-for="group in editor.accessGroups.value" :key="group.uuid" class="flex min-h-10 items-center gap-2 text-sm">
              <Checkbox
                :model-value="editor.form.accessGroupUuids.includes(group.uuid)"
                @update:model-value="editor.toggleAccessGroup(group.uuid)"
              />
              {{ group.name }} <span class="text-xs text-muted-foreground">({{ group.usersCount }} members)</span>
            </label>
            <p v-if="editor.accessGroups.value.length === 0" class="text-xs text-muted-foreground">No access groups exist yet.</p>
          </template>
          <p v-else class="text-xs text-muted-foreground">
            {{ editor.form.accessGroupUuids.length }} group(s) currently gate this board. Only a global admin can change them.
          </p>
        </div>

        <div v-if="editor.showInvite.value" class="space-y-2 border-t border-border pt-3">
          <p class="text-sm font-medium">Join code</p>
          <p class="text-xs text-muted-foreground">
            Participants join with the board join code, managed in the Join code panel on this board's admin
            page after saving. Nothing is generated automatically: use Generate join code or Set a custom
            code there, and copy the code once.
          </p>
        </div>
      </fieldset>

      <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Participation &amp; schedule</p>
      <div class="grid gap-3">
        <FormField label="Participation" for-id="board-participation">
          <select id="board-participation" v-model="editor.form.participationMode" class="h-9 w-full border border-border bg-background px-2 text-sm">
            <option value="INDIVIDUAL">Individual</option>
            <option value="TEAM">Teams</option>
          </select>
        </FormField>
        <FormField label="Starts at (optional)" for-id="board-starts" :hint="`Your timezone: ${editor.timezone}`">
          <Input id="board-starts" v-model="editor.form.startsAt" type="datetime-local" />
        </FormField>
        <FormField label="Ends at (optional)" for-id="board-ends" :error="editor.problems.value.window" :hint="`Your timezone: ${editor.timezone}`">
          <Input id="board-ends" v-model="editor.form.endsAt" type="datetime-local" />
        </FormField>
      </div>

      <details class="border border-border p-3">
        <summary class="cursor-pointer text-sm font-medium">Advanced</summary>
        <div class="mt-3 space-y-3">
          <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Identity &amp; scoring</p>
          <FormField label="URL slug" for-id="board-slug" hint="Lowercase letters, digits and hyphens." :error="editor.problems.value.slug">
            <Input id="board-slug" v-model="editor.form.slug" autocomplete="off" spellcheck="false" @input="editor.slugTouched.value = true" />
          </FormField>
          <FormField label="Rating" for-id="board-rating">
            <select id="board-rating" v-model="editor.form.rating" class="h-9 w-full border border-border bg-background px-2 text-sm">
              <option value="PUBLIC">Public scoreboard</option>
              <option value="HIDDEN">Hidden scores</option>
            </select>
          </FormField>
          <div v-if="editor.form.participationMode === 'TEAM'" class="space-y-3 border-t border-border pt-3">
            <p class="text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">Team settings</p>
            <div class="grid gap-3 sm:grid-cols-2">
              <FormField label="Minimum members" for-id="team-min">
                <Input id="team-min" v-model.number="editor.form.teamMinMembers" type="number" min="1" max="100" />
              </FormField>
              <FormField label="Maximum members" for-id="team-max">
                <Input id="team-max" v-model.number="editor.form.teamMaxMembers" type="number" min="1" max="100" />
              </FormField>
            </div>
            <label class="flex min-h-11 items-center gap-2 text-sm">
              <Checkbox v-model="editor.form.teamAllowSelfCreate" />
              Allow participants to create teams
            </label>
            <label class="flex min-h-11 items-center gap-2 text-sm">
              <Checkbox v-model="editor.form.teamAllowLeaveAfterStart" />
              Allow leaving a team after the board starts
            </label>
          </div>
        </div>
      </details>
    </div>
  </div>
</template>
