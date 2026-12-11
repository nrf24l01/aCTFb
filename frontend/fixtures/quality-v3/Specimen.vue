<script setup lang="ts">
import { ref } from 'vue'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Skeleton } from '@/components/ui/skeleton'
import TaskCard from '@/features/boards/components/TaskCard.vue'
import StatusPill from '@/components/layout/StatusPill.vue'
import EmptyState from '@/components/layout/EmptyState.vue'
import ErrorAlert from '@/components/layout/ErrorAlert.vue'
import { ApiError } from '@/shared/api/errors'
import { renderMarkdown } from '@/shared/lib/markdown'
import type { TaskListItem } from '@/shared/types/api'
import ParticipantHeader from '@/components/layout/ParticipantHeader.vue'
import MarkdownEditor from '@/shared/components/MarkdownEditor.vue'

const checked = ref(false)
const compliance = new URLSearchParams(location.search).has('compliance')
const editorText = ref('A real production editor.')
const choice = ref('first')
const task: TaskListItem = {
  uuid: 'example', moduleUuid: 'specimen', title: 'Unicode boundary — Проверка доступа',
  category: 'Web', points: 150, type: 'FLAG', status: 'AVAILABLE',
  solved: false, instanceRequired: false,
}
const error = new ApiError(503, {
  code: 'DEPENDENCY_UNAVAILABLE', message: 'The service is temporarily unavailable.',
  traceId: '', timestamp: '', path: '',
})
const markdown = renderMarkdown('## Authored content\n\nReadable **prose**, `code` and [a safe link](https://example.test).\n\n```sql\nSELECT name FROM tasks WHERE visible = true;\n```\n\n| Task | Result |\n| --- | --- |\n| Проверка | Accepted |\n')
</script>

<template>
  <main class="mx-auto max-w-6xl space-y-8 px-4 py-6 sm:px-6">
    <header>
      <h1 class="text-2xl font-semibold">Production-component specimen</h1>
      <p class="mt-2 text-sm text-muted-foreground">Isolated test fixture. Synthetic state, not backend integration evidence.</p>
    </header>
    <section v-if="compliance" aria-label="UI compliance specimens" class="space-y-6">
      <header class="flex h-14 min-w-0 items-center gap-3">
        <ParticipantHeader authenticated principal-uuid="specimen" />
      </header>
      <MarkdownEditor v-model="editorText" id="compliance-editor" label="Authored content" />
    </section>
    <section class="space-y-4" aria-labelledby="controls">
      <h2 id="controls" class="text-lg font-semibold">Actions and controls</h2>
      <div class="flex flex-wrap gap-3">
        <Button data-test="primary">Save changes</Button>
        <Button variant="outline" data-test="secondary">Cancel</Button>
        <Button variant="ghost">More</Button>
        <Button disabled>Unavailable</Button>
        <Button disabled aria-busy="true">Saving…</Button>
      </div>
      <div class="grid gap-4 sm:grid-cols-2">
        <div class="space-y-2"><label for="normal">Name</label><Input id="normal" placeholder="Module name" /></div>
        <div class="space-y-2"><label for="invalid">Required name</label><Input id="invalid" aria-invalid="true" aria-describedby="invalid-error" /><p id="invalid-error" class="text-sm text-destructive">Enter a name.</p></div>
        <div class="space-y-2"><label for="select">Format</label><Select v-model="choice"><SelectTrigger id="select"><SelectValue /></SelectTrigger><SelectContent><SelectItem value="first">Flag challenges</SelectItem><SelectItem value="second">Manual review</SelectItem></SelectContent></Select></div>
        <label class="flex min-h-11 items-center gap-3"><Checkbox v-model="checked" />Published</label>
      </div>
      <label for="report" class="block">Written report</label><Textarea id="report" rows="5" placeholder="A long response stays proportional, not monospace." />
    </section>
    <section class="space-y-4" aria-labelledby="states">
      <h2 id="states" class="text-lg font-semibold">Status and local feedback</h2>
      <div class="flex flex-wrap gap-2"><StatusPill status="SOLVED" /><StatusPill status="PENDING_REVIEW" /><StatusPill status="REJECTED" /><StatusPill status="ACTIVE" /></div>
      <Alert class="border-status-success-border bg-status-success-surface text-status-success-ink"><AlertTitle>Accepted</AlertTitle><AlertDescription>The response was accepted. This fixture has no server side effects.</AlertDescription></Alert>
      <Alert class="border-status-attention-border bg-status-attention-surface text-status-attention-ink"><AlertTitle>Could not refresh results</AlertTitle><AlertDescription>The previously loaded results remain visible.</AlertDescription></Alert>
      <ErrorAlert :error="error" title="Could not load challenges"><Button variant="outline">Retry</Button></ErrorAlert>
      <EmptyState title="No challenges match your filters" description="Try a different title or category." />
      <div role="status" aria-label="Initial loading specimen" class="space-y-2"><Skeleton class="h-5 w-48" /><Skeleton class="h-12 w-full" /></div>
    </section>
    <section class="space-y-4" aria-labelledby="challenges">
      <h2 id="challenges" class="text-lg font-semibold">Challenge states</h2>
      <div class="grid gap-3 sm:grid-cols-3">
        <TaskCard :task="task" board-uuid="specimen" module-uuid="specimen" />
        <TaskCard :task="{ ...task, uuid: 'solved', solved: true, status: 'SOLVED' }" board-uuid="specimen" module-uuid="specimen" />
        <TaskCard :task="{ ...task, uuid: 'selected' }" selected board-uuid="specimen" module-uuid="specimen" />
      </div>
    </section>
    <section class="space-y-4" aria-labelledby="overlays">
      <h2 id="overlays" class="text-lg font-semibold">Keyboard menus, dialogs and tabs</h2>
      <div class="flex gap-3">
        <DropdownMenu><DropdownMenuTrigger as-child><Button variant="outline">Row actions</Button></DropdownMenuTrigger><DropdownMenuContent><DropdownMenuItem>Edit challenge</DropdownMenuItem><DropdownMenuItem>Publish</DropdownMenuItem><DropdownMenuItem disabled>Delete unavailable</DropdownMenuItem></DropdownMenuContent></DropdownMenu>
        <Dialog><DialogTrigger as-child><Button variant="outline">Open dialog</Button></DialogTrigger><DialogContent><DialogHeader><DialogTitle>Confirm change</DialogTitle><DialogDescription>Test-only dialog using the production focus trap.</DialogDescription></DialogHeader><Input aria-label="Dialog input" /></DialogContent></Dialog>
      </div>
      <Tabs default-value="first"><TabsList class="h-auto! flex-wrap"><TabsTrigger value="first">Content</TabsTrigger><TabsTrigger value="second">Submission</TabsTrigger><TabsTrigger value="third">Settings</TabsTrigger></TabsList><TabsContent value="first">Editable content belongs here.</TabsContent><TabsContent value="second">Submission policy belongs here.</TabsContent><TabsContent value="third">Settings belong here.</TabsContent></Tabs>
    </section>
    <section aria-label="Safe Markdown" class="markdown-body" v-html="markdown" />
  </main>
</template>
