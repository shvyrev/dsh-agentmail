import assert from 'node:assert/strict'
import type { Context } from '@deepseek-ai/cordis'
import { describe, it } from 'node:test'
import { creationComposition, joinWorkspace, nameSession, resumeSetup } from '../src/compose.js'

/** A plugin context exposing only the services a test provides. */
function context(services: Record<string, unknown> = {}): Context {
  const warnings: string[] = []
  const ctx = {
    get: (name: string) => services[name],
    logger: { warn: (message: string) => { warnings.push(message) } },
  }
  return Object.assign(ctx, { warnings }) as unknown as Context
}

/** Warnings a fake context collected. */
function warnings(ctx: Context): string[] {
  return (ctx as unknown as { warnings: string[] }).warnings
}

/** A preset roster that records what a setup mounted. */
function presets(known: string[], fallback = 'standard'): {
  service: { resolve: (id?: string) => Promise<{ id: string }>; mount: (ctx: unknown, id?: string) => Promise<unknown> }
  mounted: string[]
} {
  const mounted: string[] = []
  return {
    mounted,
    service: {
      async resolve(id?: string) {
        const wanted = id ?? fallback
        if (!known.includes(wanted)) throw new Error(`unknown preset ${wanted}`)
        return { id: wanted }
      },
      async mount(_ctx, id) {
        mounted.push(String(id))
      },
    },
  }
}

/** The smallest Agent scope `installModelSelection` accepts. */
function agentCtx(): never {
  return { on: () => () => undefined } as unknown as never
}

/** An agent stand-in carrying only the header and identity the helpers read. */
function agent(agentPreset?: string): never {
  return {
    id: 'agentmail-t1',
    session: { header: { agentPreset }, append: () => undefined },
  } as unknown as never
}

describe('new thread sessions are composed like UI ones', () => {
  it('records and mounts the deployment default preset', async () => {
    const roster = presets(['standard', 'ptc'])
    const ctx = context({ agentPresets: roster.service })

    const composition = await creationComposition(ctx)

    assert.equal(composition.agentPreset, 'standard')
    await composition.setup(agentCtx(), agent())
    assert.deepEqual(roster.mounted, ['standard'])
  })

  it('honours an explicitly configured preset', async () => {
    const roster = presets(['standard', 'ptc'])
    const ctx = context({ agentPresets: roster.service })

    const composition = await creationComposition(ctx, 'ptc')

    assert.equal(composition.agentPreset, 'ptc')
  })

  it('falls back to the default when the configured preset is gone', async () => {
    const roster = presets(['standard'])
    const ctx = context({ agentPresets: roster.service })

    const composition = await creationComposition(ctx, 'retired')

    assert.equal(composition.agentPreset, 'standard')
  })

  it('keeps the mail deliverable when no preset roster exists', async () => {
    const composition = await creationComposition(context())

    assert.equal(composition.agentPreset, undefined)
    // Setup is still supplied: it installs model selection and must not throw.
    await composition.setup(agentCtx(), agent())
  })

  it('survives a preset that fails to mount, with a warning', async () => {
    const ctx = context({
      agentPresets: {
        resolve: async () => ({ id: 'broken' }),
        mount: async () => { throw new Error('boom') },
      },
    })

    const composition = await creationComposition(ctx)
    await composition.setup(agentCtx(), agent())

    assert.match(warnings(ctx).join('\n'), /did not mount/)
  })
})

describe('resumed thread sessions keep their preset', () => {
  it('mounts the preset recorded in the session header', async () => {
    const roster = presets(['standard', 'ptc'])
    const ctx = context({ agentPresets: roster.service })
    const setup = resumeSetup(ctx)
    assert.ok(setup !== undefined)

    await setup(agentCtx(), agent('ptc'))

    assert.deepEqual(roster.mounted, ['ptc'])
  })

  it('gives a session recorded without a preset the deployment default', async () => {
    // Sessions created by 0.1.4 have no recorded preset: the fix has to reach
    // them on the next message, otherwise the thread stays tool-less forever.
    const roster = presets(['standard'])
    const ctx = context({ agentPresets: roster.service })
    const setup = resumeSetup(ctx)

    await setup?.(agentCtx(), agent(undefined))

    assert.deepEqual(roster.mounted, ['standard'])
  })

  it('has no setup in a preset-free composition', () => {
    assert.equal(resumeSetup(context()), undefined)
  })
})

describe('workspace membership', () => {
  it('attaches the session to the workspace registered at its directory', async () => {
    const attached: string[] = []
    const ctx = context({
      workspaceRegistry: {
        resolveByPath: async (path: string) => ({
          attachSession: async (id: string) => { attached.push(`${path} ${id}`) },
        }),
      },
    })

    await joinWorkspace(ctx, 'agentmail-t1', '/projects/dsh-mail-demo')

    assert.deepEqual(attached, ['/projects/dsh-mail-demo agentmail-t1'])
  })

  it('does nothing without a workspace registry or a directory', async () => {
    await joinWorkspace(context(), 'agentmail-t1', '/projects/x')
    await joinWorkspace(context({ workspaceRegistry: { resolveByPath: async () => undefined } }), 'agentmail-t1', undefined)
  })

  it('reports a failed attach instead of losing the message', async () => {
    const ctx = context({
      workspaceRegistry: {
        resolveByPath: async () => ({ attachSession: async () => { throw new Error('cwd mismatch') } }),
      },
    })

    await joinWorkspace(ctx, 'agentmail-t1', '/projects/x')

    assert.match(warnings(ctx).join('\n'), /did not join the Workspace/)
  })
})

describe('session naming', () => {
  it('names an untitled session', () => {
    const renamed: string[] = []
    const ctx = context({
      sessionTitle: {
        get: () => undefined,
        rename: (_session: unknown, title: string) => { renamed.push(title) },
      },
    })

    nameSession(ctx, agent(), 'добавь README')

    assert.deepEqual(renamed, ['добавь README'])
  })

  it('leaves a named session alone', () => {
    const renamed: string[] = []
    const ctx = context({
      sessionTitle: {
        get: () => ({ title: 'already named' }),
        rename: (_session: unknown, title: string) => { renamed.push(title) },
      },
    })

    nameSession(ctx, agent(), 'ignored')

    assert.deepEqual(renamed, [])
  })

  it('does nothing without a title service or a title', () => {
    nameSession(context(), agent(), 'ignored')
    nameSession(context(), agent(), undefined)
    nameSession(context(), agent(), '')
  })
})
