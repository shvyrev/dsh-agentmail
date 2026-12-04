/**
 * The inbound driver: real mail arriving turns into agent context.
 *
 * This is the capability the MCP path cannot offer, and the reason this plugin
 * exists as native code rather than a YAML snippet.
 *
 * The API key, the inbox, and the inbound mode are volatile settings, so the
 * plugin activates with none of them: it logs that it is waiting, registers its
 * timers, and starts (or restarts) the transport the moment the settings card
 * supplies a key — no application restart, no YAML edit.
 * @module dsh-agentmail/inbound
 */
import type { Context } from '@deepseek-ai/cordis'
// Type-only: loads the `loader/volatile-update` event this entry listens to.
import type {} from '@deepseek-ai/cordis-plugin-loader'
import type { Agent, AgentHandle, AgentOptions } from '@deepseek-ai/dsh-agent'
import { createUserMessage } from '@deepseek-ai/dsh-llm'
import { SessionId } from '@deepseek-ai/dsh-session'
import {
  createRuntime, requestOptions, threadIdOf, toRenderable, type RawMessage, type Runtime,
} from './client.js'
import { Config, pathsTouch, type LiveSettings } from './config.js'
import { sweepFollowups } from './followup.js'
import { EVENT_TYPE, FAILURE_EVENTS, FRAME } from './naming.js'
import { creationComposition, joinWorkspace, nameSession, resumeSetup } from './compose.js'
import { renderFailureNotice, renderInboundNotice, renderThread } from './render.js'
import { resolveRoute, senderAllowed, sessionFromSubject } from './routing.js'
import { superviseSocket, type SupervisedSocket } from './socket.js'
import { ThreadSessionRouter, type InjectableAgent, type OwnedAgent, type SessionPort } from './threads.js'

// DSH ≥ 0.2 has no shared `plugin` message source: a producer declares its own
// kind through the merge-extensible source map. Declaring `agentmail` here also
// gives the inbound, follow-up, and seed messages a source the Host/UI can name.
declare module '@deepseek-ai/dsh-llm' {
  interface MessageSourceMap {
    /** Inbound mail, follow-up notices, and thread seeds injected by dsh-agentmail. */
    agentmail: { kind: 'agentmail' }
  }
}

/** The single source every message this plugin injects carries. */
const SOURCE = { kind: 'agentmail' } as const

/** Config roots whose change requires the inbound transport to be rebuilt. */
const TRANSPORT_PATHS = ['apiKey', 'inboxId', 'autoCreateInbox', 'inbound'] as const

export const name = 'agentmail-inbound'
export const inject = ['agents']
export { Config }

/** What the inbound driver should do for the configuration it sees right now. */
export type TransportPlan = 'off' | 'waiting' | 'websocket' | 'poll'

/**
 * Decide the inbound transport from live settings.
 *
 * Pure on purpose: the decision is the part that a missing API key changes, and
 * a test can assert every combination without opening a socket.
 * @param settings - live settings view.
 * @returns whether to stay off, wait for a key, or which transport to run.
 */
export function transportPlan(settings: LiveSettings): TransportPlan {
  const mode = settings.inboundMode()
  if (mode === 'off') return 'off'
  if (!settings.configured()) return 'waiting'
  return mode === 'websocket' ? 'websocket' : 'poll'
}

/**
 * Wire inbound mail into the agent registry.
 * @param ctx - plugin context.
 * @param config - validated configuration.
 */
export function apply(ctx: Context, config: Config): void {
  const runtime = createRuntime(config)
  const settings = runtime.settings
  const onError = (error: unknown, where: string): void => {
    ctx.logger?.warn?.(`[dsh-agentmail] ${where}: ${String(error)}`)
  }

  const router = new ThreadSessionRouter({
    config,
    sessions: sessionPort(ctx, config),
    seedThread: threadId => seedThread(runtime, threadId),
    onError,
  })
  ctx.effect(() => () => { void router.dispose() })

  const deliverMessage = async (raw: RawMessage): Promise<void> => {
    const threadId = raw.threadId ?? raw.thread_id
    if (threadId === undefined) return
    const message = toRenderable(raw)
    const text = renderInboundNotice(message, config.maxBodyChars)
    const wake = settings.wakeIdleAgent()

    // Routing is decided from the ONE thing the sender controls, and it only
    // matters for a thread that has no session yet: a resumed session keeps the
    // working directory recorded in its header, so a thread stays in its project.
    //
    // A session id in the subject outranks any project rule, but it is also the
    // one way mail can steer a conversation that already has tools, permissions,
    // and context — so the deployment can restrict who may do it.
    const addressed = sessionFromSubject(message.subject, config.threadSessions.sessionTag)
    const permitted = addressed === undefined
      || senderAllowed(message.from, config.threadSessions.sessionSenders)
    let route = resolveRoute(message.subject, config, undefined, { allowSession: permitted })
    if (addressed !== undefined && !permitted) {
      route = {
        ...route,
        session: undefined,
        note: `The subject addressed session "${addressed}", but ${message.from ?? 'this sender'} may not address sessions by id (threadSessions.sessionSenders). This message went to the thread's own session.`,
      }
    }

    const addressedText = route.session === undefined
      ? text
      : `This message was addressed to your session by id, not to a project.\n\n${text}`

    let delivery = await router.deliver(threadId, addressedText, wake, route)
    if (delivery === undefined && route.session !== undefined) {
      // A typo, or an id copied from another machine. Say so inside the thread's
      // own session rather than minting an empty conversation under that name.
      const miss = `Routing note: the subject addressed session "${route.session}", which does not exist on this deployment. This message went to the thread's own session instead.\n\n`
      route = { ...route, session: undefined, match: 'none' }
      delivery = await router.deliver(threadId, miss + text, wake, route)
    }
    if (delivery?.branch === 'created' && route.cwd !== undefined) {
      ctx.logger?.info?.(`[dsh-agentmail] thread ${threadId} → ${route.cwd} (${route.match})`)
    }
    if (delivery !== undefined && route.title !== undefined) {
      const agent = ctx.agents.get(SessionId(delivery.sessionId))
      if (agent !== undefined) nameSession(ctx, agent, route.title)
    }
  }

  let lastSeen: Date | undefined

  /** Bounded set of processed message ids; backfill overlaps the live stream. */
  const processed = new Set<string>()
  const alreadyProcessed = (messageId: string | undefined): boolean => {
    if (messageId === undefined) return false
    if (processed.has(messageId)) return true
    processed.add(messageId)
    // Cheap FIFO trim: identity matters only across a reconnect window.
    if (processed.size > 500) processed.delete(processed.values().next().value as string)
    return false
  }

  const handleEvent = (payload: unknown): void => {
    if (typeof payload !== 'object' || payload === null) return
    const event = payload as { type?: string; eventType?: string; message?: RawMessage }
    if (event.type === FRAME.subscribed) return

    // The discriminant is `eventType`, not `type` — `type` is always 'event'.
    const kind = event.eventType
    if (kind === undefined) return

    if (kind === EVENT_TYPE.messageReceived) {
      const raw = event.message
      if (raw === undefined) return
      if (alreadyProcessed(raw.messageId ?? raw.message_id)) return
      lastSeen = toDate(raw.timestamp) ?? lastSeen
      void deliverMessage(raw).catch(error => { onError(error, 'deliver inbound') })
      return
    }

    if (FAILURE_EVENTS.includes(kind)) {
      // A bounce means an earlier send did NOT arrive. Telling the thread's own
      // session is the whole value: otherwise the agent assumes success.
      const threadId = threadIdOf(event)
      if (threadId === undefined) return
      const notice = renderFailureNotice(kind, event.message ? toRenderable(event.message) : undefined)
      void router.deliver(threadId, notice, false).catch(error => { onError(error, 'deliver failure') })
    }
  }

  const backfill = async (): Promise<void> => {
    if (lastSeen === undefined) return
    try {
      const inboxId = await runtime.inboxId()
      const response = await runtime.client.inboxes.messages.list(inboxId, {
        limit: 50,
        after: lastSeen,
      }, requestOptions(config))
      for (const message of response.messages ?? []) {
        await deliverMessage(message as RawMessage)
      }
    } catch (error) {
      onError(error, 'backfill')
    }
  }

  /** The running inbound transport, or undefined while none should run. */
  let transport: (() => void) | undefined
  /** Whether the "waiting for apiKey" notice was already logged. */
  let waitingAnnounced = false

  const stopTransport = (): void => {
    transport?.()
    transport = undefined
  }

  /**
   * Start the transport the CURRENT configuration asks for.
   *
   * Called at activation and again after every volatile config change, so a key
   * saved from the settings card opens the subscription in place.
   */
  const startTransport = (): void => {
    stopTransport()
    const plan = transportPlan(settings)
    if (plan === 'off') {
      waitingAnnounced = false
      return
    }
    if (plan === 'waiting') {
      if (!waitingAnnounced) {
        waitingAnnounced = true
        ctx.logger?.info?.(
          '[dsh-agentmail] waiting for apiKey: open the dsh-agentmail plugin settings card in DSH'
          + ' (Plugins → dsh-agentmail → Settings) and set apiKey. Inbound mail starts by itself once it is saved.',
        )
      }
      return
    }
    waitingAnnounced = false
    transport = plan === 'websocket'
      ? startSocket(runtime, config, handleEvent, backfill, onError)
      : startPolling(runtime, config, deliverMessage, onError)
  }

  startTransport()
  ctx.effect(() => () => { stopTransport() })
  ctx.on('loader/volatile-update', (paths) => {
    if (pathsTouch(paths, TRANSPORT_PATHS)) startTransport()
  })

  startIdleSweep(ctx, config, router, onError)
  startFollowupSweep(ctx, runtime, config, router, onError)
}

/**
 * Run `fn` on an interval for the plugin's lifetime.
 *
 * Cordis Context exposes no timer API; `ctx.effect` with an explicit disposer
 * is the documented pattern, and it unregisters on unload and HMR for free.
 */
function every(ctx: Context, ms: number, fn: () => void): void {
  ctx.effect(() => {
    const timer = setInterval(fn, ms)
    return () => { clearInterval(timer) }
  })
}

/**
 * A session-persistence backend, reduced to the one call this plugin makes.
 *
 * DSH 0.2 exposes per-session `stat()` (undefined for an absent id). `list()`
 * now returns snapshots whose session id lives at `snapshot.header.id`; probing
 * the snapshot's top-level `id` silently reported every persisted session as
 * missing, so every inbound message rebuilt its thread from the API instead of
 * resuming the stored reasoning trail.
 */
export interface PersistenceProbe {
  stat(id: SessionId): Promise<unknown>
}

/**
 * Probe a persisted session through the backend's per-session `stat()`.
 *
 * Absent, erroring, or unconfigured persistence all mean "no stored session";
 * the caller then rebuilds the thread from AgentMail instead of resuming it.
 * @param persistence - the optional persistence service.
 * @param sessionId - thread-derived session id.
 * @returns whether a stored session with that exact id exists.
 */
export async function sessionExists(
  persistence: PersistenceProbe | undefined,
  sessionId: string,
): Promise<boolean> {
  if (persistence === undefined) return false
  try {
    return await persistence.stat(SessionId(sessionId)) !== undefined
  } catch {
    return false
  }
}

/**
 * Resolve an OPTIONAL service without stalling the plugin that wants it.
 *
 * Cordis has no optional `inject`: every declared dependency is awaited, and
 * reading an undeclared `ctx.<service>` throws rather than yielding undefined.
 * `ctx.inject()` starts a nested fiber that runs only once the service exists,
 * so the reference stays undefined forever in a composition without it.
 * @param ctx - plugin context.
 * @returns a holder whose `current` is set once the service is available.
 */
function optionalPersistence(ctx: Context): { current: PersistenceProbe | undefined } {
  const ref: { current: PersistenceProbe | undefined } = { current: undefined }
  ctx.inject(['sessionPersistence'], scoped => {
    ref.current = (scoped as unknown as { sessionPersistence: PersistenceProbe }).sessionPersistence
  })
  return ref
}

/** The subset of the deployment default-model service this plugin consults. */
interface DefaultModelService {
  currentSelection(): {
    provider?: string
    model?: string
    reasoningEffort?: AgentOptions['reasoningEffort']
  }
}

/**
 * The route a thread session should start on.
 *
 * A session created through `ctx.agents` gets NO model on its own: the launcher
 * and the HTTP entry points resolve one from `agentDefaultModel`, and a
 * programmatic create that skips it fails its first turn with "has no
 * provider/model". Thread sessions must therefore ask the same service, and any
 * composition without it simply keeps its previous behaviour.
 * @param ctx - plugin context that may carry the default-model service.
 * @returns the agent options to pass to create/resume, or undefined.
 */
export function threadAgentOptions(ctx: Context): AgentOptions | undefined {
  const get = (ctx as unknown as { get?: (name: string) => unknown }).get
  if (typeof get !== 'function') return undefined
  const defaults = get.call(ctx, 'agentDefaultModel') as DefaultModelService | undefined
  if (defaults === undefined) return undefined
  const selection = defaults.currentSelection()
  if (selection.provider === undefined || selection.model === undefined) return undefined
  return {
    provider: selection.provider,
    model: selection.model,
    ...(selection.reasoningEffort === undefined ? {} : { reasoningEffort: selection.reasoningEffort }),
  }
}

/** Adapt `ctx.agents` (plus optional persistence) to the router's narrow port. */
function sessionPort(ctx: Context, config: Config): SessionPort {
  const persistenceRef = optionalPersistence(ctx)
  const wrap = (agent: Agent): InjectableAgent => ({
    inject(text) {
      agent.inject(message(text))
    },
    followup(text) {
      agent.followup(message(text))
    },
  })

  const message = (text: string): ReturnType<typeof createUserMessage> => createUserMessage({
    content: [{ type: 'text', text }],
    source: SOURCE,
  })

  return {
    get(sessionId) {
      const agent = ctx.agents.get(SessionId(sessionId))
      return agent === undefined ? undefined : wrap(agent)
    },
    async exists(sessionId) {
      // `resume()` rejects for a missing session the same way it rejects for a
      // real I/O error, and conflating those would silently start a blank
      // session and lose the thread's history — so probe first.
      //
      // `sessionPersistence` stays out of this plugin's top-level `inject`:
      // requiring it would stall inbound mail entirely where persistence is not
      // configured. It cannot simply be read off `ctx` either — Cordis throws
      // "cannot get property X without inject" rather than returning undefined —
      // so {@link persistenceRef} resolves it through a nested fiber that only
      // runs if the service exists. Absent, every thread rebuilds from the API:
      // that costs the reasoning trail, never correctness.
      // `stat` answers existence directly and reads no event log; `list`
      // would allocate one snapshot per stored session on every inbound
      // message.
      return sessionExists(persistenceRef.current, sessionId)
    },
    async create(sessionId, options) {
      const agentOptions = threadAgentOptions(ctx)
      // A bare `agents.create()` yields an Agent with the default model and no
      // preset, and the preset is what supplies file/shell/search tools. Compose
      // it the way the Web UI does, record it in the header, and give the
      // Session its Workspace and name — otherwise a routed session is a
      // well-placed agent that cannot touch its own project.
      const composition = await creationComposition(ctx, config.threadSessions.agentPreset)
      const cwd = options?.cwd ?? config.threadSessions.cwd ?? process.cwd()
      const handle = await ctx.agents.create({
        sessionId: SessionId(sessionId),
        meta: {
          // `cwd` is durable session metadata: DSH buckets the session log by
          // it, and AGENTS.md discovery, the file sandbox and the
          // working-directory prompt section all read it.
          cwd,
          ...(composition.agentPreset === undefined ? {} : { agentPreset: composition.agentPreset }),
        },
        ...(agentOptions === undefined ? {} : { agentOptions }),
        setup: composition.setup,
      })
      await joinWorkspace(ctx, sessionId, cwd)
      nameSession(ctx, handle.agent, options?.title)
      return toOwned(handle, wrap)
    },
    async resume(sessionId) {
      const agentOptions = threadAgentOptions(ctx)
      const setup = resumeSetup(ctx)
      const handle = await ctx.agents.resume({
        resumeSessionId: SessionId(sessionId),
        ...(agentOptions === undefined ? {} : { agentOptions }),
        ...(setup === undefined ? {} : { setup }),
      })
      // Repair placements written by an older version of this plugin: a mail
      // Session that predates preset composition has no Workspace membership
      // either, and both are idempotent.
      await joinWorkspace(ctx, sessionId, handle.agent.session.header.cwd)
      return toOwned(handle, wrap)
    },
  }
}

function toOwned(
  handle: AgentHandle,
  wrap: (agent: Agent) => InjectableAgent,
): OwnedAgent {
  return {
    agent: wrap(handle.agent),
    dispose: () => handle.dispose(),
  }
}

/**
 * Open and supervise the WebSocket.
 * @returns a disposer that stops the supervisor.
 */
function startSocket(
  runtime: Runtime,
  config: Config,
  onMessage: (payload: unknown) => void,
  backfill: () => Promise<void>,
  onError: (error: unknown, where: string) => void,
): () => void {
  const supervisor = superviseSocket({
    async connect() {
      const socket = await runtime.client.websockets.connect({
        reconnectAttempts: config.inbound.reconnectAttempts,
        connectionTimeoutInSeconds: config.inbound.connectionTimeoutSeconds,
      })
      return socket as unknown as SupervisedSocket
    },
    onOpen(socket) {
      void runtime.inboxId().then(inboxId => {
        // sendSubscribe throws unless the socket is OPEN, and 'open' fires
        // again after every SDK-internal reconnect — so subscription and
        // backfill both belong here.
        ;(socket as unknown as {
          sendSubscribe(message: { type: 'subscribe', inboxIds: string[], eventTypes: string[] }): void
        }).sendSubscribe({
          type: 'subscribe',
          inboxIds: [inboxId],
          eventTypes: config.inbound.eventTypes,
        })
        void backfill()
      }).catch(error => { onError(error, 'subscribe') })
    },
    onMessage,
    onError,
    onReplace: reason => { onError(new Error(reason), 'replacing socket') },
  })
  return () => { supervisor.stop() }
}

/**
 * Poll for new mail where a WebSocket is unavailable.
 * @returns a disposer that stops the polling timer.
 */
function startPolling(
  runtime: Runtime,
  config: Config,
  deliver: (raw: RawMessage) => Promise<void>,
  onError: (error: unknown, where: string) => void,
): () => void {
  let after: Date | undefined
  const timer = setInterval(() => {
    void (async () => {
      try {
        const inboxId = await runtime.inboxId()
        const response = await runtime.client.inboxes.messages.list(inboxId, {
          limit: 50,
          ...(after === undefined ? {} : { after }),
        }, requestOptions(config))
        for (const message of response.messages ?? []) {
          const raw = message as RawMessage
          const at = toDate(raw.timestamp)
          if (at !== undefined && (after === undefined || at > after)) after = at
          await deliver(raw)
        }
      } catch (error) {
        onError(error, 'poll')
      }
    })()
  }, config.inbound.pollIntervalMs)
  return () => { clearInterval(timer) }
}

/** Dispose thread sessions that have gone idle. */
function startIdleSweep(
  ctx: Context,
  config: Config,
  router: ThreadSessionRouter,
  onError: (error: unknown, where: string) => void,
): void {
  const interval = Math.max(60_000, Math.floor(config.threadSessions.idleDisposeMs / 2))
  every(ctx, interval, () => {
    void router.disposeIdle().catch(error => { onError(error, 'idle sweep') })
  })
}

/** Revive threads whose follow-up label has come due. */
function startFollowupSweep(
  ctx: Context,
  runtime: Runtime,
  config: Config,
  router: ThreadSessionRouter,
  onError: (error: unknown, where: string) => void,
): void {
  const settings = runtime.settings
  every(ctx, config.threadSessions.followupSweepMs, () => {
    // Nothing to sweep while the integration is off or no key is configured;
    // both can change while the plugin runs.
    if (config.readOnly || settings.inboundMode() === 'off' || !settings.configured()) return
    void sweepFollowups({ runtime, router, onError })
  })
}

/** Coerce a wire timestamp to a Date, tolerating both string and Date forms. */
function toDate(value: string | Date | undefined): Date | undefined {
  if (value === undefined) return undefined
  const date = typeof value === 'string' ? new Date(value) : value
  return Number.isNaN(date.getTime()) ? undefined : date
}

/** Fetch a whole thread as seed text for a brand-new session. */
async function seedThread(runtime: Runtime, threadId: string): Promise<string> {
  const inboxId = await runtime.inboxId()
  const thread = await runtime.client.inboxes.threads.get(
    inboxId, threadId, requestOptions(runtime.config),
  )
  const messages = (thread.messages ?? []).map(message => toRenderable(message as RawMessage))
  if (messages.length === 0) return ''
  return [
    'You are now handling one email thread. Its history follows.',
    renderThread(thread.subject, threadId, messages, runtime.config.maxBodyChars),
  ].join('\n\n')
}
