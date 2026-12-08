import { describe, expect, it } from 'vitest'
import { buildAllowlistRequest } from './allowlistPayload'
import type { DeploymentTemplateVersion } from '@/shared/types/api'

const version: DeploymentTemplateVersion = {
  uuid: '11111111-1111-4111-8111-111111111111',
  templateUuid: '22222222-2222-4222-8222-222222222222',
  version: 3,
  digest: 'sha256:abc',
  publishedBy: 'admin',
  publishedAt: '2026-12-07T08:00:00Z',
}

const base = {
  version: version.uuid,
  kind: 'CONTAINER' as const,
  integration: '33333333-3333-4333-8333-333333333333',
  board: '',
  module: '',
}

describe('buildAllowlistRequest', () => {
  it('requires an exact published version and an exact integration target', () => {
    expect(buildAllowlistRequest({ ...base, version: 'unknown' }, [version])).toEqual({
      ok: false,
      message: 'Choose a published version.',
    })
    expect(buildAllowlistRequest({ ...base, integration: '', board: 'b' }, [version])).toEqual({
      ok: false,
      message: 'Choose an integration target.',
    })
    expect(buildAllowlistRequest({ ...base, board: ' ' }, [version])).toEqual({
      ok: false,
      message: 'Enter the board UUID this allowlist applies to.',
    })
  })

  it('keeps the board scope and omits an empty module', () => {
    expect(buildAllowlistRequest({ ...base, board: ' board-1 ' }, [version])).toEqual({
      ok: true,
      body: {
        templateVersionUuid: version.uuid,
        boardUuid: 'board-1',
        targets: [{ kind: 'CONTAINER', integrationUuid: base.integration }],
      },
    })
  })

  it('carries an explicit module and kind without inventing defaults', () => {
    expect(
      buildAllowlistRequest({ ...base, kind: 'VM', board: 'board-1', module: ' module-1 ' }, [version]),
    ).toEqual({
      ok: true,
      body: {
        templateVersionUuid: version.uuid,
        boardUuid: 'board-1',
        moduleUuid: 'module-1',
        targets: [{ kind: 'VM', integrationUuid: base.integration }],
      },
    })
  })
})
