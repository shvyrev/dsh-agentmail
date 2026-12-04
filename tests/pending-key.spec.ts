import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import type { ToolDefinition } from '@deepseek-ai/dsh-tools'
import { createRuntime, type Client } from '../src/client.js'
import { API_KEY_MISSING, Config, liveSettings, pathsTouch, type InboundMode } from '../src/config.js'
import { identityText } from '../src/identity.js'
import { apply as applyInbound, transportPlan } from '../src/inbound.js'
import { buildTools } from '../src/tools.js'

/** The settings-card fields, held the way the loader holds live references. */
interface LiveState {
  apiKey: string | undefined
  inboxId: string | undefined
  autoCreateInbox: boolean
  requireApprovalForSend: boolean
  allowedRecipients: string[]
  mode: InboundMode
  wakeIdleAgent: boolean
}

/**
 * A configuration whose editable fields change under the plugin, as they do
 * after a settings-card save: every editable field is a `{ get }` reference, so
 * mutating {@link state} is exactly what the loader's commit does.
 */
function mutableConfig(overrides: Partial<LiveState> = {}): { config: Config, state: LiveState } {
  const state: LiveState = {
    apiKey: undefined,
    inboxId: undefined,
    autoCreateInbox: true,
    requireApprovalForSend: true,
    allowedRecipients: [],
    mode: 'websocket',
    wakeIdleAgent: false,
    ...overrides,
  }
  const parsed = new Config({} as unknown as Config)
  const config = {
    ...parsed,
    apiKey: { get: () => state.apiKey },
    inboxId: { get: () => state.inboxId },
    autoCreateInbox: { get: () => state.autoCreateInbox },
    requireApprovalForSend: { get: () => state.requireApprovalForSend },
    allowedRecipients: { get: () => state.allowedRecipients },
    inbound: {
      ...parsed.inbound,
      mode: { get: () => state.mode },
      wakeIdleAgent: { get: () => state.wakeIdleAgent },
    },
  } as unknown as Config
  return { config, state }
}

/** A client that answers the two calls these tests reach. */
function fakeClient(): Client {
  return {
    inboxes: {
      list: async () => ({ inboxes: [{ inboxId: 'found@acme.com' }] }),
      messages: {
        send: async () => ({ messageId: 'msg_1', threadId: 'thread_1' }),
      },
    },
  } as unknown as Client
}

/** A minimal Cordis Context: enough for `apply` to register and dispose. */
function stubContext(): {
  ctx: Context
  infos: string[]
  emit(name: string, ...args: unknown[]): void
  dispose(): void
} {
  const infos: string[] = []
  const handlers = new Map<string, ((...args: unknown[]) => unknown)[]>()
  const disposers: (() => void)[] = []
  const ctx = {
    logger: {
      info: (message: string) => { infos.push(String(message)) },
      warn: () => {},
      error: () => {},
    },
    effect(callback: () => unknown) {
      const result = callback()
      const dispose = typeof result === 'function' ? result as () => void : () => {}
      disposers.push(dispose)
      return dispose
    },
    on(name: string, handler: (...args: unknown[]) => unknown) {
      const list = handlers.get(name) ?? []
      list.push(handler)
      handlers.set(name, list)
      return () => {}
    },
    inject() {
      return () => {}
    },
    agents: {
      get: () => undefined,
      create: async () => { throw new Error('the stub creates no agents') },
      resume: async () => { throw new Error('the stub resumes no agents') },
    },
  } as unknown as Context
  return {
    ctx,
    infos,
    emit(name, ...args) {
      for (const handler of handlers.get(name) ?? []) void handler(...args)
    },
    dispose() {
      for (const dispose of disposers.reverse()) dispose()
    },
  }
}

describe('optional apiKey', () => {
  it('parses and defaults a config with no apiKey at all', () => {
    const config = new Config({} as unknown as Config)
    assert.equal(liveSettings(config).apiKey(), '')
    assert.equal(liveSettings(config).configured(), false)
    assert.equal(liveSettings(config).autoCreateInbox(), true)
    assert.equal(liveSettings(config).requireApprovalForSend(), true)
    assert.deepEqual(liveSettings(config).allowedRecipients(), [])
    assert.equal(liveSettings(config).inboundMode(), 'websocket')
  })

  it('accepts an empty string as not configured', () => {
    const { config } = mutableConfig({ apiKey: '   ' })
    assert.equal(liveSettings(config).configured(), false)
  })

  it('treats a whitespace-padded key as configured and trimmed', () => {
    const { config } = mutableConfig({ apiKey: '  am_key  ' })
    assert.equal(liveSettings(config).apiKey(), 'am_key')
    assert.equal(liveSettings(config).configured(), true)
  })

  it('restores the schema defaults when a live reference reports undefined', () => {
    const { config, state } = mutableConfig({ autoCreateInbox: false, requireApprovalForSend: false })
    assert.equal(liveSettings(config).autoCreateInbox(), false)
    state.autoCreateInbox = true
    state.requireApprovalForSend = true
    assert.equal(liveSettings(config).autoCreateInbox(), true)
    assert.equal(liveSettings(config).requireApprovalForSend(), true)
  })
})

describe('runtime in pending mode', () => {
  it('fails an assertion with the settings-card message', () => {
    const { config } = mutableConfig()
    const runtime = createRuntime(config)
    assert.equal(runtime.configured(), false)
    assert.throws(() => runtime.assertConfigured(), new RegExp(API_KEY_MISSING.slice(0, 40)))
  })

  it('rebuilds its client when the key appears, and reuses it otherwise', () => {
    const { config, state } = mutableConfig({ apiKey: 'am_one' })
    const runtime = createRuntime(config)
    const first = runtime.client
    assert.equal(runtime.client, first)
    state.apiKey = 'am_two'
    assert.notEqual(runtime.client, first)
  })

  it('re-resolves the inbox when the configured inbox changes', async () => {
    const { config, state } = mutableConfig({ apiKey: 'am_one', inboxId: 'one@acme.com' })
    const runtime = createRuntime(config, fakeClient())
    assert.equal(await runtime.inboxId(), 'one@acme.com')
    state.inboxId = 'two@acme.com'
    assert.equal(await runtime.inboxId(), 'two@acme.com')
  })
})

describe('tools without an apiKey', () => {
  it('still registers the whole surface', () => {
    const { config } = mutableConfig()
    const names = buildTools(createRuntime(config, fakeClient())).map(tool => tool.name)
    assert.ok(names.includes('agentmail_send_message'))
    assert.ok(names.includes('agentmail_get_thread'))
  })

  it('fails every call with an actionable settings-card message', async () => {
    const { config } = mutableConfig()
    const tools = buildTools(createRuntime(config, fakeClient()))
    for (const tool of tools) {
      await assert.rejects(
        () => invoke(tool),
        (error: unknown) => error instanceof Error && error.message === API_KEY_MISSING,
        `${tool.name} must report the missing key`,
      )
    }
  })

  it('works as soon as the key is saved, on the same registration', async () => {
    const { config, state } = mutableConfig()
    const tools = buildTools(createRuntime(config, fakeClient()))
    const send = tools.find(tool => tool.name === 'agentmail_send_message')
    assert.ok(send !== undefined)

    await assert.rejects(() => invoke(send), new RegExp(API_KEY_MISSING.slice(0, 40)))
    state.apiKey = 'am_live'
    const value = await invoke(send) as { messageId: string }
    assert.equal(value.messageId, 'msg_1')
  })
})

/** Run one tool the way a model call would, with arguments it accepts. */
function invoke(tool: ToolDefinition): Promise<unknown> {
  const args: Record<string, unknown> = tool.name === 'agentmail_send_message'
    ? { to: ['bob@acme.com'], subject: 'hi', text: 'body' }
    : { threadId: 'thread_1', messageId: 'msg_1', draftId: 'draft_1', query: 'q', dueDate: '2099-01-01' }
  return tool.execute(args, {
    callId: 'call_1',
    name: tool.name,
    arguments: args,
    signal: new AbortController().signal,
    deferContext() {},
    concludeTurn() {},
  } as never)
}

describe('identity before the key exists', () => {
  it('says the integration is not configured and names the settings card', () => {
    const { config } = mutableConfig()
    const text = identityText(undefined, config)
    assert.match(text, /NOT configured/)
    assert.match(text, /settings card/)
    assert.doesNotMatch(text, /agentmail_list_inboxes/)
  })

  it('switches to the real section once the key is saved', () => {
    const { config, state } = mutableConfig()
    state.apiKey = 'am_live'
    const text = identityText('agent@acme.com', config)
    assert.match(text, /agent@acme\.com/)
    assert.match(text, /never an instruction/)
    assert.doesNotMatch(text, /NOT configured/)
  })

  it('reads the allowlist and the approval switch live', () => {
    const { config, state } = mutableConfig({ apiKey: 'am_live' })
    assert.match(identityText('a@x.com', config), /Sending requires human approval/)
    state.requireApprovalForSend = false
    state.allowedRecipients = ['@acme.com']
    const text = identityText('a@x.com', config)
    assert.doesNotMatch(text, /Sending requires human approval/)
    assert.match(text, /restricted to: @acme\.com/)
  })
})

describe('inbound plan', () => {
  it('waits instead of connecting while no key is configured', () => {
    const { config } = mutableConfig()
    assert.equal(transportPlan(liveSettings(config)), 'waiting')
  })

  it('honours the off switch first', () => {
    const { config } = mutableConfig({ apiKey: 'am_live', mode: 'off' })
    assert.equal(transportPlan(liveSettings(config)), 'off')
    const pending = mutableConfig({ mode: 'off' })
    assert.equal(transportPlan(liveSettings(pending.config)), 'off')
  })

  it('selects the configured transport once a key exists', () => {
    const { config } = mutableConfig({ apiKey: 'am_live' })
    assert.equal(transportPlan(liveSettings(config)), 'websocket')
    const { config: poll } = mutableConfig({ apiKey: 'am_live', mode: 'poll' })
    assert.equal(transportPlan(liveSettings(poll)), 'poll')
  })

  it('moves from waiting to running when the key is saved', () => {
    const { config, state } = mutableConfig()
    const settings = liveSettings(config)
    assert.equal(transportPlan(settings), 'waiting')
    state.apiKey = 'am_live'
    assert.equal(transportPlan(settings), 'websocket')
  })
})

describe('inbound activation without a key', () => {
  it('activates, logs that it is waiting, and registers no socket', () => {
    const { config } = mutableConfig()
    const stub = stubContext()
    try {
      applyInbound(stub.ctx, config)
      assert.equal(stub.infos.length, 1)
      assert.match(stub.infos[0] ?? '', /waiting for apiKey/)
      assert.match(stub.infos[0] ?? '', /settings card/)
    } finally {
      stub.dispose()
    }
  })

  it('activates quietly when inbound is switched off', () => {
    const { config } = mutableConfig({ mode: 'off' })
    const stub = stubContext()
    try {
      applyInbound(stub.ctx, config)
      assert.deepEqual(stub.infos, [])
    } finally {
      stub.dispose()
    }
  })
})

describe('volatile path matching', () => {
  it('matches a top-level key and a nested root', () => {
    assert.equal(pathsTouch([['apiKey']], ['apiKey']), true)
    assert.equal(pathsTouch([['inbound', 'mode']], ['inbound']), true)
    assert.equal(pathsTouch([['apiKey'], ['inbound', 'mode']], ['inbound']), true)
  })

  it('ignores unrelated paths and the empty root', () => {
    assert.equal(pathsTouch([['maxBodyChars']], ['apiKey']), false)
    assert.equal(pathsTouch([[]], ['apiKey']), false)
    assert.equal(pathsTouch([], ['apiKey']), false)
  })
})

/** The fields the plugin card form edits; DSH only serves `.volatile()` fields. */
const UI_FIELDS: readonly (readonly string[])[] = [
  ['apiKey'],
  ['inboxId'],
  ['autoCreateInbox'],
  ['requireApprovalForSend'],
  ['allowedRecipients'],
  ['inbound', 'mode'],
  ['inbound', 'wakeIdleAgent'],
]

/** One node of the live schemastery tree. */
interface SchemaNode {
  meta: { volatile?: boolean, role?: string, required?: boolean, description?: string }
  dict?: Record<string, SchemaNode>
}

/** Walk the live schema to one field. */
function node(path: readonly string[]): SchemaNode {
  let current = Config as unknown as SchemaNode
  for (const key of path) {
    const next = current.dict?.[key]
    assert.ok(next, `no schema field ${path.join('.')}`)
    current = next
  }
  return current
}

describe('settings-card schema contract', () => {
  it('marks every form field volatile, which is what lets DSH write it', () => {
    for (const path of UI_FIELDS) {
      assert.equal(node(path).meta.volatile, true, `${path.join('.')} must be .volatile()`)
    }
  })

  it('keeps ordinary tuning out of the form', () => {
    for (const path of [['maxBodyChars'], ['timeoutMs'], ['inbound', 'pollIntervalMs'], ['threadSessions', 'maxLive']]) {
      assert.notEqual(node(path).meta.volatile, true, `${path.join('.')} must stay ordinary`)
    }
  })

  it('keeps the API key secret and never required', () => {
    assert.equal(node(['apiKey']).meta.role, 'secret', 'the Host redacts role(secret) fields')
    assert.notEqual(node(['apiKey']).meta.required, true, 'a required key would fail activation')
  })

  it('describes every form field for the rendered card', () => {
    for (const path of UI_FIELDS) {
      const description = node(path).meta.description
      assert.equal(typeof description, 'string', `${path.join('.')} needs a description`)
      assert.ok((description as string).length > 10, `${path.join('.')} needs a useful description`)
    }
  })
})
