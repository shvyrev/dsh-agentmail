/**
 * dsh-agentmail browser half: the AgentMail configuration card on the plugin's
 * page in DSH → Plugins → Installed plugins.
 *
 * The page is registered into the Plugins page's `plugins.bundle.config` slot
 * for the `dsh-agentmail` package. DSH renders no generic form of its own for a
 * plugin's Config, and the settings service only accepts writes for fields the
 * schema declares `.volatile()` — which is why the four row namespaces expose
 * exactly the fields edited here. Reads come from the shared settings mirror
 * (`configForms.describe()`), writes are path operations fenced by the
 * namespace revision, and a saved key reaches the running plugins without a
 * remount.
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

    /** The row whose config carries the fields this page edits first. */
    const PRIMARY = ROW.tools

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
        color: 'var(--dsw-alias-label-on-color, #fff)',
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

    /** The editable draft derived from one served section. */
    function draftOf(value) {
      const inbound = value.inbound || {}
      return {
        apiKey: '',
        inboxId: typeof value.inboxId === 'string' ? value.inboxId : '',
        autoCreateInbox: value.autoCreateInbox !== false,
        requireApprovalForSend: value.requireApprovalForSend !== false,
        allowedRecipients: Array.isArray(value.allowedRecipients) ? value.allowedRecipients.join('\n') : '',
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

    /** The AgentMail configuration card. */
    function AgentMailSettingsPage(props) {
      const { t, forms, mirror } = props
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

      const planTargets = [forms.tools, forms.identity, forms.approval, forms.inbound]
      const current = draft === null ? draftOf(primary.value || {}) : draft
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
          [forms.tools, connection],
          [forms.identity, connection.concat(policy)],
          [forms.approval, policy],
          [forms.inbound, connection.concat(watch)],
        ]

        try {
          let attempted = 0
          for (const [form, ops] of plan) {
            const snapshot = form.getSnapshot()
            if (snapshot.status !== 'ready' || snapshot.writable !== true) continue
            attempted += 1
            const accepted = await form.mutate(ops, snapshot.revision)
            if (!accepted) throw new Error('settings write refused')
          }
          if (attempted === 0) throw new Error('no writable AgentMail namespace is served')
          setDraft(null)
          setNotice({ kind: 'ok', text: t('saved') })
        } catch (_error) {
          setNotice({ kind: 'error', text: t('failed') })
        } finally {
          setBusy(false)
        }
      }

      const configured = secretIsSet(mirror, ROW.tools) || secretIsSet(mirror, ROW.inbound)
        || secretIsSet(mirror, ROW.identity)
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
      inject: ['slots', 'locale', 'configForms'],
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
        ctx.effect(() => ctx.slots.inject('plugins.bundle.config', () => ctx.slots.register({
          name: 'plugins.bundle.config',
          key: 'dsh-agentmail',
          locale: NS,
          inject: () => ({ t, forms, mirror }),
        }, AgentMailSettingsPage)), 'agentmail: settings page')
      },
    }
  },
})
