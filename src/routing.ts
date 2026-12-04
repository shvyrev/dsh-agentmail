/**
 * Which project an inbound email belongs to.
 *
 * A thread session is created once, on the first message of a thread, and its
 * working directory is durable: DSH records it in the session header, derives
 * the project bucket of the session log from it, and every project-scoped
 * service — `AGENTS.md` discovery, the file sandbox, the working-directory
 * prompt section — reads it. Getting this wrong does not fail loudly: the
 * session simply starts somewhere else, without the project's instructions.
 *
 * So routing is decided here, once, from the one thing the sender controls:
 * the subject line. Three ways to name a project, in priority order:
 *
 * 1. an explicit `routes` entry — an operator alias such as "invoices";
 * 2. a bracketed tag, `[dsh-mail-demo]`, or the bare project name as a word
 *    anywhere in the subject;
 * 3. nothing — fall back to the configured default directory, and say so.
 *
 * `index.ts` in a project folder is not special: only directories that really
 * exist under `projectsRoot` (or an explicit route) are ever used, so a typo
 * cannot create a session in a phantom project.
 * @module dsh-agentmail/routing
 */
import { readdirSync, statSync } from 'node:fs'
import { isAbsolute, resolve, sep } from 'node:path'
import type { Config } from './config.js'

/** How the working directory was chosen. */
export type RouteMatch =
  /** An explicit `threadSessions.routes` entry matched the subject. */
  | 'route'
  /** A bracketed `[project]` tag named a project that exists. */
  | 'tag'
  /** The bare project name appeared as a word in the subject. */
  | 'word'
  /** `threadSessions.defaultProject` resolved — nothing in the subject did. */
  | 'default'
  /** The subject addressed an existing session by id. */
  | 'session'
  /** Nothing named a project, so `threadSessions.cwd` applies. */
  | 'none'

/** The routing decision for one inbound email. */
export interface Route {
  /** Absolute working directory for a new thread session, when one was found. */
  cwd?: string
  /** Project folder name, relative to `projectsRoot`. */
  project?: string
  /** Existing session the subject addressed, when it addressed one. */
  session?: string
  /** What the subject asked for, when it asked for something unresolvable. */
  requested?: string
  /** Proposed Session title, derived from the subject. */
  title?: string
  match: RouteMatch
  /** Model-facing explanation of the outcome; absent when nothing surprising happened. */
  note?: string
}

/** Filesystem access the resolver needs, injected so tests need no disk. */
export interface RouteDeps {
  /** Whether a path is an existing directory. */
  isDirectory(path: string): boolean
  /** Directory names under a root, unsorted. */
  listProjects(root: string): string[]
}

/** Default dependency implementation, over the real filesystem. */
export const nodeRouteDeps: RouteDeps = {
  isDirectory(path) {
    try {
      return statSync(path).isDirectory()
    } catch {
      return false
    }
  },
  listProjects(root) {
    try {
      return readdirSync(root, { withFileTypes: true })
        .filter(entry => entry.isDirectory() && !entry.name.startsWith('.'))
        .map(entry => entry.name)
    } catch {
      return []
    }
  },
}

/** A `[project]` tag. Deliberately narrow: prose brackets are not tags. */
const TAG_PATTERN = /\[([A-Za-z0-9][A-Za-z0-9._/-]{0,79})\]/g

/** Characters that may not touch a bare project name on either side. */
const NAME_BOUNDARY = /[A-Za-z0-9._/-]/

/** Never route into these, whatever a subject says. */
const IGNORED_PROJECTS = new Set(['node_modules'])

/** A project folder name that routing may resolve. */
function isName(value: string): boolean {
  return value.length > 0 && value.length <= 200 && !isAbsolute(value) && !value.split(/[\\/]/).includes('..')
}

/**
 * Resolve a project folder name to an absolute directory inside `root`.
 *
 * A name is only accepted when it is relative, has no `..` segment, and the
 * resulting directory exists — a crafted `[../../../etc]` in a subject must not
 * be able to move the session anywhere the operator did not list.
 * @param name - project folder name from the subject or a route.
 * @param root - absolute projects root, or undefined when none is configured.
 * @param deps - filesystem access.
 * @returns the absolute directory, or undefined when it does not resolve.
 */
export function projectDirectory(
  name: string,
  root: string | undefined,
  deps: RouteDeps,
): string | undefined {
  if (root === undefined || !isAbsolute(root) || !isName(name)) return undefined
  const target = resolve(root, name)
  if (!target.startsWith(`${resolve(root)}${sep}`)) return undefined
  return deps.isDirectory(target) ? target : undefined
}

/** Read `[tag]` candidates out of a subject, in order of appearance. */
export function subjectTags(subject: string | undefined): string[] {
  if (subject === undefined) return []
  return [...subject.matchAll(TAG_PATTERN)].map(match => match[1] as string)
}

/**
 * Find a project named as a bare word in the subject.
 *
 * Longest name first, so `dsh-mail-demo` wins over a `dsh-mail` project that
 * also happens to share a prefix. A name must not be glued to another
 * path-ish character, so `dsh-mail-demo2` does not match `dsh-mail-demo`.
 * @param subject - subject line, possibly undefined.
 * @param names - candidate project folder names.
 * @returns the matched name, or undefined.
 */
export function subjectWord(subject: string | undefined, names: readonly string[]): string | undefined {
  if (subject === undefined) return undefined
  const haystack = subject.toLowerCase()
  const ordered = [...names].sort((left, right) => right.length - left.length)
  for (const name of ordered) {
    if (name.length === 0 || IGNORED_PROJECTS.has(name)) continue
    const needle = name.toLowerCase()
    let from = 0
    for (;;) {
      const at = haystack.indexOf(needle, from)
      if (at < 0) break
      const before = at === 0 ? '' : haystack[at - 1] as string
      const after = haystack[at + needle.length] ?? ''
      const clean = (before === '' || !NAME_BOUNDARY.test(before))
        && (after === '' || !NAME_BOUNDARY.test(after))
      if (clean) return name
      from = at + 1
    }
  }
  return undefined
}

/** A Session id: DSH's own `session-…`, or this plugin's `agentmail-…`. */
const SESSION_ID = /^(?:session|agentmail)-[A-Za-z0-9][A-Za-z0-9._-]{7,}$/

/**
 * Read a Session id out of a subject line.
 *
 * Two spellings, so a person can use whichever is quicker than copying exactly:
 * an explicit `[session:<id>]` tag, or the id itself wherever it appears —
 * `[session-4cf754a6-…]`, or `положи это в session-4cf754a6-…`. Only ids that
 * start with a known prefix are accepted, which keeps a stray `[draft]` from
 * being read as an address.
 * @param subject - the subject line, possibly undefined.
 * @param enabled - whether the deployment honours session addressing at all.
 * @returns the addressed session id, or undefined.
 */
export function sessionFromSubject(subject: string | undefined, enabled = true): string | undefined {
  if (!enabled || subject === undefined) return undefined
  for (const tag of subjectTags(subject)) {
    const prefixed = tag.startsWith('session:') ? tag.slice('session:'.length).trim() : tag
    if (SESSION_ID.test(prefixed)) return prefixed
  }
  for (const word of subject.split(/[\s,;:()[\]<>"']+/)) {
    if (SESSION_ID.test(word)) return word
  }
  return undefined
}

/**
 * Whether a sender may address a session by id.
 *
 * Empty allowlist means every sender, matching how `allowedRecipients` treats
 * an empty list: the operator opted out of the restriction.
 * @param sender - the From header as received.
 * @param allowed - addresses or `@domain` suffixes.
 * @returns whether the sender matches.
 */
export function senderAllowed(sender: string | undefined, allowed: readonly string[]): boolean {
  if (allowed.length === 0) return true
  if (sender === undefined) return false
  const address = (/<([^>]+)>/.exec(sender)?.[1] ?? sender).trim().toLowerCase()
  return allowed.some(entry => {
    const rule = entry.trim().toLowerCase()
    if (rule.length === 0) return false
    if (rule.startsWith('@')) return address.endsWith(rule)
    return address === rule
  })
}

/** Longest Session title accepted from a subject line. */
const TITLE_LIMIT = 80

/**
 * Turn a subject line into a Session title.
 *
 * The project tag is dropped because the Session already lives in that
 * Workspace, and a title that repeats the group name wastes the one line the
 * sidebar has. Everything else is kept, collapsed to one line.
 * @param subject - the thread subject.
 * @returns a title of at most {@link TITLE_LIMIT} characters.
 */
export function titleFromSubject(subject: string | undefined): string | undefined {
  if (subject === undefined) return undefined
  const withoutTags = subject.replace(TAG_PATTERN, ' ').replace(/\s+/g, ' ').trim()
  const source = withoutTags.length > 0 ? withoutTags : subject.replace(/\s+/g, ' ').trim()
  if (source.length === 0) return undefined
  return source.length <= TITLE_LIMIT ? source : `${source.slice(0, TITLE_LIMIT - 1)}…`
}

/**
 * Decide the working directory for a new thread session.
 *
 * Never throws and never invents a path: an unresolvable request falls back to
 * the configured default and reports why, so the agent can tell the sender
 * instead of silently working in the wrong tree.
 * @param subject - subject of the message that opened the thread.
 * @param config - plugin configuration.
 * @param deps - filesystem access.
 * @returns the decision, with `cwd` absent when only the process default applies.
 */
export function resolveRoute(
  subject: string | undefined,
  config: Config,
  deps: RouteDeps = nodeRouteDeps,
  options: { allowSession?: boolean } = {},
): Route {
  const { projectsRoot, defaultProject, cwd, routes } = config.threadSessions
  const root = projectsRoot !== undefined && projectsRoot.length > 0 ? projectsRoot : undefined
  const title = titleFromSubject(subject)
  const fallback = (requested?: string, note?: string): Route => ({
    cwd,
    match: 'none',
    ...(title === undefined ? {} : { title }),
    ...(requested === undefined ? {} : { requested }),
    ...(note === undefined ? {} : { note }),
  })

  // 0. An explicit session id outranks every project rule: the sender is
  //    writing into a conversation that already has its own directory.
  const session = sessionFromSubject(subject, options.allowSession)
  if (session !== undefined) {
    return { session, match: 'session', ...(title === undefined ? {} : { title }) }
  }

  // 1. Operator aliases win: they are the one mapping a person wrote by hand.
  for (const entry of routes ?? []) {
    const match = entry.match.trim()
    if (match.length === 0 || subject === undefined) continue
    if (!subject.toLowerCase().includes(match.toLowerCase())) continue
    if (deps.isDirectory(entry.cwd)) {
      return { cwd: entry.cwd, match: 'route', project: match, ...(title === undefined ? {} : { title }) }
    }
    return fallback(match, `The route for "${match}" points at ${entry.cwd}, which is not a directory.`)
  }

  // 2. A bracketed tag, then the bare name anywhere in the subject.
  for (const candidate of subjectTags(subject)) {
    const directory = projectDirectory(candidate, root, deps)
    if (directory !== undefined) {
      return { cwd: directory, project: candidate, match: 'tag', ...(title === undefined ? {} : { title }) }
    }
  }
  const names = root === undefined ? [] : deps.listProjects(root)
  const word = subjectWord(subject, names)
  if (word !== undefined) {
    const directory = projectDirectory(word, root, deps)
    if (directory !== undefined) {
      return { cwd: directory, project: word, match: 'word', ...(title === undefined ? {} : { title }) }
    }
  }

  // 3. Nothing resolved. Prefer the configured default project, then the
  //    configured directory, and only then the process directory.
  const wanted = subjectTags(subject).find(candidate => isName(candidate))
  const fallbackCwd = defaultProject === undefined
    ? undefined
    : projectDirectory(defaultProject, root, deps)
  if (fallbackCwd !== undefined) {
    return {
      cwd: fallbackCwd,
      project: defaultProject,
      match: 'default',
      ...(title === undefined ? {} : { title }),
      ...(wanted === undefined ? {} : {
        requested: wanted,
        note: `The subject names no project that exists under ${root ?? '(no projectsRoot)'}, so the default project "${defaultProject}" applies.`,
      }),
    }
  }

  if (wanted !== undefined && root !== undefined) {
    return fallback(
      wanted,
      `The subject asked for project "${wanted}", which is not a directory under ${root}. This session runs in ${cwd ?? '(the process directory)'} instead.`,
    )
  }
  if (root !== undefined && subject !== undefined && subject.trim().length > 0) {
    // Routing is on but the sender named nothing. Say so, or the agent may
    // start changing files in the fallback directory of a project it never saw.
    return fallback(
      undefined,
      `The subject names no project under ${root}, so this session runs in ${cwd ?? '(the process directory)'}. Ask the sender which project the task belongs to before changing files.`,
    )
  }
  return fallback()
}

/**
 * Model-facing description of a routing decision, for the thread seed.
 *
 * The agent has no other way to learn that its working directory was a guess:
 * DSH shows it the directory, not how it was chosen.
 * @param route - the decision.
 * @returns one short paragraph.
 */
export function renderRoute(route: Route): string {
  const where = route.cwd ?? '(the harness process directory)'
  const how = route.match === 'session'
    ? 'is the session the subject addressed'
    : route.match === 'route'
    ? 'matched a configured route'
    : route.match === 'tag'
      ? 'matched the subject tag'
      : route.match === 'word'
        ? 'matched the project name in the subject'
        : route.match === 'default'
          ? 'is the configured default project'
          : 'is the configured fallback'
  const head = route.project === undefined
    ? `Working directory: ${where} — ${how}.`
    : `Working directory: ${where} (project "${route.project}", ${how}).`
  return route.note === undefined ? head : `${head}\n${route.note}`
}
