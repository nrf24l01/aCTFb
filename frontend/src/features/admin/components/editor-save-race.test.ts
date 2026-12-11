import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useBoardEditorForm } from './board-editor/useBoardEditorForm'
import { useModuleEditorForm } from './module-editor/useModuleEditorForm'
import { useTaskEditorForm } from './task-editor/useTaskEditorForm'
import { boardsApi } from '@/features/boards/api/boards'
import type { AdminBoard, AdminModule, AdminTask } from '@/shared/types/api'

vi.mock('@/features/boards/api/boards', () => ({
  boardsApi: { updateBoard: vi.fn(), updateModule: vi.fn(), updateTask: vi.fn() },
}))

const board = {
  uuid: 'board', name: 'Board', slug: 'board', description: '',
  participationMode: 'INDIVIDUAL', accessMode: 'PUBLIC',
  rating: { visibility: 'PUBLIC' }, accessGroupUuids: [],
} as unknown as AdminBoard
const module = {
  uuid: 'module', name: 'Module', description: '', type: 'TASKS',
  allowedTaskTypes: ['FLAG'], audienceUuids: [], enabled: true, order: 0,
} as unknown as AdminModule
const task = {
  uuid: 'task', title: 'Task', category: 'Web', description: '', type: 'FLAG',
  points: 50, visible: true, instanceConfig: { enabled: false },
  submission: { mode: 'TEXT', checker: 'AUTOMATIC' },
} as unknown as AdminTask

beforeEach(() => vi.resetAllMocks())

describe('editor save revision isolation', () => {
  const cases = [
    {
      name: 'board',
      make: () => useBoardEditorForm({ board: () => board }),
      api: () => vi.mocked(boardsApi.updateBoard),
      result: board,
    },
    {
      name: 'module',
      make: () => useModuleEditorForm({ boardUuid: () => 'board', module: () => module }),
      api: () => vi.mocked(boardsApi.updateModule),
      result: module,
    },
    {
      name: 'task',
      make: () => useTaskEditorForm({
        boardUuid: () => 'board', moduleUuid: () => 'module', task: () => task,
      }),
      api: () => vi.mocked(boardsApi.updateTask),
      result: task,
    },
  ]

  for (const entry of cases) {
    it(`keeps ${entry.name} edits made during an in-flight save dirty`, async () => {
      let finish!: (value: never) => void
      entry.api().mockImplementationOnce(() => new Promise<never>((resolve) => { finish = resolve }))
      const editor = entry.make()
      editor.reset()
      editor.form.description = 'Submitted revision'
      const pending = editor.submit()
      expect(entry.api()).toHaveBeenCalledOnce()

      editor.form.description = 'Later unsaved revision'
      finish(entry.result as never)
      expect(await pending).toBe(entry.result)
      expect(editor.form.description).toBe('Later unsaved revision')
      expect(editor.isDirty()).toBe(true)

      // Returning to the revision actually submitted is clean, not the later edit.
      editor.form.description = 'Submitted revision'
      expect(editor.isDirty()).toBe(false)
    })
  }
})
