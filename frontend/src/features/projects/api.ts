import { apiGet, apiPost, apiPut, getAccessToken } from '@/shared/api/client'
import { pageQuery, withQuery } from '@/shared/api/query'
import { translate } from '@/shared/i18n'
import type {
  PackageClassification,
  Project,
  ProjectCommit,
  ProjectCreateRequest,
  ProjectDraft,
  ProjectDraftPath,
  ProjectDraftSaveRequest,
  ProjectHistoryResponse,
  ProjectListResponse,
  ProjectRelease,
  ProjectReleaseListResponse,
  ProjectSourceDiffEntry,
} from '@/shared/types/api'

const base = (projectUuid: string) => `/admin/projects/${projectUuid}`

export const projectsApi = {
  list(limit = 50, offset = 0): Promise<ProjectListResponse> {
    return apiGet<ProjectListResponse>(withQuery('/admin/projects', pageQuery(limit, offset)))
  },

  create(input: ProjectCreateRequest): Promise<Project> {
    return apiPost<Project>('/admin/projects', input)
  },

  get(projectUuid: string): Promise<Project> {
    return apiGet<Project>(base(projectUuid))
  },

  draft(projectUuid: string): Promise<ProjectDraft> {
    return apiGet<ProjectDraft>(`${base(projectUuid)}/draft`)
  },

  saveDraft(projectUuid: string, request: ProjectDraftSaveRequest): Promise<ProjectDraft> {
    return apiPut<ProjectDraft>(`${base(projectUuid)}/draft`, request)
  },

  commit(projectUuid: string, note: string): Promise<ProjectCommit> {
    return apiPost<ProjectCommit>(`${base(projectUuid)}/commits`, { note })
  },

  history(projectUuid: string, limit = 50): Promise<ProjectHistoryResponse> {
    return apiGet<ProjectHistoryResponse>(withQuery(`${base(projectUuid)}/history`, { limit: String(limit) }))
  },

  sourceDiff(projectUuid: string, from: string, to: string): Promise<ProjectSourceDiffEntry[]> {
    return apiGet<{ items: ProjectSourceDiffEntry[] }>(
      withQuery(`${base(projectUuid)}/source-diff`, { from, to }),
    ).then((response) => response.items)
  },

  restore(projectUuid: string, sourceCommit: string, note: string): Promise<ProjectCommit> {
    return apiPost<ProjectCommit>(`${base(projectUuid)}/restore`, { sourceCommit, note })
  },

  releases(projectUuid: string): Promise<ProjectReleaseListResponse> {
    return apiGet<ProjectReleaseListResponse>(`${base(projectUuid)}/releases`)
  },

  publish(projectUuid: string, commitSha: string, notes: string): Promise<ProjectRelease> {
    return apiPost<ProjectRelease>(`${base(projectUuid)}/releases`, { commitSha, notes })
  },

  autosave(projectUuid: string): Promise<{ autosave: { paths: ProjectDraftPath[]; note: string; updatedAt: string } | null }> {
    return apiGet(`${base(projectUuid)}/autosave`)
  },

  putAutosave(projectUuid: string, paths: ProjectDraftPath[]): Promise<{ saved: boolean }> {
    return apiPut(`${base(projectUuid)}/autosave`, { expectedRevision: 0, paths })
  },

  /** Analyze a bounded package upload (≤16 MiB) and return the plan. */
  async analyzeImport(file: File): Promise<PackageClassification> {
    const token = getAccessToken()
    const headers: Record<string, string> = {
      'Content-Type': file.type || 'application/octet-stream',
      'X-Filename': encodeURIComponent(file.name),
    }
    if (token) headers.Authorization = `Bearer ${token}`
    const response = await fetch(`/api/v2/admin/imports`, {
      method: 'POST',
      // Same-origin API call: the session cookie must travel with the upload
      // exactly like every other admin request.
      credentials: 'include',
      headers,
      body: file,
    })
    if (!response.ok) {
      const detail = await response.text().catch(() => '')
      throw new Error(detail || translate('admin.import.httpFailed', { status: response.status }))
    }
    return (await response.json()) as PackageClassification
  },

  exportUrl(projectUuid: string, sha: string, format: 'tar' | 'zip'): string {
    return withQuery(`${base(projectUuid)}/export`, { sha, format })
  },

  applyImport(
    importUuid: string,
    request: { projectId: string; expectedPlanHash: string; expectedRevision: number },
  ): Promise<{ appliedPaths: number }> {
    return apiPost<{ appliedPaths: number }>(`/admin/imports/${importUuid}/apply`, request)
  },
}

export type { ProjectDraftPath, ProjectRelease }
