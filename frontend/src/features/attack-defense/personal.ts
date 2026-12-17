import { apiDelete, apiPost, apiRequest } from '@/shared/api/client'
import { createIdempotencyKey } from '@/shared/api/idempotency'

const personalPath = (moduleUuid: string) => `/modules/${moduleUuid}/attack-defense/personal`

// Agent pack: personal repository assignment for individual A+D modules.
export interface PersonalAssignment {
  id: string
  moduleId: string
  userId: string
  repoId: string
  starterRevision: string
  branch: string
  headSha: string
  lastTestedSha: string
  status: string
  createdAt: string
}

export interface PersonalToken {
  token?: string
  tokenId: string
  expiresAt: string
  repoId: string
  username: string
}

export interface PersonalRunStarted {
  attemptId: string
  attemptNo: number
  pinnedCommit: string
  kind: string
  idempotencyKey: string
  replay: boolean
}

export interface PersonalAttempt {
  attemptId: string
  attemptNo: number
  commitSha: string
  status: string
  startedAt: string
  finishedAt?: string | null
}

export const personalAdApi = {
  ensure(moduleUuid: string): Promise<PersonalAssignment> {
    return apiPost<PersonalAssignment>(personalPath(moduleUuid) + '/assignment')
  },

  get(moduleUuid: string): Promise<PersonalAssignment> {
    return apiRequest<PersonalAssignment>(personalPath(moduleUuid) + '/assignment')
  },

  issueToken(moduleUuid: string, ttlHours = 8): Promise<PersonalToken> {
    return apiPost<PersonalToken>(personalPath(moduleUuid) + '/repository-tokens', { ttlHours })
  },

  revokeToken(moduleUuid: string, tokenId: string): Promise<void> {
    return apiDelete(`${personalPath(moduleUuid)}/repository-tokens/${tokenId}`)
  },

  runTests(
    moduleUuid: string,
    expectedCommitSha: string,
    idempotencyKey?: string,
    kind: 'EXPLOIT' | 'PATCH' = 'EXPLOIT',
  ): Promise<PersonalRunStarted> {
    return apiPost<PersonalRunStarted>(
      personalPath(moduleUuid) + '/runs',
      { expectedCommitSha, kind },
      { headers: { 'Idempotency-Key': idempotencyKey ?? createIdempotencyKey() } },
    )
  },

  attempts(moduleUuid: string, limit = 25): Promise<{ items: PersonalAttempt[] }> {
    return apiRequest(personalPath(moduleUuid) + `/runs?limit=${limit}`)
  },
}

/** Token-free clone command for copy actions (spec: no secrets in URLs). */
export function cloneCommand(origin: string, repoId: string): string {
  const clean = origin.replace(/\/+$/, '')
  return `git clone ${clean}/git/r/${repoId}.git`
}
