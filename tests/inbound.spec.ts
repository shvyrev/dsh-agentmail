import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { sessionExists, type PersistenceProbe } from '../src/inbound.js'

/** Wrap one stat implementation as the narrow persistence probe the plugin uses. */
function probeWith(stat: PersistenceProbe['stat']): PersistenceProbe {
  return { stat }
}

describe('persisted-session probe', () => {
  it('asks stat() for the exact thread-derived session id', async () => {
    const seen: string[] = []
    const persistence = probeWith(async (id) => {
      seen.push(String(id))
      return { header: { id } }
    })

    assert.equal(await sessionExists(persistence, 'thread-1'), true)
    assert.deepEqual(seen, ['thread-1'])
  })

  it('treats an absent snapshot as an absent session', async () => {
    const persistence = probeWith(async () => undefined)
    assert.equal(await sessionExists(persistence, 'thread-1'), false)
  })

  it('treats a backend failure as an absent session rather than throwing', async () => {
    const persistence = probeWith(async () => {
      throw new Error('backend unavailable')
    })
    assert.equal(await sessionExists(persistence, 'thread-1'), false)
  })

  it('reports absent when the composition has no persistence service', async () => {
    assert.equal(await sessionExists(undefined, 'thread-1'), false)
  })
})
