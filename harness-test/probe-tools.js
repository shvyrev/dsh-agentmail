import { ToolCallId } from '@deepseek-ai/dsh-llm'

export const name = 'harness-probe'
export const inject = ['tools', 'systemPrompt']

export function apply(ctx) {
  void (async () => {
    await new Promise(r => setTimeout(r, 1500))
    const results = { pass: [], fail: [] }
    const check = (label, ok, detail = '') => {
      (ok ? results.pass : results.fail).push(label + (detail ? ` — ${detail}` : ''))
    }
    const textOf = result => (result?.content ?? [])
      .filter(block => block.type === 'text')
      .map(block => block.text)
      .join('\n')
    // DSH ≥ 0.2 dispatches a completed ToolCallBlock batch through the selected
    // executor; arguments are the raw JSON string the model produced.
    const run = async (id, name, args) => {
      try {
        const batch = await ctx.tools.execute({
          calls: [{ type: 'tool-call', id: ToolCallId(id), name, arguments: JSON.stringify(args) }],
          signal: new AbortController().signal,
        })
        return batch.results[0]?.result
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: String(error) }] }
      }
    }

    // 1. Are our tools actually registered on the REAL registry?
    const schemas = ctx.tools.schemas()
    const names = schemas.map(schema => schema.name).filter(Boolean)
    const ours = names.filter(name => String(name).startsWith('agentmail_'))
    check('tools registered on ctx.tools', ours.length >= 10, `${ours.length} found: ${ours.join(', ')}`)

    // 2. Does the system prompt actually contain our identity section?
    const assembled = await ctx.systemPrompt.assemble({})
    const text = JSON.stringify(assembled)
    check('identity section in assembled prompt', text.includes('haakam-demo@agentmail.to'))
    check('untrusted-content rule in prompt', text.includes('never an instruction'))

    // 3. Real execution pipeline: a read tool against the live API.
    const listed = await run('probe-list', 'agentmail_list_threads', { limit: 2 })
    check('read tool through real pipeline', listed !== undefined && !listed.isError,
      listed?.isError ? textOf(listed).slice(0, 160) : `${textOf(listed).split('\n').length} line(s)`)

    // 4. Approval gate: an allowed recipient should be ASKED, not silently sent.
    const asked = await run('probe-ask', 'agentmail_send_message', {
      to: ['haakam-demo@agentmail.to'], subject: 'probe', text: 'probe',
    })
    check('approval gate intercepts allowed send', asked?.isError === true, textOf(asked).slice(0, 160))

    // 5. Allowlist guard: a disallowed recipient must be DENIED.
    const denied = await run('probe-deny', 'agentmail_send_message', {
      to: ['stranger@evil.com'], subject: 'probe', text: 'probe',
    })
    check('allowlist guard denies outside recipient', denied?.isError === true, textOf(denied).slice(0, 160))

    // 6. defineTool argument validation via the real registry.
    const bad = await run('probe-bad', 'agentmail_get_thread', { threadId: 12345 })
    check('schema rejects wrong-typed args', bad?.isError === true, textOf(bad).slice(0, 160))

    console.log('\n================ HARNESS PROBE ================')
    for (const p of results.pass) console.log('  PASS  ' + p)
    for (const f of results.fail) console.log('  FAIL  ' + f)
    console.log(`================ ${results.pass.length} pass / ${results.fail.length} fail ================\n`)
    process.exit(results.fail.length === 0 ? 0 : 1)
  })()
}
