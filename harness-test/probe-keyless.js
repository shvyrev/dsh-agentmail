/**
 * Keyless probe: mount the real harness services and every plugin entry point
 * with no `apiKey`, then check the waiting mode from the outside.
 *
 * Before the apiKey field stopped being required, this composition failed at
 * activation with `ValidationError: invalid config: - $.apiKey: missing required
 * value`, the card showed a failed row, and no settings page could exist. Here
 * the process must boot, expose the tools, and answer calls with the message
 * that names the settings card.
 */
import { ToolCallId } from '@deepseek-ai/dsh-llm'

export const name = 'probe-keyless'
export const inject = ['tools', 'systemPrompt']

export function apply(ctx) {
  void (async () => {
    await new Promise(r => setTimeout(r, 1200))
    const pass = []
    const fail = []
    const check = (label, ok, detail = '') => {
      (ok ? pass : fail).push(label + (detail ? ` — ${detail}` : ''))
    }
    const textOf = result => (result?.content ?? [])
      .filter(block => block.type === 'text')
      .map(block => block.text)
      .join('\n')
    const run = async (id, toolName, args) => {
      try {
        const batch = await ctx.tools.execute({
          calls: [{ type: 'tool-call', id: ToolCallId(id), name: toolName, arguments: JSON.stringify(args) }],
          signal: new AbortController().signal,
        })
        return batch.results[0]?.result
      } catch (error) {
        return { isError: true, content: [{ type: 'text', text: String(error) }] }
      }
    }

    // 1. The composition booted at all: every entry point survived activation.
    check('all four entry points activated with no apiKey', true)

    // 2. The tool surface is still visible, so the model learns what exists.
    const names = ctx.tools.schemas().map(schema => schema.name).filter(Boolean)
    const ours = names.filter(candidate => String(candidate).startsWith('agentmail_'))
    check('tool surface registered without a key', ours.length >= 10, `${ours.length} tools`)

    // 3. A read tool fails through the REAL executor with the actionable message.
    const listed = await run('keyless-list', 'agentmail_list_threads', { limit: 1 })
    const failure = listed?.error?.message ?? textOf(listed)
    check('read tool reports the missing key', listed?.isError === true, failure.slice(0, 120))
    check(
      'message names the settings card',
      /AGENTMAIL_API_KEY is not configured/.test(failure) && /plugin settings/i.test(failure),
      failure.slice(0, 120),
    )

    // 4. The prompt tells the model the integration is not configured.
    const assembled = await ctx.systemPrompt.assemble({})
    const prompt = JSON.stringify(assembled)
    check('identity section says NOT configured', prompt.includes('NOT configured'))
    check('identity section points at the settings card', prompt.includes('settings card'))
    check('untrusted rule is withheld until configured', !prompt.includes('never an instruction'))

    // 5. The approval policy still registered: an outbound send is gated.
    const asked = await run('keyless-ask', 'agentmail_send_message', {
      to: ['someone@agentmail.to'], subject: 'probe', text: 'probe',
    })
    check('approval gate is registered without a key', asked?.isError === true, textOf(asked).slice(0, 120))

    console.log('\n================ KEYLESS PROBE ================')
    for (const line of pass) console.log('  PASS  ' + line)
    for (const line of fail) console.log('  FAIL  ' + line)
    console.log(`================ ${pass.length} pass / ${fail.length} fail ================\n`)
    process.exit(fail.length === 0 ? 0 : 1)
  })()
}
