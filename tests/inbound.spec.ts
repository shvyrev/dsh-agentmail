import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import { sessionExists, threadAgentOptions, type PersistenceProbe } from '../src/inbound.js'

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

describe('thread session model route', () => {
  /** A context carrying (or not) the deployment default-model service. */
  function ctxWith(service: unknown): Context {
    return {
      get(name: string) {
        return name === 'agentDefaultModel' ? service : undefined
      },
    } as unknown as Context
  }

  it('uses the deployment default model, which programmatic agents do not get for free', () => {
    const route = threadAgentOptions(ctxWith({
      currentSelection: () => ({ provider: 'deepseek-account', model: 'deepseek-flash' }),
    }))
    assert.deepEqual(route, { provider: 'deepseek-account', model: 'deepseek-flash' })
  })

  it('carries a reasoning effort when the default has one', () => {
    const route = threadAgentOptions(ctxWith({
      currentSelection: () => ({ provider: 'p', model: 'm', reasoningEffort: 'high' }),
    }))
    assert.deepEqual(route, { provider: 'p', model: 'm', reasoningEffort: 'high' })
  })

  it('degrades to no route when the composition mounts no default-model service', () => {
    assert.equal(threadAgentOptions(ctxWith(undefined)), undefined)
    assert.equal(threadAgentOptions({} as Context), undefined)
  })

  it('ignores an incomplete selection rather than inventing a route', () => {
    assert.equal(threadAgentOptions(ctxWith({ currentSelection: () => ({ provider: 'p' }) })), undefined)
    assert.equal(threadAgentOptions(ctxWith({ currentSelection: () => ({ model: 'm' }) })), undefined)
  })
})
