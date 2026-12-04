import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { Config } from '../src/config.js'
import {
  projectDirectory, renderRoute, resolveRoute, senderAllowed, sessionFromSubject, subjectTags,
  subjectWord, titleFromSubject, type RouteDeps,
} from '../src/routing.js'

/** A routing config: one projects root and no explicit routes. */
function config(threadSessions: Record<string, unknown> = {}): Config {
  return new Config({
    apiKey: 'k',
    threadSessions: { projectsRoot: '/projects', ...threadSessions },
  } as unknown as Config)
}

/** A fake filesystem: only the listed project folders exist. */
function deps(projects: readonly string[] = ['dsh-mail-demo', 'dsh-agentmail', 'demo-mvp']): RouteDeps {
  const directories = new Set(projects.map(name => `/projects/${name}`))
  directories.add('/elsewhere/legacy')
  return {
    isDirectory: path => directories.has(path),
    listProjects: () => [...projects],
  }
}

describe('subject tags', () => {
  it('reads bracketed tags in order', () => {
    assert.deepEqual(subjectTags('[dsh-mail-demo] Re: [later] fix the build'), ['dsh-mail-demo', 'later'])
  })

  it('ignores prose brackets that cannot be a folder name', () => {
    assert.deepEqual(subjectTags('ready [not a name] ok'), [])
  })

  it('tolerates a missing subject', () => {
    assert.deepEqual(subjectTags(undefined), [])
  })
})

describe('bare project names', () => {
  it('finds a name used as a word, case-insensitively', () => {
    assert.equal(subjectWord('Задача: DSH-Mail-Demo — добавь README', ['dsh-mail-demo']), 'dsh-mail-demo')
  })

  it('does not match a longer word that merely starts with the name', () => {
    assert.equal(subjectWord('open dsh-mail-demo2 please', ['dsh-mail-demo']), undefined)
  })

  it('prefers the longest name when one is a prefix of another', () => {
    assert.equal(subjectWord('project dsh-mail-demo', ['dsh-mail', 'dsh-mail-demo']), 'dsh-mail-demo')
  })
})

describe('project directory', () => {
  it('resolves an existing folder under the root', () => {
    assert.equal(projectDirectory('dsh-mail-demo', '/projects', deps()), '/projects/dsh-mail-demo')
  })

  it('refuses a traversal segment', () => {
    assert.equal(projectDirectory('../etc', '/projects', deps()), undefined)
  })

  it('refuses an absolute path', () => {
    assert.equal(projectDirectory('/etc', '/projects', deps()), undefined)
  })

  it('refuses a folder that does not exist', () => {
    assert.equal(projectDirectory('typo-project', '/projects', deps()), undefined)
  })
})

describe('routing decisions', () => {
  it('routes by subject tag', () => {
    const route = resolveRoute('[dsh-mail-demo] add a README', config(), deps())
    assert.equal(route.match, 'tag')
    assert.equal(route.cwd, '/projects/dsh-mail-demo')
    assert.equal(route.project, 'dsh-mail-demo')
    assert.equal(route.note, undefined)
  })

  it('routes by a name used as a word', () => {
    const route = resolveRoute('Пожалуйста, dsh-agentmail: почини сборку', config(), deps())
    assert.equal(route.match, 'word')
    assert.equal(route.cwd, '/projects/dsh-agentmail')
  })

  it('prefers an explicit route over a subject tag', () => {
    const route = resolveRoute('[dsh-mail-demo] invoice run', config({
      routes: [{ match: 'invoice', cwd: '/elsewhere/legacy' }],
    }), deps())
    assert.equal(route.match, 'route')
    assert.equal(route.cwd, '/elsewhere/legacy')
  })

  it('reports a route whose directory disappeared', () => {
    const route = resolveRoute('invoice run', config({
      routes: [{ match: 'invoice', cwd: '/elsewhere/gone' }],
    }), deps())
    assert.equal(route.match, 'none')
    assert.equal(route.requested, 'invoice')
    assert.match(route.note ?? '', /not a directory/)
  })

  it('falls back to the default project and says which tag failed', () => {
    const route = resolveRoute('[typo-project] hello', config({ defaultProject: 'demo-mvp' }), deps())
    assert.equal(route.match, 'default')
    assert.equal(route.cwd, '/projects/demo-mvp')
    assert.equal(route.requested, 'typo-project')
    assert.match(route.note ?? '', /no project that exists under \/projects/)
  })

  it('falls back to cwd when the subject asks for nothing, and says so', () => {
    const route = resolveRoute('just a question', config({ cwd: '/projects' }), deps())
    assert.equal(route.match, 'none')
    assert.equal(route.cwd, '/projects')
    assert.match(route.note ?? '', /Ask the sender which project/)
  })

  it('stays quiet about routing when no subject arrived', () => {
    const route = resolveRoute(undefined, config({ cwd: '/projects' }), deps())
    assert.equal(route.match, 'none')
    assert.equal(route.cwd, '/projects')
    assert.equal(route.note, undefined)
  })

  it('explains a miss instead of silently using the fallback', () => {
    const route = resolveRoute('[dsh-mail-demo2] hello', config({ cwd: '/projects' }), deps())
    assert.equal(route.match, 'none')
    assert.equal(route.requested, 'dsh-mail-demo2')
    assert.match(route.note ?? '', /is not a directory under \/projects/)
  })

  it('does not treat a subject as a failure when routing is not configured', () => {
    const bare = new Config({ apiKey: 'k' } as unknown as Config)
    const route = resolveRoute('[anything] hello', bare, deps())
    assert.equal(route.match, 'none')
    assert.equal(route.cwd, undefined)
    assert.equal(route.note, undefined)
  })

  it('never routes through an injected traversal', () => {
    const route = resolveRoute('[../../etc] hello', config({ cwd: '/projects' }), deps())
    assert.equal(route.cwd, '/projects')
    assert.equal(route.requested, undefined)
  })
})

describe('route rendering', () => {
  it('names the project and how it was chosen', () => {
    const text = renderRoute({ cwd: '/projects/dsh-mail-demo', project: 'dsh-mail-demo', match: 'tag' })
    assert.match(text, /Working directory: \/projects\/dsh-mail-demo/)
    assert.match(text, /project "dsh-mail-demo", matched the subject tag/)
  })

  it('carries the explanation of a miss', () => {
    const text = renderRoute({
      cwd: '/projects',
      match: 'none',
      requested: 'typo',
      note: 'The subject asked for project "typo".',
    })
    assert.match(text, /configured fallback/)
    assert.match(text, /project "typo"/)
  })
})

describe('session titles', () => {
  it('drops the project tag the Workspace already names', () => {
    assert.equal(titleFromSubject('[dsh-mail-demo] добавь README'), 'добавь README')
  })

  it('keeps a subject that has no tag', () => {
    assert.equal(titleFromSubject('  почини   сборку '), 'почини сборку')
  })

  it('falls back to the raw subject when only the tag was there', () => {
    assert.equal(titleFromSubject('[dsh-mail-demo]'), '[dsh-mail-demo]')
  })

  it('clamps a long subject', () => {
    const title = titleFromSubject('x'.repeat(200)) ?? ''
    assert.equal(title.length, 80)
    assert.ok(title.endsWith('…'))
  })

  it('has no title without a subject', () => {
    assert.equal(titleFromSubject(undefined), undefined)
    assert.equal(titleFromSubject('   '), undefined)
  })

  it('travels with the routing decision', () => {
    const route = resolveRoute('[dsh-mail-demo] добавь README', config(), deps())
    assert.equal(route.title, 'добавь README')
  })
})

describe('addressing an existing session', () => {
  const id = 'session-4cf754a6-d9a8-4adb-bac5-78f964599313'

  it('reads an explicit session tag', () => {
    assert.equal(sessionFromSubject(`[session:${id}] вот это`), id)
  })

  it('reads a bare id used as a word', () => {
    assert.equal(sessionFromSubject(`положи это в ${id}, пожалуйста`), id)
  })

  it('reads an id inside a plain bracket', () => {
    assert.equal(sessionFromSubject(`[${id}] добавь README`), id)
  })

  it('accepts this plugin own thread session ids', () => {
    assert.equal(sessionFromSubject('[agentmail-088aec66-76e1-4fc4-aa63-406fd610fc8f] hi'),
      'agentmail-088aec66-76e1-4fc4-aa63-406fd610fc8f')
  })

  it('ignores a project tag', () => {
    assert.equal(sessionFromSubject('[dsh-mail-demo] вот это'), undefined)
  })

  it('ignores everything when the deployment disables it', () => {
    assert.equal(sessionFromSubject(`[session:${id}]`, false), undefined)
  })

  it('outranks project routing', () => {
    const route = resolveRoute(`[session:${id}] появись в этой сессии`, config(), deps())
    assert.equal(route.match, 'session')
    assert.equal(route.session, id)
    assert.equal(route.cwd, undefined)
  })

  it('can be suppressed for a sender who may not use it', () => {
    const route = resolveRoute(`[session:${id}] hi`, config(), deps(), { allowSession: false })
    assert.equal(route.session, undefined)
    assert.notEqual(route.match, 'session')
  })
})

describe('who may address a session', () => {
  it('lets anyone in when the allowlist is empty', () => {
    assert.equal(senderAllowed('AgentMail <a@b.c>', []), true)
  })

  it('matches an exact address', () => {
    assert.equal(senderAllowed('AgentMail <S.Shvyrev@agentmail.to>', ['s.shvyrev@agentmail.to']), true)
    assert.equal(senderAllowed('AgentMail <other@agentmail.to>', ['s.shvyrev@agentmail.to']), false)
  })

  it('matches a domain suffix', () => {
    assert.equal(senderAllowed('x <any@agentmail.to>', ['@agentmail.to']), true)
    assert.equal(senderAllowed('x <any@elsewhere.io>', ['@agentmail.to']), false)
  })

  it('refuses a missing sender when a list is configured', () => {
    assert.equal(senderAllowed(undefined, ['@agentmail.to']), false)
  })
})
