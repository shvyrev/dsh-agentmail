/**
 * What a Session created by inbound mail needs in order to be a first-class
 * DSH Session, rather than only a place where messages land.
 *
 * A programmatic `ctx.agents.create()` gives an Agent the deployment default
 * model and nothing else. Everything a person sees in the Web UI — the tools
 * that come with an Agent preset, the Session's place in its Workspace, its
 * name in the sidebar — is supplied by the caller that creates the Session:
 *
 * - `dsh-api-session-controller` (a person clicking "New Session") resolves a
 *   preset, mounts it inside `setup`, records it in the Session header, then
 *   attaches the Session to a Workspace and lets the title service name it;
 * - `dsh-schedule` (a timer creating a Session) does the same three things
 *   explicitly in `createAgent`/`joinWorkspace`/`nameSession`.
 *
 * A thread session that skips them looks broken in a way that is hard to guess
 * from the transcript: the agent has only the globally mounted tools (email,
 * directory helper), so it cannot read or write the project it was routed to,
 * it appears under "Ungrouped", and it has no title. The three helpers below
 * mirror the Host's own recipe, and each one degrades to a logged warning
 * instead of dropping the mail.
 * @module dsh-agentmail/compose
 */
import { installModelSelection, type Agent, type AgentSetup } from '@deepseek-ai/dsh-agent'
import type { Context } from '@deepseek-ai/cordis'
import type { Session } from '@deepseek-ai/dsh-session'

/** The preset roster, reduced to the two calls composition makes. */
interface PresetRegistry {
  /** Resolve an identity, or the deployment default when absent. */
  resolve(id?: string): Promise<{ id: string }>
  /** Compose the preset into an unpublished Agent scope. */
  mount(ctx: Context, id?: string): Promise<unknown>
}

/** The title service, reduced to the calls a creator makes. */
interface SessionTitles {
  /** The committed title, or undefined while the Session has none. */
  get(session: Session): unknown
  /** Commit a title for this Session. */
  rename(session: Session, title: string): unknown
}

/** One Workspace record, reduced to membership. */
interface WorkspaceHandle {
  attachSession(id: string): Promise<void>
}

/** The Workspace registry, reduced to lookup by directory. */
interface WorkspaceRegistry {
  resolveByPath(path: string): Promise<WorkspaceHandle | undefined>
}

/**
 * Read an optional Cordis service without declaring a hard dependency.
 *
 * A plugin that declared `agentPresets`, `sessionTitle`, or `workspaceRegistry`
 * in `inject` would never activate in a composition that mounts none of them —
 * and inbound mail must not depend on the Web UI being present.
 * @param ctx - plugin context.
 * @param name - service name.
 * @returns the service, or undefined when the composition has none.
 */
function optional<T>(ctx: Context, name: string): T | undefined {
  const get = (ctx as unknown as { get?: (service: string) => unknown }).get
  if (typeof get !== 'function') return undefined
  return get.call(ctx, name) as T | undefined
}

/** Non-fatal diagnostics for a partially composed Session. */
function warn(ctx: Context, message: string): void {
  ctx.logger?.warn?.(`[dsh-agentmail] ${message}`)
}

/**
 * Resolve a preset id, falling back to the deployment default.
 *
 * A resumed Session may record a preset that a later profile edit removed; that
 * must not be a reason to lose the mail, so the default is tried second.
 * @param presets - the preset roster.
 * @param wanted - recorded or requested identity, or undefined for the default.
 * @returns the id that exists, or undefined when even the default does not.
 */
async function presetId(presets: PresetRegistry, wanted: string | undefined): Promise<string | undefined> {
  for (const attempt of wanted === undefined ? [undefined] : [wanted, undefined]) {
    try {
      return (await presets.resolve(attempt)).id
    } catch {
      // Try the deployment default before giving up.
    }
  }
  return undefined
}

/** The composition of a Session an inbound email is about to create. */
export interface Composition {
  /** Preset recorded in the new Session header, when one was mounted. */
  agentPreset?: string
  /** Setup callback handed to `agents.create()`; always installs model selection. */
  setup: AgentSetup
}

/**
 * Compose a NEW thread session the way the Web UI composes one.
 * @param ctx - plugin context.
 * @param preferred - explicitly configured preset, or undefined for the default.
 * @returns preset id (for the Session header) and its setup callback.
 */
export async function creationComposition(ctx: Context, preferred?: string): Promise<Composition> {
  const presets = optional<PresetRegistry>(ctx, 'agentPresets')
  const withModel = (agentCtx: Context): void => { installModelSelection(agentCtx) }
  if (presets === undefined) return { setup: withModel }

  const id = await presetId(presets, preferred)
  if (id === undefined) {
    warn(ctx, 'no Agent preset could be resolved; thread sessions get only globally mounted tools')
    return { setup: withModel }
  }
  return {
    agentPreset: id,
    setup: async (agentCtx) => {
      withModel(agentCtx)
      try {
        await presets.mount(agentCtx, id)
      } catch (error) {
        warn(ctx, `preset "${id}" did not mount: ${String(error)}`)
      }
    },
  }
}

/**
 * Setup for RESUMING a stored thread session.
 *
 * The preset lives in the Session header, and only the loaded Session knows it,
 * so the id is read inside the callback rather than before it. A Session
 * created before this plugin composed presets has no recorded id and picks up
 * the deployment default — which is how an old thread session gains its tools.
 * @param ctx - plugin context.
 * @returns the setup callback, or undefined in a preset-free composition.
 */
export function resumeSetup(ctx: Context): AgentSetup | undefined {
  const presets = optional<PresetRegistry>(ctx, 'agentPresets')
  if (presets === undefined) return undefined
  return async (agentCtx, agent) => {
    installModelSelection(agentCtx)
    const id = await presetId(presets, agent.session.header.agentPreset)
    if (id === undefined) return
    try {
      await presets.mount(agentCtx, id)
    } catch (error) {
      warn(ctx, `preset "${id}" did not mount on resume: ${String(error)}`)
    }
  }
}

/**
 * Attach a created Session to the Workspace registered at its directory.
 *
 * Workspace membership is a record written by the creator, not a function of
 * the Session's cwd: without this call a routed Session shows under
 * "Ungrouped" even though its directory is exactly a Workspace path.
 * @param ctx - plugin context.
 * @param sessionId - the created Session.
 * @param cwd - its working directory.
 */
export async function joinWorkspace(ctx: Context, sessionId: string, cwd: string | undefined): Promise<void> {
  const registry = optional<WorkspaceRegistry>(ctx, 'workspaceRegistry')
  if (registry === undefined || cwd === undefined) return
  try {
    const workspace = await registry.resolveByPath(cwd)
    await workspace?.attachSession(sessionId)
  } catch (error) {
    warn(ctx, `session ${sessionId} did not join the Workspace at ${cwd}: ${String(error)}`)
  }
}

/**
 * Name a created Session from its thread subject.
 *
 * Mail sessions never get the automatic title pass: it keys on the first
 * human prompt, and an inbound email is not one. Without this a routed Session
 * greets the person as "Untitled".
 * @param ctx - plugin context.
 * @param agent - the created Agent.
 * @param title - proposed title; ignored when empty or already set.
 */
export function nameSession(ctx: Context, agent: Agent, title: string | undefined): void {
  if (title === undefined || title.length === 0) return
  const titles = optional<SessionTitles>(ctx, 'sessionTitle')
  if (titles === undefined || titles.get(agent.session) !== undefined) return
  try {
    titles.rename(agent.session, title)
  } catch (error) {
    warn(ctx, `session ${agent.id} was not named: ${String(error)}`)
  }
}
