import { expect, it } from 'vitest'
import { routedViewKey } from './viewKey'

it('remounts native module sessions by board/module, without remounting the persistent FLAG workspace', () => {
  expect(routedViewKey({ name: 'pentest', params: { boardUuid: 'b', moduleUuid: 'one' } })).not.toBe(
    routedViewKey({ name: 'pentest', params: { boardUuid: 'b', moduleUuid: 'two' } }),
  )
  expect(routedViewKey({ name: 'attack-defense', params: { boardUuid: 'b', moduleUuid: 'one' } })).toBe('attack-defense:b:one')
  expect(routedViewKey({ name: 'task', params: { boardUuid: 'b', moduleUuid: 'm', taskUuid: 'one' } })).toBeUndefined()
  expect(routedViewKey({ name: 'task', params: { boardUuid: 'b', moduleUuid: 'm', taskUuid: 'two' } })).toBeUndefined()
})
