/**
 * Shared configuration schema for every `dsh-agentmail` plugin entry point.
 *
 * The fields a person is expected to fill in from the DSH plugin settings card
 * are declared `.volatile()`. That is what makes them visible to the settings
 * service (`ctx.settings`) and writable from a client page: a volatile field is
 * a live reference, so saving the form updates the running plugin without a
 * remount, and the plugin reads the new value through {@link liveSettings}.
 * @module dsh-agentmail/config
 */
import Schema from '@deepseek-ai/schemastery'

/** Inbound delivery strategy. `websocket` falls back to `poll` on its own. */
export type InboundMode = 'websocket' | 'poll' | 'off'

/**
 * The one message every unconfigured surface reports.
 *
 * It names the environment variable the bundle patch reads and the exact place
 * a person can set the key without touching YAML.
 */
export const API_KEY_MISSING =
  'AGENTMAIL_API_KEY is not configured. Open plugin settings in DSH UI and set apiKey.'

/** Resolved plugin configuration. */
export interface Config {
  /** Absent until the key is set in the profile patch or the settings card. */
  apiKey?: string
  baseUrl?: string
  inboxId?: string
  autoCreateInbox: boolean
  readOnly: boolean
  requireApprovalForSend: boolean
  allowedRecipients: string[]
  maxBodyChars: number
  timeoutMs: number
  maxRetries: number
  inbound: {
    mode: InboundMode
    pollIntervalMs: number
    wakeIdleAgent: boolean
    reconnectAttempts: number
    connectionTimeoutSeconds: number
    eventTypes: string[]
  }
  threadSessions: {
    enabled: boolean
    sessionIdPrefix: string
    fallbackSessionId: string
    idleDisposeMs: number
    maxLive: number
    followupSweepMs: number
    /** Default working directory for a new thread session. */
    cwd?: string
    /** Directory holding one folder per project; enables subject routing. */
    projectsRoot?: string
    /** Project folder used when the subject names none. */
    defaultProject?: string
    /** Operator aliases: any subject containing `match` routes to `cwd`. */
    routes?: { match: string; cwd: string }[]
    /** Agent preset a new thread session runs; default is the deployment default. */
    agentPreset?: string
    /** Whether a subject may address an existing session by id. */
    sessionTag: boolean
    /** Addresses allowed to address a session by id; empty means any sender. */
    sessionSenders: string[]
  }
}

/**
 * The schema is cast to the plain {@link Config} shape on purpose.
 *
 * `.volatile()` makes schemastery type the parsed field as `Volatile<T>`, while
 * the plugin always reads those fields through {@link liveSettings} — the cast
 * keeps the plugin's own signatures plain and confines the reference handling
 * to one place.
 */
export const Config: Schema<Config> = Schema.object({
  apiKey: Schema.string().role('secret').volatile()
    .description([
      'AgentMail API key (`am_…`).',
      'It is deliberately optional: the plugin starts without it and waits, so the settings card can supply it.',
      'Leave the field empty to keep the current key.',
    ].join(' ')),
  baseUrl: Schema.string().description('Override the AgentMail API base URL. Rarely needed.'),
  inboxId: Schema.string().volatile()
    .description([
      'Inbox this deployment owns, such as `agent@acme.com`.',
      'Leave it empty to use the first inbox the key can see, or to create one when `autoCreateInbox` is on.',
    ].join(' ')),
  autoCreateInbox: Schema.boolean().default(true).volatile()
    .description('Create an inbox automatically when none is configured and the key can see none.'),
  readOnly: Schema.boolean().default(false)
    .description('Register no send/reply/draft/label tools at all. Strictly stronger than the approval gate.'),
  requireApprovalForSend: Schema.boolean().default(true).volatile()
    .description('Ask for human approval before any send, reply, or draft delivery leaves AgentMail.'),
  allowedRecipients: Schema.array(Schema.string()).default([]).volatile()
    .description('Allowlist of addresses or `@domain.com` suffixes. Empty means no recipient restriction.'),
  maxBodyChars: Schema.number().default(8_000)
    .description('Per-message body budget before truncation. Guards the context window against large mail.'),
  timeoutMs: Schema.number().default(30_000)
    .description('Per-request timeout in milliseconds.'),
  maxRetries: Schema.number().default(2)
    .description('Retries the AgentMail SDK performs for one request.'),

  inbound: Schema.object({
    mode: Schema.union(['websocket', 'poll', 'off'] as const).default('websocket').volatile()
      .description('How inbound mail is watched: `websocket` (falls back to polling), `poll`, or `off`.'),
    pollIntervalMs: Schema.number().default(30_000)
      .description('Interval between inbox polls in `poll` mode, in milliseconds.'),
    wakeIdleAgent: Schema.boolean().default(false).volatile()
      .description([
        'Wake an idle thread session with `followup()` instead of only injecting into a live turn.',
        'Opt-in: waking on inbound mail is an unbounded-cost surface.',
      ].join(' ')),
    reconnectAttempts: Schema.number().default(30)
      .description('WebSocket reconnect attempts before the supervisor falls back to polling.'),
    connectionTimeoutSeconds: Schema.number().default(10)
      .description('WebSocket connection timeout in seconds.'),
    eventTypes: Schema.array(Schema.string()).default(['message.received'])
      .description('AgentMail event types the inbound subscription listens for.'),
  }),

  threadSessions: Schema.object({
    enabled: Schema.boolean().default(true)
      .description('One session per email thread. Disable to route all mail into `fallbackSessionId`.'),
    sessionIdPrefix: Schema.string().default('agentmail-')
      .description('Avoid `:` — the JSONL backend escapes it to ~003A in on-disk session directory names.'),
    fallbackSessionId: Schema.string().default('agentmail-inbox')
      .description('Session that receives mail when per-thread sessions are disabled.'),
    idleDisposeMs: Schema.number().default(15 * 60_000)
      .description('Idle time before a thread session is disposed, in milliseconds.'),
    maxLive: Schema.number().default(50).description('Flood cap. Disposal is non-destructive, so eviction order is irrelevant.'),
    followupSweepMs: Schema.number().default(5 * 60_000)
      .description('Interval between sweeps for due follow-up labels, in milliseconds.'),
    cwd: Schema.string().description([
      'Absolute working directory for a new thread session when the subject names no project.',
      'Defaults to process.cwd().',
    ].join(' ')),
    projectsRoot: Schema.string().description([
      'Absolute directory holding one folder per project, such as `/Users/me/projects`.',
      'Setting it enables subject routing: a new thread session starts in the project its subject names.',
    ].join(' ')),
    defaultProject: Schema.string().description([
      'Project folder under `projectsRoot` used when the subject names no project.',
      'Without it, such mail uses `cwd`.',
    ].join(' ')),
    sessionTag: Schema.boolean().default(true)
      .description([
        'Honour a session id in the subject: `[session:<id>]`, or the bare id, delivers the message',
        'into that existing session instead of creating one for the thread.',
        'Disable it to guarantee that inbound mail can only ever reach mail-created sessions.',
      ].join(' ')),
    sessionSenders: Schema.array(Schema.string()).default([])
      .description([
        'Addresses (or `@domain` suffixes) allowed to address a session by id.',
        'Empty means any sender, which is only safe for an inbox whose mail you control:',
        'whoever can write to the inbox can otherwise steer a session that already has',
        'tools, context, and its own permission preset.',
      ].join(' ')),
    agentPreset: Schema.string().description([
      'Agent preset a new thread session runs, such as `standard`.',
      'Leave it unset to use the deployment default, which is what a person clicking "New Session" gets.',
      'The preset is what supplies file, shell, and search tools inside the session.',
    ].join(' ')),
    routes: Schema.array(Schema.object({
      match: Schema.string().required().description('Case-insensitive text that must appear in the subject.'),
      cwd: Schema.string().required().description('Absolute directory to use for matching mail.'),
    })).description([
      'Operator aliases, checked before subject tags.',
      'Use them when a project must be addressed by another name, or lives outside `projectsRoot`.',
    ].join(' ')),
  }),
}) as unknown as Schema<Config>

/**
 * Whether any changed config path starts with one of the watched top-level keys.
 *
 * `loader/volatile-update` reports concrete paths such as `['apiKey']` or
 * `['inbound', 'mode']`, so a watcher names the root it cares about.
 * @param paths - changed paths reported by the loader.
 * @param keys - top-level config keys to match.
 * @returns whether the change touches one of them.
 */
export function pathsTouch(
  paths: readonly (readonly string[])[],
  keys: readonly string[],
): boolean {
  return paths.some(path => path.length > 0 && keys.includes(path[0] as string))
}

/**
 * A configuration value that may be a live `Volatile` reference.
 *
 * Schemastery turns a `.volatile()` field into a reference even for a plain
 * schema parse, while a hand-built test object carries the value itself, so
 * every read goes through {@link current}.
 */
export type Live<T> = T | { get(): T }

/**
 * Read the current value of a possibly-volatile field.
 * @param value - a plain value, a live reference, or undefined.
 * @returns the value at read time, or undefined when absent.
 */
export function current<T>(value: Live<T> | undefined): T | undefined {
  if (value !== undefined && typeof value === 'object' && value !== null) {
    const get: unknown = (value as { get?: unknown }).get
    if (typeof get === 'function') return (get as () => T).call(value)
  }
  return value as T | undefined
}

/** Live view of the fields a person edits from the settings card. */
export interface LiveSettings {
  /** The API key, or an empty string while it is not configured. */
  apiKey(): string
  /** Whether anything can reach AgentMail yet. */
  configured(): boolean
  /** Configured inbox id, when one is set. */
  inboxId(): string | undefined
  /** Whether an absent inbox may be created. */
  autoCreateInbox(): boolean
  /** Whether outbound mail needs human approval. */
  requireApprovalForSend(): boolean
  /** Recipient allowlist; empty means unrestricted. */
  allowedRecipients(): readonly string[]
  /** Current inbound mode. */
  inboundMode(): InboundMode
  /** Whether inbound mail may wake an idle session. */
  wakeIdleAgent(): boolean
}

/**
 * Project a config onto the fields that may change while the plugin runs.
 *
 * Defaults mirror the schema, so a partially built configuration behaves like
 * a parsed one.
 * @param config - validated plugin configuration.
 * @returns accessors that read the value current at call time.
 */
export function liveSettings(config: Config): LiveSettings {
  const inboxId = (): string | undefined => {
    const value = current(config.inboxId)
    return value === undefined || value.length === 0 ? undefined : value
  }
  return {
    apiKey() {
      const value = current(config.apiKey)
      return value === undefined ? '' : value.trim()
    },
    configured() {
      return this.apiKey().length > 0
    },
    inboxId,
    autoCreateInbox() {
      return current(config.autoCreateInbox) ?? true
    },
    requireApprovalForSend() {
      return current(config.requireApprovalForSend) ?? true
    },
    allowedRecipients() {
      return current(config.allowedRecipients) ?? []
    },
    inboundMode() {
      return current(config.inbound.mode) ?? 'websocket'
    },
    wakeIdleAgent() {
      return current(config.inbound.wakeIdleAgent) ?? false
    },
  }
}
