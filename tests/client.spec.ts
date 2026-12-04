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
  }
}

/** Apply the bundle against a stub Context and capture what it registered. */
function mount(registration: Registration, options: {
  forms?: Partial<Record<string, FakeForm>>
  mirror?: FakeMirror
} = {}): {
  ctx: FakeContext
  namespaces: string[]
  registrations: { options: Record<string, unknown>, component: unknown }[]
  dictionaries: Record<string, unknown>[]
} {
  const namespaces: string[] = []
  const registrations: { options: Record<string, unknown>, component: unknown }[] = []
  const dictionaries: Record<string, unknown>[] = []
  const shared = mirror(true)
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
  }
  registration.factory(name => {
    assert.equal(name, 'react')
    return React
  }).apply(ctx)
  return { ctx, namespaces, registrations, dictionaries }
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

describe('browser bundle', () => {
  it('registers one module under the package name', async () => {
    const registration = await loadBundle()
    assert.equal(registration.id, 'dsh-agentmail')
    assert.equal(typeof registration.factory, 'function')
  })

  it('injects the services the page needs', async () => {
    const registration = await loadBundle()
    const face = registration.factory(() => React)
    assert.deepEqual(face.inject, ['slots', 'locale', 'configForms'])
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
          value: {
            inboxId: 'agent@acme.com',
            autoCreateInbox: false,
            requireApprovalForSend: false,
            allowedRecipients: ['@acme.com'],
            inbound: { mode: 'poll', wakeIdleAgent: true },
          },
        }),
      },
    })
    assert.match(html, /value="agent@acme.com"/)
    assert.match(html, /@acme\.com/)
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
