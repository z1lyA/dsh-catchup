/**
 * dsh-catchup — client half.
 *
 * One thing only: a section in the session row's hover card that says what this
 * session is, what is happening in it, and how it stands — three sentences, one
 * paragraph.
 *
 * The card already opens after 800ms. This section stays empty for another 300ms:
 * passing the pointer over the list should show nothing and cost nothing; staying
 * put is the statement that you want to read this session.
 *
 * Everything the card needs comes from one Host call (api/session-digest), cached
 * per session and only recomputed when the session has moved on.
 */
window.__ModuleLoader__.load({
  id: 'dsh-catchup',
  factory: (require) => {
    const React = require('react')
    const h = React.createElement

    const NS = 'catchup'
    const ID = 'dsh-catchup-hover'
    const STYLE_ID = 'dsh-catchup-style'
    const DWELL_MS = 300
    const GIVE_UP_MS = 8000

    const ZH = {
      reading: '读取中',
      failed: '读取失败',
      timeout: '超时 8 秒',
    }
    const EN = {
      reading: 'reading',
      failed: 'failed',
      timeout: 'timed out after 8s',
    }

    // #region logic
    // Pure helpers, lifted out of this bundle by test/logic.test.mjs.
    function decodeDigest(payload) {
      if (!payload || typeof payload !== 'object') return null
      const raw = payload.card
      if (!raw || typeof raw !== 'object') return null
      const part = (value) => (typeof value === 'string' ? value.trim() : '')
      const what = part(raw.what)
      const doing = part(raw.doing)
      const state = part(raw.state)
      if (what === '' || doing === '' || state === '') return null
      return { what, doing, state }
    }

    /** One sentence, no doubled punctuation when the model already ended it. */
    function tidySentence(text) {
      const s = String(text === undefined || text === null ? '' : text).replace(/\s+/g, ' ').trim()
      if (s === '') return ''
      return /[。！？.!?]$/.test(s) ? s : s + '。'
    }
    // #endregion logic

    // ------------------------------------------------------------------- style

    const CSS = [
      '.dsh-catchup{',
      'font-size:12.5px;line-height:1.6;letter-spacing:.01em;color:inherit;}',
      '.dsh-catchup .cu-line{margin:0;display:-webkit-box;-webkit-line-clamp:6;-webkit-box-orient:vertical;overflow:hidden;}',
      '.dsh-catchup b{font-weight:600;}',
      '.dsh-catchup .cu-wait,.dsh-catchup .cu-fail{display:flex;align-items:center;gap:6px;color:color-mix(in oklab,currentColor 62%,transparent);}',
      '.dsh-catchup .cu-spin{width:10px;height:10px;flex:0 0 auto;color:color-mix(in oklab,currentColor 70%,transparent);animation:dsh-catchup-spin .9s linear infinite;}',
      '@keyframes dsh-catchup-spin{to{transform:rotate(360deg)}}',
    ].join('')

    function ensureStyle() {
      if (typeof document === 'undefined' || !document.head) return () => {}
      if (document.getElementById(STYLE_ID)) return () => {}
      const el = document.createElement('style')
      el.id = STYLE_ID
      el.textContent = CSS
      document.head.appendChild(el)
      return () => {
        if (el.parentNode) el.parentNode.removeChild(el)
      }
    }

    // -------------------------------------------------------------------- view

    function HoverLine(props) {
      const sid = props.sessionId
      const t = props.t
      const [phase, setPhase] = React.useState('idle')
      const [card, setCard] = React.useState(null)
      const [reason, setReason] = React.useState('')

      React.useEffect(() => {
        if (typeof fetch !== 'function' || typeof location === 'undefined') return undefined
        let cancelled = false
        let settled = false
        const controller = new AbortController()
        let giveUp = null

        const timer = setTimeout(() => {
          setPhase('loading')
          giveUp = setTimeout(() => {
            if (settled) return
            settled = true
            setReason(t('timeout'))
            setPhase('fail')
          }, GIVE_UP_MS)

          fetch('api/session-digest?sessionId=' + encodeURIComponent(sid), { signal: controller.signal })
            .then((res) => (res.ok ? res.json() : res.text().then((text) => { throw new Error(text) })))
            .then((payload) => {
              if (cancelled || settled) return
              settled = true
              clearTimeout(giveUp)
              const decoded = decodeDigest(payload)
              if (decoded === null) {
                setReason('答复里没有 card')
                setPhase('fail')
                return
              }
              setCard(decoded)
              setPhase('ok')
            })
            .catch((error) => {
              if (cancelled || settled) return
              settled = true
              clearTimeout(giveUp)
              const message = String((error && error.message) || error || '')
              setReason(message.slice(0, 200))
              setPhase('fail')
            })
        }, DWELL_MS)

        return () => {
          cancelled = true
          clearTimeout(timer)
          if (giveUp !== null) clearTimeout(giveUp)
          controller.abort()
        }
      }, [sid])

      if (phase === 'idle') return null

      if (phase === 'loading') {
        // A spinning arc, not a dot: the card's own status line already draws a dot,
        // and two identical dots read as two states.
        return h('div', { className: 'dsh-catchup' },
          h('div', { className: 'cu-wait' },
            h('svg', {
              className: 'cu-spin',
              viewBox: '0 0 24 24',
              fill: 'none',
              stroke: 'currentColor',
              strokeWidth: 3,
              strokeLinecap: 'round',
              'aria-hidden': true,
            }, h('path', { d: 'M12 3a9 9 0 1 0 9 9' })),
            h('span', null, t('reading'))))
      }

      if (phase === 'fail' || card === null) {
        const short = reason === '' ? '' : (reason.length > 36 ? reason.slice(0, 36) + '…' : reason)
        return h('div', { className: 'dsh-catchup' },
          h('div', { className: 'cu-fail', title: reason || undefined },
            t('failed') + (short === '' ? '' : '：' + short)))
      }

      return h('div', { className: 'dsh-catchup' },
        h('p', { className: 'cu-line' },
          h('span', null, tidySentence(card.what)),
          h('b', null, ' ' + tidySentence(card.doing)),
          h('span', null, ' ' + tidySentence(card.state))))
    }

    // ------------------------------------------------------------------- apply

    function apply(ctx) {
      let t = (key) => key
      try {
        if (ctx.locale && typeof ctx.locale.bind === 'function') t = ctx.locale.bind(NS)
      } catch (e) {
        console.warn('[dsh-catchup] locale bind failed', e)
      }
      try {
        ctx.effect(() => ctx.locale.register(NS, { zh: ZH, en: EN }), 'dsh-catchup: copy')
      } catch (e) {
        console.warn('[dsh-catchup] locale register failed', e)
      }
      try {
        ctx.effect(ensureStyle, 'dsh-catchup: style')
      } catch (e) {
        console.warn('[dsh-catchup] style injection failed', e)
      }
      try {
        ctx.effect(() => ctx.slots.inject('sidebar.session.row.hover', () => ctx.slots.register({
          name: 'sidebar.session.row.hover',
          id: ID,
          order: 30,
          locale: NS,
        }, HoverLine)), 'dsh-catchup: row hover')
      } catch (e) {
        console.warn('[dsh-catchup] row hover registration failed', e)
      }
    }

    const module = { exports: {} }
    module.exports.apply = apply
    module.exports.inject = ['slots', 'locale']
    return module.exports
  },
})
