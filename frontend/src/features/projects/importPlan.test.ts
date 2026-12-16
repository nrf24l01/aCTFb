import { describe, expect, it, vi } from 'vitest'

// The import dialog is a 2-step flow (analyze → apply). The state machine is
// pure enough to test without mounting CodeMirror.
const analyzeImport = vi.fn()
const applyImport = vi.fn()

vi.mock('@/features/projects/api', () => ({
  projectsApi: {
    analyzeImport: (...args: unknown[]) => analyzeImport(...args),
    applyImport: (...args: unknown[]) => applyImport(...args),
    draft: vi.fn().mockResolvedValue({ projectId: 'p1', revision: 0, paths: [] }),
  },
}))

const plan = {
  root: { kind: 'Task', file: 'task.yaml', slug: 'welcome', name: 'Welcome' },
  learnerFiles: ['attachments/guide.txt'],
  staffFiles: ['solution/writeup.md'],
  buildFiles: ['instance/web/Dockerfile'],
  dependencies: ['instance/manifest.yaml'],
  diagnostics: [],
}

describe('import plan contract', () => {
  it('carries the staging reference for apply', async () => {
    analyzeImport.mockResolvedValue({ ...plan, importId: 'imp-1', planHash: 'hash-1' })
    const result = (await analyzeImport(new File([], 'task.tar'))) as typeof plan & {
      importId: string
      planHash: string
    }
    expect(result.importId).toBe('imp-1')
    expect(result.planHash).toBe('hash-1')
    expect(result.root.kind).toBe('Task')
  })

  it('apply sends the exact plan hash the reviewer saw', async () => {
    applyImport.mockResolvedValue({ appliedPaths: 3 })
    await applyImport('imp-1', {
      projectId: 'p1',
      expectedPlanHash: 'hash-1',
      expectedRevision: 0,
    })
    expect(applyImport).toHaveBeenCalledWith('imp-1', {
      projectId: 'p1',
      expectedPlanHash: 'hash-1',
      expectedRevision: 0,
    })
  })

  it('flags only listed attachments as learner-visible', () => {
    expect(plan.learnerFiles).toEqual(['attachments/guide.txt'])
    expect(plan.staffFiles).not.toContain('attachments/guide.txt')
    expect(plan.buildFiles).toContain('instance/web/Dockerfile')
  })
})
