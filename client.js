/**
 * dsh-agentmail browser half: the configuration card, the missing-key prompt,
 * and the post-enable guide.
 *
 * Three surfaces, one writer:
 * - `plugins.bundle.config` (keyed by the package name) — the full AgentMail form
 *   on the plugin's page in Plugins → Installed plugins.
 * - `shell.overlay` — a frame-wide prompt that shows itself while the plugin is
 *   active but no API key exists, so a new user never has to hunt for settings.
 *   "Later" hides it for the rest of the browser session.
 * - `plugins.bundle.activation` — the guidance the Plugins page renders right
 *   after the bundle is switched on, offering the same key field.
 *
 * DSH renders no generic form of its own for a plugin's Config, and the settings
 * service only accepts writes for fields the schema declares `.volatile()` —
 * which is why the four row namespaces expose exactly the fields edited here.
 * Reads come from the shared settings mirror (`configForms.describe()`), writes
 * are path operations fenced by the namespace revision, and a saved key reaches
 * the running plugins without a remount.
 *
 * This file loads only because the bundle patch mounts the PACKAGE itself
 * (`name: dsh-agentmail`): dsh-client-modules discovers `dsh.client` on a bare
 * package specifier and classifies subpath rows as "not a client row".
 *
 * Hand-written in the module-loader format (see the dsh-doc UI plugin
 * template): React comes from the browser module table, so no build step and no
 * extra runtime dependency are involved.
 */
window.__ModuleLoader__.load({
  id: 'dsh-agentmail',
  factory(require) {
    const React = require('react')

    /** Locale namespace owned by this plugin. */
    const NS = 'plugin.dshAgentmail'

    /** Row entry ids declared by cordis.patch.yml; each is its own settings namespace. */
    const ROW = {
      tools: 'agentmail-tools',
      identity: 'agentmail-identity',
      approval: 'agentmail-approval',
      inbound: 'agentmail-inbound',
    }

    const en = {
      title: 'AgentMail',
      intro:
        'Paste an AgentMail API key here. The plugin runs without one and starts working'
        + ' as soon as a key is saved; no YAML or restart is needed.',
      statusConfigured: 'Key is set',
      statusWaiting: 'Waiting for API key',
      apiKey: 'API key',
      apiKeyHint: 'Starts with am_. It is stored in the profile and never shown again.',
      apiKeyKeep: 'Leave empty to keep the current key',
      inboxId: 'Inbox id',
      inboxIdHint: 'For example agent@acme.com. Empty: use the first inbox the key can see.',
      autoCreateInbox: 'Create an inbox automatically when none exists',
      requireApproval: 'Ask for approval before sending',
      allowedRecipients: 'Allowed recipients',
      allowedRecipientsHint: 'One address or @domain per line. Empty: no restriction.',
      inboundMode: 'Inbound mail',
      inboundModeWebsocket: 'WebSocket',
      inboundModePoll: 'Polling',
      inboundModeOff: 'Off',
      wakeIdle: 'Wake idle sessions on inbound mail',
      save: 'Save',
      saving: 'Saving…',
      saved: 'Saved. The plugin picked the values up.',
      failed: 'The Host refused the change. Open the plugin rows for details.',
      unavailable: 'This plugin is not running, so it has no editable configuration. Turn it on first.',
      loading: 'Loading configuration…',
      promptTitle: 'AgentMail needs an API key',
      promptIntro:
        'The AgentMail plugin is on and waiting. Paste your API key to start sending and'
        + ' receiving mail — nothing leaves the machine until you do.',
      promptFailed: 'The Host refused the key. Check it and try again.',
      promptLater: 'Later',
      activationTitle: 'AgentMail is on — one step left',
      activationIntro: 'Paste the AgentMail API key to start. Everything else can stay default.',
      activationOpen: 'Open settings',
    }

    const ru = {
      title: 'AgentMail',
      intro:
        'Вставьте сюда API-ключ AgentMail. Плагин работает и без ключа, а после сохранения'
        + ' сразу начинает работать — править YAML и перезапускать приложение не нужно.',
      statusConfigured: 'Ключ задан',
      statusWaiting: 'Ожидание API-ключа',
      apiKey: 'API-ключ',
      apiKeyHint: 'Начинается с am_. Хранится в профиле и больше не показывается.',
      apiKeyKeep: 'Оставьте пустым, чтобы сохранить текущий ключ',
      inboxId: 'Идентификатор ящика',
      inboxIdHint: 'Например agent@acme.com. Пусто — первый ящик, доступный ключу.',
      autoCreateInbox: 'Создать ящик автоматически, если его нет',
      requireApproval: 'Запрашивать подтверждение перед отправкой',
      allowedRecipients: 'Разрешённые получатели',
      allowedRecipientsHint: 'Один адрес или @домен на строку. Пусто — без ограничений.',
      inboundMode: 'Входящая почта',
      inboundModeWebsocket: 'WebSocket',
      inboundModePoll: 'Опрос',
      inboundModeOff: 'Выключено',
      wakeIdle: 'Будить неактивные сессии при входящем письме',
      save: 'Сохранить',
      saving: 'Сохранение…',
      saved: 'Сохранено. Плагин уже использует новые значения.',
      failed: 'Хост отклонил изменение. Подробности — на странице строки плагина.',
      unavailable: 'Плагин не запущен, поэтому настраивать нечего. Сначала включите его.',
      loading: 'Загрузка настроек…',
      promptTitle: 'AgentMail ждёт API-ключ',
      promptIntro:
        'Плагин AgentMail включён и ждёт ключ. Вставьте API-ключ, чтобы начать отправлять'
        + ' и получать письма — до этого ничего не уходит.',
      promptFailed: 'Хост отклонил ключ. Проверьте его и повторите.',
      promptLater: 'Позже',
      activationTitle: 'AgentMail включён — остался один шаг',
      activationIntro: 'Вставьте API-ключ AgentMail, чтобы начать. Остальные настройки можно оставить по умолчанию.',
      activationOpen: 'Открыть настройки',
    }

    const styles = {
      section: {
        display: 'flex',
        flexDirection: 'column',
        gap: '14px',
        padding: '16px',
        border: '1px solid var(--dsw-alias-border-l2, rgb(212 212 212))',
        borderRadius: 'var(--dsw-radius-lg, 12px)',
        background: 'var(--dsw-alias-bg-layer-2, rgb(245 245 245))',
        color: 'var(--dsw-alias-label-primary, inherit)',
        fontFamily: 'var(--dsw-font-family, inherit)',
      },
      head: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
      title: { margin: 0, fontSize: '15px', fontWeight: 600 },
      intro: {
        margin: 0,
        fontSize: '13px',
        lineHeight: 1.5,
        color: 'var(--dsw-alias-label-secondary, inherit)',
      },
      row: { display: 'flex', flexDirection: 'column', gap: '4px' },
      label: { fontSize: '13px', fontWeight: 500 },
      hint: { fontSize: '12px', lineHeight: 1.4, color: 'var(--dsw-alias-label-tertiary, inherit)' },
      input: {
        boxSizing: 'border-box',
        width: '100%',
        padding: '7px 10px',
        fontSize: '13px',
        color: 'var(--dsw-alias-label-primary, inherit)',
        background: 'var(--dsw-alias-bg-base, transparent)',
        border: '1px solid var(--dsw-alias-border-l2, rgb(212 212 212))',
        borderRadius: 'var(--dsw-radius-sm, 8px)',
        fontFamily: 'inherit',
      },
      checkRow: { display: 'flex', alignItems: 'center', gap: '8px', fontSize: '13px' },
      footer: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' },
      button: {
        padding: '7px 14px',
        fontSize: '13px',
        fontWeight: 500,
        color: 'var(--dsw-alias-label-primary-inverted, #ffffff)',
        background: 'var(--dsw-alias-brand-primary, rgb(65 118 230))',
        border: 'none',
        borderRadius: 'var(--dsw-radius-sm, 8px)',
        cursor: 'pointer',
        fontFamily: 'inherit',
      },
      notice: { margin: 0, fontSize: '12px', lineHeight: 1.4 },
      badgeOk: {
        padding: '2px 8px',
        fontSize: '11px',
        borderRadius: '999px',
        color: 'var(--dsw-alias-state-success-primary, rgb(34 197 94))',
        background: 'var(--dsw-static-green-500-a12, rgb(34 197 94 / 12%))',
      },
      badgeWarn: {
        padding: '2px 8px',
        fontSize: '11px',
        borderRadius: '999px',
        color: 'var(--dsw-alias-state-warn-primary, rgb(245 158 11))',
        background: 'var(--dsw-static-amber-500-a12, rgb(245 158 11 / 12%))',
      },
      // The overlay layer is click-through: the backdrop opts back in so the
      // prompt behaves like a real modal and the app underneath is not clicked.
      backdrop: {
        position: 'fixed',
        inset: 0,
        zIndex: 60,
        pointerEvents: 'auto',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
        background: 'rgb(0 0 0 / 45%)',
      },
      dialog: {
        boxSizing: 'border-box',
        width: 'min(460px, 100%)',
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        padding: '20px',
        borderRadius: 'var(--dsw-radius-lg, 16px)',
        border: '1px solid var(--dsw-alias-border-l2, rgb(212 212 212))',
        background: 'var(--dsw-alias-bg-layer-1, #ffffff)',
        color: 'var(--dsw-alias-label-primary, inherit)',
        boxShadow: '0 18px 48px rgb(0 0 0 / 28%)',
        fontFamily: 'var(--dsw-font-family, inherit)',
      },
      dialogTitle: { margin: 0, fontSize: '16px', fontWeight: 600 },
      dialogActions: { display: 'flex', gap: '8px', justifyContent: 'flex-end', flexWrap: 'wrap', marginTop: '4px' },
      secondary: {
        padding: '7px 12px',
        fontSize: '13px',
        color: 'var(--dsw-alias-label-secondary, inherit)',
        background: 'transparent',
        border: '1px solid var(--dsw-alias-border-l2, rgb(212 212 212))',
        borderRadius: 'var(--dsw-radius-sm, 8px)',
        cursor: 'pointer',
        fontFamily: 'inherit',
      },
      error: { margin: 0, fontSize: '12px', lineHeight: 1.4, color: 'var(--dsw-alias-state-error-primary, #d33)' },
      banner: {
        display: 'flex',
        flexDirection: 'column',
        gap: '10px',
        padding: '14px',
        border: '1px solid var(--dsw-alias-border-l2, rgb(212 212 212))',
        borderRadius: 'var(--dsw-radius-lg, 12px)',
        background: 'var(--dsw-alias-bg-layer-2, rgb(245 245 245))',
        color: 'var(--dsw-alias-label-primary, inherit)',
        fontFamily: 'var(--dsw-font-family, inherit)',
      },
    }

    /** Re-render whenever any observed settings face changes. */
    function useLiveFaces(faces) {
      const [, setVersion] = React.useState(0)
      React.useEffect(() => {
        const offs = faces.map(face => face.subscribe(() => { setVersion(version => version + 1) }))
        return () => { for (const off of offs) off() }
      }, [faces])
    }

    /** The first namespace that actually serves a section, or undefined. */
    function firstReady(forms) {
      for (const form of [forms.tools, forms.identity, forms.inbound, forms.approval]) {
        const snapshot = form.getSnapshot()
        if (snapshot.status === 'ready') return snapshot
      }
      return undefined
    }

    /** The served value of one namespace, or undefined while it is not served. */
    function valueOf(form) {
      const snapshot = form.getSnapshot()
      return snapshot.status === 'ready' ? (snapshot.value || {}) : undefined
    }

    /**
     * The editable draft, read field by field from the namespace that OWNS it.
     *
     * The four rows carry the same schema but the form saves each group of
     * fields only to the rows that use it — connection to `agentmail-tools`,
     * policy to `agentmail-approval` (and `identity`), the transport switch to
     * `agentmail-inbound`. Reading everything from one row made saved toggles
     * snap back to their defaults and made the next save overwrite the real
     * choice, so each field is read from its own row.
     * @param forms - the four settings namespaces.
     */
    function draftOf(forms) {
      const connection = valueOf(forms.tools) || valueOf(forms.identity) || valueOf(forms.inbound) || {}
      const policy = valueOf(forms.approval) || valueOf(forms.identity) || {}
      const watch = valueOf(forms.inbound) || {}
      const inbound = watch.inbound || {}
      return {
        apiKey: '',
        inboxId: typeof connection.inboxId === 'string' ? connection.inboxId : '',
        autoCreateInbox: connection.autoCreateInbox !== false,
        requireApprovalForSend: policy.requireApprovalForSend !== false,
        allowedRecipients: Array.isArray(policy.allowedRecipients) ? policy.allowedRecipients.join('\n') : '',
        mode: typeof inbound.mode === 'string' ? inbound.mode : 'websocket',
        wakeIdleAgent: inbound.wakeIdleAgent === true,
      }
    }

    /** Whether the Host holds a value for a `role('secret')` field. */
    function secretIsSet(mirror, namespace) {
      const view = mirror.getSnapshot().view
      const row = view === undefined ? undefined : view.namespaces.find(candidate => candidate.ns === namespace)
      const secrets = row === undefined || row.secrets === undefined ? [] : row.secrets
      return secrets.some(secret => secret.path.length === 1 && secret.path[0] === 'apiKey' && secret.set === true)
    }

    /** The AgentMail forms, in the order the page reads them. */
    function allForms(forms) {
      return [forms.tools, forms.identity, forms.approval, forms.inbound]
    }

    /** Whether ANY served namespace already holds an API key. */
    function apiKeyConfigured(mirror) {
      return secretIsSet(mirror, ROW.tools)
        || secretIsSet(mirror, ROW.inbound)
        || secretIsSet(mirror, ROW.identity)
    }

    /** Namespaces the Host serves and accepts writes for right now. */
    function writableForms(forms) {
      return allForms(forms).filter((form) => {
        const snapshot = form.getSnapshot()
        return snapshot.status === 'ready' && snapshot.writable === true
      })
    }

    /** Every namespace this plugin configures, in write order. */
    const NAMESPACES = [ROW.tools, ROW.identity, ROW.approval, ROW.inbound]

    /**
     * Write path operations through the settings remote.
     *
     * `configForms` queues writes at the revision it last read, and that revision
     * moves whenever a row restarts (plugin reinstall, HMR replacement) — the
     * first save after such a restart then fails with a settings conflict. The
     * writer therefore reads fresh revisions first and retries once, and reports
     * the Host's own message instead of a generic failure.
     * @param ctx - the browser plugin context.
     * @param byNamespace - settings form per profile entry id.
     * @param mirror - the shared describe mirror that folds accepted views.
     */
    function createWriter(ctx, byNamespace, mirror) {
      const freshRevisions = async () => {
        const response = await ctx.remote.settings.describe()
        if (!response.ok) throw new Error(response.error?.message ?? 'settings describe failed')
        const revisions = new Map()
        for (const view of response.value.namespaces) revisions.set(view.ns, view.revision)
        return revisions
      }
      return {
        freshRevisions,
        /**
         * @returns true when the namespace accepted the write, false when it is
         *   not served or not writable right now.
         * @throws with the Host's own refusal message.
         */
        async write(ns, ops, revisions) {
          const form = byNamespace.get(ns)
          if (form === undefined) return false
          const snapshot = form.getSnapshot()
          if (snapshot.status !== 'ready' || snapshot.writable !== true) return false
          const expected = revisions.get(ns) ?? snapshot.revision
          let response = await ctx.remote.settings.mutate(ns, ops, expected)
          if (!response.ok) {
            const again = await freshRevisions()
            response = await ctx.remote.settings.mutate(ns, ops, again.get(ns))
          }
          if (!response.ok) throw new Error(response.error?.message ?? `the Host refused the change to ${ns}`)
          mirror.acceptView(response.value)
          return true
        },
      }
    }

    /**
     * Save one API key into every served namespace so all four rows pick it up.
     * @returns how many namespaces accepted the write.
     */
    async function saveApiKey(writer, key) {
      const revisions = await writer.freshRevisions()
      let accepted = 0
      for (const ns of NAMESPACES) {
        if (await writer.write(ns, [{ op: 'set', path: ['apiKey'], value: key }], revisions)) accepted += 1
      }
      if (accepted === 0) throw new Error('no writable AgentMail namespace is served')
      return accepted
    }

    /** The browser-session flag behind the prompt's "Later" button. */
    const PROMPT_DISMISSED = 'dsh-agentmail:key-prompt-dismissed'

    /** Read the dismiss flag; storage can be unavailable (private mode, SSR tests). */
    function promptDismissed() {
      try {
        return globalThis.sessionStorage?.getItem(PROMPT_DISMISSED) === '1'
      } catch (_error) {
        return false
      }
    }

    /** Hide the prompt for the rest of this browser session. */
    function rememberDismissed() {
      try {
        globalThis.sessionStorage?.setItem(PROMPT_DISMISSED, '1')
      } catch (_error) {
        // Storage is optional: without it the prompt simply returns on reload.
      }
    }

    /** One labelled control with an optional hint. */
    function field(label, control, hint) {
      return React.createElement(
        'div',
        { style: styles.row, key: label },
        React.createElement('label', { style: styles.label }, label),
        control,
        hint === undefined ? null : React.createElement('span', { style: styles.hint }, hint),
      )
    }

    /**
     * The frame-wide prompt: shown while the plugin is active but no API key is
     * configured. Saving writes the key into every served row; the prompt hides
     * itself once the settings mirror reports the secret as set.
     */
    function AgentMailKeyPrompt(props) {
      const { t, forms, mirror, writer } = props
      const faces = React.useMemo(() => allForms(forms).concat([mirror]), [forms, mirror])
      useLiveFaces(faces)
      const [dismissed, setDismissed] = React.useState(promptDismissed)
      const [key, setKey] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [failed, setFailed] = React.useState(false)
      const [failure, setFailure] = React.useState('')

      if (dismissed || apiKeyConfigured(mirror) || firstReady(forms) === undefined) return null

      const submit = async () => {
        const trimmed = key.trim()
        if (trimmed.length === 0) return
        setBusy(true)
        setFailed(false)
        try {
          await saveApiKey(writer, trimmed)
          setKey('')
        } catch (_error) {
          setFailed(true)
          setFailure(_error instanceof Error ? _error.message : String(_error))
        } finally {
          setBusy(false)
        }
      }

      return React.createElement(
        'div',
        { style: styles.backdrop, 'data-agentmail-prompt': '' },
        React.createElement(
          'div',
          { style: styles.dialog, role: 'dialog', 'aria-modal': 'true', 'aria-label': t('promptTitle') },
          React.createElement('h3', { style: styles.dialogTitle }, t('promptTitle')),
          React.createElement('p', { style: styles.intro }, t('promptIntro')),
          React.createElement('label', { style: styles.label }, t('apiKey')),
          React.createElement('input', {
            type: 'password',
            autoComplete: 'new-password',
            spellCheck: false,
            autoFocus: true,
            placeholder: 'am_…',
            value: key,
            style: styles.input,
            onChange: (event) => { setKey(event.target.value) },
            onKeyDown: (event) => {
              if (event.key === 'Enter') void submit()
            },
          }),
          React.createElement('span', { style: styles.hint }, t('apiKeyHint')),
          failed
            ? React.createElement('p', { style: styles.error, role: 'alert' }, `${t('promptFailed')} ${failure}`)
            : null,
          React.createElement(
            'div',
            { style: styles.dialogActions },
            React.createElement(
              'button',
              {
                type: 'button',
                style: styles.secondary,
                onClick: () => { rememberDismissed(); setDismissed(true) },
              },
              t('promptLater'),
            ),
            React.createElement(
              'button',
              {
                type: 'button',
                style: styles.button,
                disabled: busy || key.trim().length === 0,
                onClick: () => { void submit() },
              },
              busy ? t('saving') : t('save'),
            ),
          ),
        ),
      )
    }

    /**
     * Guidance after the bundle is switched on: the same key field, inline on the
     * Plugins page, so enabling the plugin ends in a working configuration.
     */
    function AgentMailActivation(props) {
      const { t, forms, mirror, writer, packageName, onDismiss, onOpenDetails } = props
      const faces = React.useMemo(() => allForms(forms).concat([mirror]), [forms, mirror])
      useLiveFaces(faces)
      const [key, setKey] = React.useState('')
      const [busy, setBusy] = React.useState(false)
      const [failed, setFailed] = React.useState(false)
      const [failure, setFailure] = React.useState('')

      if (packageName !== 'dsh-agentmail') return null
      if (apiKeyConfigured(mirror) || writableForms(forms).length === 0) return null

      const submit = async () => {
        const trimmed = key.trim()
        if (trimmed.length === 0) return
        setBusy(true)
        setFailed(false)
        try {
          await saveApiKey(writer, trimmed)
          setKey('')
          if (typeof onDismiss === 'function') onDismiss()
        } catch (_error) {
          setFailed(true)
          setFailure(_error instanceof Error ? _error.message : String(_error))
        } finally {
          setBusy(false)
        }
      }

      return React.createElement(
        'section',
        { style: styles.banner, 'data-agentmail-activation': '' },
        React.createElement('h4', { style: styles.title }, t('activationTitle')),
        React.createElement('p', { style: styles.intro }, t('activationIntro')),
        React.createElement('label', { style: styles.label }, t('apiKey')),
        React.createElement('input', {
          type: 'password',
          autoComplete: 'new-password',
          spellCheck: false,
          placeholder: 'am_…',
          value: key,
          style: styles.input,
          onChange: (event) => { setKey(event.target.value) },
          onKeyDown: (event) => {
            if (event.key === 'Enter') void submit()
          },
        }),
        React.createElement('span', { style: styles.hint }, t('apiKeyHint')),
        failed
          ? React.createElement('p', { style: styles.error, role: 'alert' }, `${t('promptFailed')} ${failure}`)
          : null,
        React.createElement(
          'div',
          { style: styles.dialogActions },
          typeof onDismiss === 'function'
            ? React.createElement('button', { type: 'button', style: styles.secondary, onClick: onDismiss }, t('promptLater'))
            : null,
          typeof onOpenDetails === 'function'
            ? React.createElement('button', {
                type: 'button',
                style: styles.secondary,
                onClick: () => { if (typeof onDismiss === 'function') onDismiss(); onOpenDetails() },
              }, t('activationOpen'))
            : null,
          React.createElement(
            'button',
            {
              type: 'button',
              style: styles.button,
              disabled: busy || key.trim().length === 0,
              onClick: () => { void submit() },
            },
            busy ? t('saving') : t('save'),
          ),
        ),
      )
    }

    /** The AgentMail configuration card. */
    function AgentMailSettingsPage(props) {
      const { t, forms, mirror, writer } = props
      const faces = React.useMemo(
        () => [forms.tools, forms.identity, forms.approval, forms.inbound, mirror],
        [forms, mirror],
      )
      useLiveFaces(faces)

      const primary = firstReady(forms) || forms.tools.getSnapshot()
      // The draft stays unset until the first edit, so every render derives it
      // from the values the Host currently serves — including after a save,
      // when `form.mutate` has already folded the accepted section back in.
      const [draft, setDraft] = React.useState(null)
      const [busy, setBusy] = React.useState(false)
      const [notice, setNotice] = React.useState(null)

      if (primary.status === 'loading') {
        return React.createElement('p', { style: styles.hint }, t('loading'))
      }
      if (primary.status === 'unavailable') {
        return React.createElement('p', { style: styles.hint }, t('unavailable'))
      }

      const planTargets = allForms(forms)
      const current = draft === null ? draftOf(forms) : draft
      const set = (key, value) => {
        setDraft({ ...current, [key]: value })
      }

      const save = async () => {
        setBusy(true)
        setNotice(null)
        const key = current.apiKey.trim()
        const inbox = current.inboxId.trim()
        const recipients = current.allowedRecipients
          .split(/[\n,]+/)
          .map(entry => entry.trim())
          .filter(entry => entry.length > 0)

        const connection = []
        if (key.length > 0) connection.push({ op: 'set', path: ['apiKey'], value: key })
        connection.push({ op: 'set', path: ['inboxId'], value: inbox })
        connection.push({ op: 'set', path: ['autoCreateInbox'], value: current.autoCreateInbox })
        const policy = [
          { op: 'set', path: ['requireApprovalForSend'], value: current.requireApprovalForSend },
          { op: 'set', path: ['allowedRecipients'], value: recipients },
        ]
        const watch = [
          { op: 'set', path: ['inbound', 'mode'], value: current.mode },
          { op: 'set', path: ['inbound', 'wakeIdleAgent'], value: current.wakeIdleAgent },
        ]
        const plan = [
          [ROW.tools, connection],
          [ROW.identity, connection.concat(policy)],
          [ROW.approval, policy],
          [ROW.inbound, connection.concat(watch)],
        ]

        try {
          const revisions = await writer.freshRevisions()
          let accepted = 0
          for (const [ns, ops] of plan) {
            if (await writer.write(ns, ops, revisions)) accepted += 1
          }
          if (accepted === 0) throw new Error('no writable AgentMail namespace is served')
          setDraft(null)
          setNotice({ kind: 'ok', text: t('saved') })
        } catch (error) {
          const detail = error instanceof Error ? error.message : String(error)
          setNotice({ kind: 'error', text: `${t('failed')} ${detail}` })
        } finally {
          setBusy(false)
        }
      }

      const configured = apiKeyConfigured(mirror)
      const writable = planTargets.some(form => {
        const snapshot = form.getSnapshot()
        return snapshot.status === 'ready' && snapshot.writable === true
      })

      return React.createElement(
        'section',
        { style: styles.section, 'data-agentmail-settings': '' },
        React.createElement(
          'div',
          { style: styles.head },
          React.createElement('h4', { style: styles.title }, t('title')),
          React.createElement(
            'span',
            { style: configured ? styles.badgeOk : styles.badgeWarn },
            configured ? t('statusConfigured') : t('statusWaiting'),
          ),
        ),
        React.createElement('p', { style: styles.intro }, t('intro')),
        field(
          t('apiKey'),
          React.createElement('input', {
            type: 'password',
            autoComplete: 'new-password',
            spellCheck: false,
            placeholder: configured ? t('apiKeyKeep') : 'am_…',
            value: current.apiKey,
            style: styles.input,
            onChange: event => { set('apiKey', event.target.value) },
          }),
          t('apiKeyHint'),
        ),
        field(
          t('inboxId'),
          React.createElement('input', {
            type: 'text',
            spellCheck: false,
            placeholder: 'agent@acme.com',
            value: current.inboxId,
            style: styles.input,
            onChange: event => { set('inboxId', event.target.value) },
          }),
          t('inboxIdHint'),
        ),
        React.createElement(
          'label',
          { style: styles.checkRow },
          React.createElement('input', {
            type: 'checkbox',
            'data-field': 'autoCreateInbox',
            checked: current.autoCreateInbox,
            onChange: event => { set('autoCreateInbox', event.target.checked) },
          }),
          t('autoCreateInbox'),
        ),
        React.createElement(
          'label',
          { style: styles.checkRow },
          React.createElement('input', {
            type: 'checkbox',
            'data-field': 'requireApprovalForSend',
            checked: current.requireApprovalForSend,
            onChange: event => { set('requireApprovalForSend', event.target.checked) },
          }),
          t('requireApproval'),
        ),
        field(
          t('allowedRecipients'),
          React.createElement('textarea', {
            rows: 3,
            spellCheck: false,
            value: current.allowedRecipients,
            style: { ...styles.input, resize: 'vertical', minHeight: '64px' },
            onChange: event => { set('allowedRecipients', event.target.value) },
          }),
          t('allowedRecipientsHint'),
        ),
        field(
          t('inboundMode'),
          React.createElement(
            'select',
            {
              value: current.mode,
              'data-field': 'inboundMode',
              style: styles.input,
              onChange: event => { set('mode', event.target.value) },
            },
            React.createElement('option', { value: 'websocket' }, t('inboundModeWebsocket')),
            React.createElement('option', { value: 'poll' }, t('inboundModePoll')),
            React.createElement('option', { value: 'off' }, t('inboundModeOff')),
          ),
        ),
        React.createElement(
          'label',
          { style: styles.checkRow },
          React.createElement('input', {
            type: 'checkbox',
            'data-field': 'wakeIdleAgent',
            checked: current.wakeIdleAgent,
            onChange: event => { set('wakeIdleAgent', event.target.checked) },
          }),
          t('wakeIdle'),
        ),
        React.createElement(
          'div',
          { style: styles.footer },
          React.createElement(
            'button',
            {
              type: 'button',
              style: styles.button,
              disabled: busy || !writable,
              title: writable ? undefined : t('unavailable'),
              onClick: () => { void save() },
            },
            busy ? t('saving') : t('save'),
          ),
          notice === null
            ? null
            : React.createElement(
                'p',
                { style: styles.notice, role: 'status' },
                notice.text,
              ),
        ),
      )
    }

    return {
      inject: ['slots', 'locale', 'configForms', 'remote', 'remote.settings'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en, ru }), 'agentmail: dictionaries')
        const t = ctx.locale.bind(NS)
        const forms = {
          tools: ctx.configForms.get(ROW.tools),
          identity: ctx.configForms.get(ROW.identity),
          approval: ctx.configForms.get(ROW.approval),
          inbound: ctx.configForms.get(ROW.inbound),
        }
        ctx.effect(() => () => {
          for (const form of Object.values(forms)) void form.dispose()
        }, 'agentmail: settings forms')
        const mirror = ctx.configForms.describe()
        const byNamespace = new Map([
          [ROW.tools, forms.tools],
          [ROW.identity, forms.identity],
          [ROW.approval, forms.approval],
          [ROW.inbound, forms.inbound],
        ])
        const writer = createWriter(ctx, byNamespace, mirror)
        ctx.effect(() => ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: 'dsh-agentmail',
          locale: NS,
          inject: () => ({ t, forms, mirror, writer }),
        }, AgentMailSettingsPage)), 'agentmail: settings page')
        // The prompt is frame-wide and shows itself; the activation banner is
        // the guidance the Plugins page renders right after enabling the bundle.
        ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'agentmail-key-prompt',
          order: 10,
          locale: NS,
          inject: () => ({ t, forms, mirror, writer }),
        }, AgentMailKeyPrompt)), 'agentmail: key prompt')
        ctx.effect(() => ctx.slots.inject('plugins.bundle.activation', () => ctx.slots.register({
          name: 'plugins.bundle.activation',
          key: 'dsh-agentmail',
          locale: NS,
          inject: () => ({ t, forms, mirror, writer }),
        }, AgentMailActivation)), 'agentmail: activation prompt')
      },
    }
  },
})
