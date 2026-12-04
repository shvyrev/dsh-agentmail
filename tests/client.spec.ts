/**
 * The browser half has no build step, so these tests are its compiler: run the
 * real `client.js` through the module-loader contract, then render the page
 * with the real React to catch hook and prop mistakes that a bundle-only check
 * would miss.
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import * as React from 'react'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

/** One captured module-loader registration. */
interface Registration {
  id: string
  factory: (require: (name: string) => unknown) => ModuleFace
}

/** The object a browser plugin bundle's factory returns. */
interface ModuleFace {
  inject?: string[]
  apply(ctx: FakeContext): void
}

/** The subset of a Cordis client Context the bundle touches. */
interface FakeContext {
  effect(callback: () => unknown): unknown
  locale: {
    register(namespace: string, dictionaries: Record<string, unknown>): () => void
    bind(namespace: string): (key: string) => string
  }
  configForms: {
    get(namespace: string): FakeForm
    describe(): FakeMirror
  }
  slots: {
    inject(name: string, callback: () => unknown): () => void
    register(options: Record<string, unknown>, component: unknown): () => void
  }
  remote: FakeRemote
}

/** One namespace view the settings remote answers with. */
interface FakeNamespaceView {
  ns: string
  autoGenerate: boolean
  schema: Record<string, unknown>
  value: Record<string, unknown>
  applies: 'live'
  secrets: { path: string[], set: boolean }[]
  revision: number
}

/** The `remote.settings` namespace the bundle writes through. */
interface FakeRemote {
  ok: boolean
  settings: {
    describe(): Promise<
      | { ok: true, value: { writable: boolean, hasDocument: boolean, namespaces: FakeNamespaceView[] } }
      | { ok: false, error: { message: string } }
    >
    mutate(ns: string, ops: unknown[], revision?: number): Promise<
      | { ok: true, value: FakeNamespaceView }
      | { ok: false, error: { message: string } }
    >
  }
}

/** One namespace section the page renders. */
interface FormSnapshot {
  status: 'loading' | 'ready' | 'unavailable'
  value?: Record<string, unknown>
  revision?: number
  writable: boolean
}

/** The settings form face the page consumes. */
interface FakeForm {
  getSnapshot(): FormSnapshot
  subscribe(listener: () => void): () => void
  mutate(ops: unknown, revision?: number): Promise<boolean>
  dispose(): Promise<void>
}

/** The shared describe mirror face the page consumes for secret presence. */
interface FakeMirror {
  getSnapshot(): { view?: { namespaces: { ns: string, secrets?: { path: string[], set: boolean }[] }[] } }
  subscribe(listener: () => void): () => void
  acceptView(view: FakeNamespaceView): void
}

/** The row ids the page edits, in the order the bundle declares them. */
const ROWS = ['agentmail-tools', 'agentmail-identity', 'agentmail-approval', 'agentmail-inbound']

/** Execute the bundle file as the browser's module loader would. */
async function loadBundle(): Promise<Registration> {
  const path = fileURLToPath(new URL('../client.js', import.meta.url))
  const source = await readFile(path, 'utf8')
  let captured: Registration | undefined
  const scope = { __ModuleLoader__: { load(registration: Registration) { captured = registration } } }
  // The file is plain browser JavaScript, not an ES module: evaluate it with the
  // loader facade in scope, exactly as the page's script tag would.
  new Function('window', source)(scope)
  assert.ok(captured, 'client.js must register one module')
  return captured
}

/** A form whose snapshot the test controls. */
function form(snapshot: FormSnapshot): FakeForm & { writes: unknown[] } {
  const writes: unknown[] = []
  return {
    writes,
    getSnapshot: () => snapshot,
    subscribe: () => () => {},
    async mutate(ops) { writes.push(ops); return true },
    async dispose() {},
  }
}

/** A mirror reporting whether the Host holds an API key. */
function mirror(apiKeySet: boolean): FakeMirror {
  return {
    getSnapshot: () => ({
      view: {
        namespaces: ROWS.map(ns => ({
          ns,
          secrets: ns === 'agentmail-tools' ? [{ path: ['apiKey'], set: apiKeySet }] : [],
        })),
      },
    }),
    subscribe: () => () => {},
    acceptView: () => {},
  }
}

/** Apply the bundle against a stub Context and capture what it registered. */
function mount(registration: Registration, options: {
  forms?: Partial<Record<string, FakeForm>>
  mirror?: FakeMirror
  remote?: FakeRemote
  mutate?: (ns: string, ops: unknown[], revision?: number) => Promise<
    | { ok: true, value: FakeNamespaceView }
    | { ok: false, error: { message: string } }
  >
} = {}): {
  ctx: FakeContext
  namespaces: string[]
  registrations: { options: Record<string, unknown>, component: unknown }[]
  dictionaries: Record<string, unknown>[]
  writes: { ns: string, ops: unknown[], revision?: number }[]
} {
  const namespaces: string[] = []
  const registrations: { options: Record<string, unknown>, component: unknown }[] = []
  const dictionaries: Record<string, unknown>[] = []
  const writes: { ns: string, ops: unknown[], revision?: number }[] = []
  const shared = mirror(true)
  const view = (ns: string, revision = 2): FakeNamespaceView => ({
    ns,
    autoGenerate: true,
    schema: {},
    value: {},
    applies: 'live',
    secrets: [{ path: ['apiKey'], set: true }],
    revision,
  })
  const ctx: FakeContext = {
    effect(callback) {
      const disposer = callback()
      return disposer
    },
    locale: {
      register(namespace, dictionary) {
        assert.equal(namespace, 'plugin.dshAgentmail')
        dictionaries.push(dictionary)
        return () => {}
      },
      bind: () => (key: string) => key,
    },
    configForms: {
      get(namespace) {
        namespaces.push(namespace)
        return options.forms?.[namespace] ?? form({ status: 'ready', value: {}, writable: true })
      },
      describe: () => options.mirror ?? shared,
    },
    slots: {
      inject(_name, callback) { callback(); return () => {} },
      register(registrationOptions, component) {
        registrations.push({ options: registrationOptions, component })
        return () => {}
      },
    },
    remote: options.remote ?? {
      ok: true,
      settings: {
        async describe() {
          return { ok: true, value: { writable: true, hasDocument: true, namespaces: ROWS.map(ns => view(ns)) } }
        },
        async mutate(ns, ops, revision) {
          writes.push({ ns, ops, revision })
          if (options.mutate !== undefined) return options.mutate(ns, ops, revision)
          return { ok: true, value: view(ns, 3) }
        },
      },
    },
  }
  registration.factory(name => {
    assert.equal(name, 'react')
    return React
  }).apply(ctx)
  return { ctx, namespaces, registrations, dictionaries, writes }
}

/** Render the registered page component with the props its registration injects. */
function renderPage(registration: Registration, options: {
  forms?: Partial<Record<string, FakeForm>>
  mirror?: FakeMirror
} = {}): string {
  const mounted = mount(registration, options)
  const entry = mounted.registrations.find(row => row.options['name'] === 'plugins.bundle.config')
  assert.ok(entry, 'the bundle must register its configuration page')
  const inject = entry.options['inject'] as (() => Record<string, unknown>) | undefined
  assert.ok(inject, 'the page must inject its props')
  const props = inject()
  return renderToStaticMarkup(createElement(entry.component as never, { view: 'page', ...props }))
}

/** The rendered input/select tag carrying one data-field marker. */
function fieldTag(html: string, field: string): string {
  const match = html.match(new RegExp(`<(?:input|select)[^>]*data-field="${field}"[^>]*>`))
  assert.ok(match, `no control rendered for ${field}`)
  return match[0]
}

/** Render one registered slot component with its injected props plus extras. */
function renderSlot(registration: Registration, slot: string, extras: Record<string, unknown>, options: {
  forms?: Partial<Record<string, FakeForm>>
  mirror?: FakeMirror
} = {}): string {
  const mounted = mount(registration, options)
  const entry = mounted.registrations.find(row => row.options['name'] === slot)
  assert.ok(entry, `the bundle must register the ${slot} slot`)
  const inject = entry.options['inject'] as (() => Record<string, unknown>) | undefined
  const props = inject === undefined ? {} : inject()
  return renderToStaticMarkup(createElement(entry.component as never, { ...extras, ...props }))
}

describe('browser bundle', () => {
  it('registers one module under the package name', async () => {
    const registration = await loadBundle()
    assert.equal(registration.id, 'dsh-agentmail')
    assert.equal(typeof registration.factory, 'function')
  })

  it('injects the services the page needs', async () => {
    const registration = await loadBundle()
    const face = registration.factory(() => React)
    assert.deepEqual(face.inject, ['slots', 'locale', 'configForms', 'remote', 'remote.settings'])
  })

  it('registers the page on the bundle slot and reads all four row namespaces', async () => {
    const registration = await loadBundle()
    const mounted = mount(registration)
    assert.deepEqual(mounted.namespaces, ROWS)
    const page = mounted.registrations.find(row => row.options['name'] === 'plugins.bundle.config')
    assert.ok(page)
    assert.equal(page.options['key'], 'dsh-agentmail')
    assert.equal(page.options['locale'], 'plugin.dshAgentmail')
  })

  it('registers the frame-wide key prompt and the post-enable guide', async () => {
    const registration = await loadBundle()
    const mounted = mount(registration)
    const prompt = mounted.registrations.find(row => row.options['name'] === 'shell.overlay')
    assert.ok(prompt, 'the missing-key prompt must register into shell.overlay')
    assert.equal(prompt.options['id'], 'agentmail-key-prompt')
    assert.equal(prompt.options['locale'], 'plugin.dshAgentmail')
    const activation = mounted.registrations.find(row => row.options['name'] === 'plugins.bundle.activation')
    assert.ok(activation, 'the activation guide must register into plugins.bundle.activation')
    assert.equal(activation.options['key'], 'dsh-agentmail')
  })

  it('ships English and Russian dictionaries', async () => {
    const registration = await loadBundle()
    const mounted = mount(registration)
    assert.equal(mounted.dictionaries.length, 1)
    assert.deepEqual(Object.keys(mounted.dictionaries[0] ?? {}).sort(), ['en', 'ru'])
  })
})

describe('settings page rendering', () => {
  it('shows the waiting state and every editable option while no key is set', async () => {
    const registration = await loadBundle()
    const html = renderPage(registration, { mirror: mirror(false) })
    assert.match(html, /statusWaiting/)
    assert.match(html, /apiKey/)
    assert.match(html, /inboxId/)
    assert.match(html, /requireApproval/)
    assert.match(html, /allowedRecipients/)
    assert.match(html, /inboundMode/)
    assert.match(html, /wakeIdle/)
    assert.match(html, /autoCreateInbox/)
  })

  it('shows the configured state once the Host holds a secret', async () => {
    const registration = await loadBundle()
    const html = renderPage(registration, { mirror: mirror(true) })
    assert.match(html, /statusConfigured/)
  })

  it('renders the values the Host serves', async () => {
    const registration = await loadBundle()
    const html = renderPage(registration, {
      forms: {
        'agentmail-tools': form({
          status: 'ready',
          writable: true,
          revision: 3,
          value: { inboxId: 'agent@acme.com', autoCreateInbox: false },
        }),
        'agentmail-approval': form({
          status: 'ready',
          writable: true,
          value: { requireApprovalForSend: false, allowedRecipients: ['@acme.com'] },
        }),
        'agentmail-inbound': form({
          status: 'ready',
          writable: true,
          value: { inbound: { mode: 'poll', wakeIdleAgent: true } },
        }),
      },
    })
    assert.match(html, /value="agent@acme.com"/)
    assert.match(html, /@acme\.com/)
    assert.doesNotMatch(fieldTag(html, 'requireApprovalForSend'), /checked/)
    assert.match(fieldTag(html, 'wakeIdleAgent'), /checked/)
  })

  it('does not snap a saved toggle back to its default', async () => {
    // The form writes policy to the approval row and the transport switch to the
    // inbound row, so reading both from the tools row showed their defaults and
    // the next save overwrote the user's choice.
    const registration = await loadBundle()
    const html = renderPage(registration, {
      forms: {
        'agentmail-tools': form({
          status: 'ready',
          writable: true,
          value: { inboxId: 'dsh@agentmail.to', autoCreateInbox: true },
        }),
        'agentmail-approval': form({
          status: 'ready',
          writable: true,
          value: { requireApprovalForSend: false, allowedRecipients: [] },
        }),
        'agentmail-inbound': form({
          status: 'ready',
          writable: true,
          value: { inbound: { mode: 'websocket', wakeIdleAgent: true } },
        }),
      },
    })
    assert.match(fieldTag(html, 'autoCreateInbox'), /checked/)
    assert.doesNotMatch(fieldTag(html, 'requireApprovalForSend'), /checked/, 'approval off must stay off')
    assert.match(fieldTag(html, 'wakeIdleAgent'), /checked/, 'wake on must stay on')
  })

  it('falls back to the identity row when the approval row is not served', async () => {
    const registration = await loadBundle()
    const html = renderPage(registration, {
      forms: {
        'agentmail-tools': form({ status: 'ready', writable: true, value: { inboxId: 'a@b.c' } }),
        'agentmail-identity': form({
          status: 'ready',
          writable: true,
          value: { requireApprovalForSend: false, allowedRecipients: [] },
        }),
        'agentmail-approval': form({ status: 'unavailable', writable: false }),
        'agentmail-inbound': form({ status: 'unavailable', writable: false }),
      },
    })
    assert.doesNotMatch(fieldTag(html, 'requireApprovalForSend'), /checked/)
    assert.doesNotMatch(fieldTag(html, 'wakeIdleAgent'), /checked/)
  })

  it('explains an inactive plugin instead of rendering a dead form', async () => {
    const registration = await loadBundle()
    const html = renderPage(registration, {
      forms: Object.fromEntries(ROWS.map(ns => [ns, form({ status: 'unavailable', writable: false })])),
    })
    assert.match(html, /unavailable/)
    assert.doesNotMatch(html, /apiKey/)
  })

  it('shows the loading state before the first settings read lands', async () => {
    const registration = await loadBundle()
    const html = renderPage(registration, {
      forms: Object.fromEntries(ROWS.map(ns => [ns, form({ status: 'loading', writable: false })])),
    })
    assert.match(html, /loading/)
  })
})

describe('automatic missing-key prompt', () => {
  it('renders a modal with a hidden key field and a save button while no key is set', async () => {
    const registration = await loadBundle()
    const html = renderSlot(registration, 'shell.overlay', {}, { mirror: mirror(false) })
    assert.match(html, /data-agentmail-prompt/)
    assert.match(html, /type="password"/)
    assert.match(html, /role="dialog"/)
    assert.match(html, /apiKeyHint/)
    assert.match(html, /promptLater/)
  })

  it('disappears as soon as the Host reports the secret as set', async () => {
    const registration = await loadBundle()
    const html = renderSlot(registration, 'shell.overlay', {}, { mirror: mirror(true) })
    assert.doesNotMatch(html, /data-agentmail-prompt/)
  })

  it('stays out of the way while the plugin is not running', async () => {
    const registration = await loadBundle()
    const html = renderSlot(registration, 'shell.overlay', {}, {
      mirror: mirror(false),
      forms: Object.fromEntries(ROWS.map(ns => [ns, form({ status: 'unavailable', writable: false })])),
    })
    assert.doesNotMatch(html, /data-agentmail-prompt/)
  })
})

describe('post-enable guide', () => {
  it('offers the key field right after the bundle is switched on', async () => {
    const registration = await loadBundle()
    const html = renderSlot(registration, 'plugins.bundle.activation', {
      packageName: 'dsh-agentmail',
      onDismiss: () => {},
      onOpenDetails: () => {},
    }, { mirror: mirror(false) })
    assert.match(html, /data-agentmail-activation/)
    assert.match(html, /type="password"/)
    assert.match(html, /activationOpen/)
  })

  it('renders nothing for another bundle or a configured key', async () => {
    const registration = await loadBundle()
    const other = renderSlot(registration, 'plugins.bundle.activation', { packageName: 'other-plugin' }, { mirror: mirror(false) })
    assert.doesNotMatch(other, /data-agentmail-activation/)
    const configured = renderSlot(registration, 'plugins.bundle.activation', { packageName: 'dsh-agentmail' }, { mirror: mirror(true) })
    assert.doesNotMatch(configured, /data-agentmail-activation/)
  })
})

describe('client discovery', () => {
  it('mounts the package itself, which is what makes dsh.client discoverable', async () => {
    // dsh-client-modules resolves a package's browser bundle only from a Loader
    // row whose specifier is a bare package name; a subpath row is classified as
    // "not a client row" and its `dsh.client` half never loads. A bundle made
    // only of `dsh-agentmail/...` rows would therefore show no settings UI.
    const patch = await readFile(new URL('../cordis.patch.yml', import.meta.url), 'utf8')
    assert.match(patch, /^\s*name:\s*dsh-agentmail\s*$/m, 'one row must name the package itself')

    const root = await import('../src/index.js') as { apply?: unknown, inject?: unknown }
    assert.equal(typeof root.apply, 'function', 'the package root must export the plugin apply')
    assert.deepEqual(root.inject, ['tools'], 'the root row registers the tool surface')
  })

  it('declares the browser bundle in the manifest', async () => {
    const manifest = JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')) as {
      exports?: Record<string, string>
      files?: string[]
      dsh?: { client?: { platform?: string, inject?: string[] } }
    }
    assert.equal(manifest.exports?.['./client'], './client.js')
    assert.ok(manifest.files?.includes('client.js'), 'the packed bundle must ship client.js')
    assert.equal(manifest.dsh?.client?.platform, 'web')
    assert.ok(manifest.dsh?.client?.inject?.includes('@deepseek-ai/dsh-client-ui-settings'))
    assert.ok(manifest.dsh?.client?.inject?.includes('@deepseek-ai/dsh-client-ui-plugin-manager'))
  })
})

describe('settings writer', () => {
  /** The writer the bundle's slots inject, for direct unit tests. */
  async function writerFor(options: Parameters<typeof mount>[1] = {}, registered = 0): Promise<{
    writer: { freshRevisions(): Promise<Map<string, number>>, write(ns: string, ops: unknown[], revisions: Map<string, number>): Promise<boolean> }
    writes: { ns: string, ops: unknown[], revision?: number }[]
  }> {
    const registration = await loadBundle()
    const mounted = mount(registration, options)
    const entry = mounted.registrations.find(row => row.options['name'] === 'plugins.bundle.config')
    assert.ok(entry)
    const inject = entry.options['inject'] as () => Record<string, unknown>
    const writer = inject()['writer'] as {
      freshRevisions(): Promise<Map<string, number>>
      write(ns: string, ops: unknown[], revisions: Map<string, number>): Promise<boolean>
    }
    assert.ok(writer, 'the slots must inject the settings writer')
    return { writer, writes: mounted.writes }
  }

  it('reads fresh revisions before writing', async () => {
    const { writer } = await writerFor()
    const revisions = await writer.freshRevisions()
    assert.deepEqual([...revisions.keys()].sort(), [...ROWS].sort())
    assert.equal(revisions.get('agentmail-tools'), 2)
  })

  it('retries once at the refreshed revision after a conflict', async () => {
    let calls = 0
    const { writer, writes } = await writerFor({
      async mutate(ns, _ops, revision) {
        calls += 1
        if (calls === 1) {
          return {
            ok: false,
            error: { message: `settings namespace "${ns}" changed since it was read (expected revision 1, now 2)` },
          }
        }
        return { ok: true, value: { ns, autoGenerate: true, schema: {}, value: {}, applies: 'live', secrets: [], revision: 3 } }
      },
    })
    const accepted = await writer.write('agentmail-tools', [{ op: 'set', path: ['apiKey'], value: 'k' }], new Map([['agentmail-tools', 1]]))
    assert.equal(accepted, true)
    assert.equal(writes.length, 2, 'the stale fence is retried exactly once')
    assert.equal(writes[0]?.revision, 1)
    assert.equal(writes[1]?.revision, 2, 'the retry uses the revision the Host serves now')
  })

  it('reports the Host refusal instead of a generic failure', async () => {
    const { writer } = await writerFor({
      async mutate() {
        return { ok: false, error: { message: 'Configuration field "x" is not volatile' } }
      },
    })
    await assert.rejects(
      () => writer.write('agentmail-tools', [{ op: 'set', path: ['apiKey'], value: 'k' }], new Map([['agentmail-tools', 1]])),
      /Configuration field "x" is not volatile/,
    )
  })

  it('skips a namespace the Host does not serve', async () => {
    const registration = await loadBundle()
    const mounted = mount(registration, {
      forms: Object.fromEntries(ROWS.map(ns => [ns, form({ status: 'unavailable', writable: false })])),
    })
    const entry = mounted.registrations.find(row => row.options['name'] === 'plugins.bundle.config')
    assert.ok(entry)
    const writer = (entry.options['inject'] as () => Record<string, unknown>)()['writer'] as {
      write(ns: string, ops: unknown[], revisions: Map<string, number>): Promise<boolean>
    }
    const accepted = await writer.write('agentmail-tools', [{ op: 'set', path: ['apiKey'], value: 'k' }], new Map())
    assert.equal(accepted, false)
    assert.equal(mounted.writes.length, 0)
  })
})
