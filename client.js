window.__ModuleLoader__.load({
  id: '@local/ds-token-price',
  factory(require) {
    const React = require('react')
    const { createPortal } = require('react-dom')
    const h = React.createElement
    const { useState, useEffect, useRef } = React

    const NS = 'ds-token-price'
    const ROUTE = '/api/ds-token-price/state'
    const COST_ROUTE = '/api/ds-token-price/session-cost'
    const BJ_MIN = 8 * 60

    function toMin(s) {
      const p = String(s).split(':')
      return (Number(p[0]) || 0) * 60 + (Number(p[1]) || 0)
    }
    function bjInfo(ms) {
      const d = new Date(ms + BJ_MIN * 60000)
      return {
        min: d.getUTCHours() * 60 + d.getUTCMinutes(),
        wd: d.getUTCDay(),
        date: d.toISOString().slice(0, 10),
      }
    }
    function bjDayStartMs(ms) {
      return Date.parse(bjInfo(ms).date + 'T00:00:00+08:00')
    }
    function isPeakDay(wd, date, cfg) {
      const weekdays = Array.isArray(cfg.weekdays) ? cfg.weekdays : [1, 2, 3, 4, 5]
      if (weekdays.indexOf(wd) < 0) return false
      const holidays = Array.isArray(cfg.holidays) ? cfg.holidays : []
      return holidays.indexOf(date) < 0
    }
    function peakWindows(cfg) {
      const ws = Array.isArray(cfg.peakHours) ? cfg.peakHours : []
      return ws
        .map(w => ({ s: toMin(w.start), e: toMin(w.end) }))
        .sort((a, b) => a.s - b.s)
    }
    function isPeak(ms, cfg) {
      const b = bjInfo(ms)
      if (!isPeakDay(b.wd, b.date, cfg)) return false
      return peakWindows(cfg).some(w => b.min >= w.s && b.min < w.e)
    }
    function nextBoundary(ms, cfg) {
      const ws = peakWindows(cfg)
      if (!ws.length) return ms + 86400000
      const b = bjInfo(ms)
      if (isPeak(ms, cfg)) {
        for (const w of ws) {
          if (b.min >= w.s && b.min < w.e) return bjDayStartMs(ms) + w.e * 60000
        }
        return ms + 60000
      }
      for (let day = 0; day <= 21; day++) {
        const dayStart = bjDayStartMs(ms) + day * 86400000
        const info = bjInfo(dayStart)
        if (isPeakDay(info.wd, info.date, cfg)) {
          for (const w of ws) {
            const t = dayStart + w.s * 60000
            if (t > ms) return t
          }
        }
      }
      return ms + 86400000
    }

    function fmtDur(ms) {
      ms = Math.max(0, Math.floor(ms / 1000))
      const hh = Math.floor(ms / 3600)
      const mm = Math.floor((ms % 3600) / 60)
      const ss = ms % 60
      const p = x => String(x).padStart(2, '0')
      return hh > 0 ? `${hh}:${p(mm)}:${p(ss)}` : `${mm}:${p(ss)}`
    }
    function activeLang() {
      if (typeof document === 'undefined') return 'en'
      const lang = document.documentElement && document.documentElement.lang
      return typeof lang === 'string' && lang ? lang : 'en'
    }
    function fmtMoney(n) {
      if (n === null || n === undefined || !isFinite(n)) return '—'
      return n.toLocaleString(activeLang(), { maximumFractionDigits: 2 })
    }
    function fmtInt(n) {
      if (n === null || n === undefined || !isFinite(n)) return '—'
      return n.toLocaleString(activeLang())
    }
    function toRub(cny, rate, mult) {
      if (cny === null || cny === undefined || !isFinite(cny)) return null
      if (!rate || typeof rate.value !== 'number') return null
      return cny * rate.value * (mult || 1)
    }

    /** English fallback for error and loading states and pre-dictionary frames. */
    const FALLBACK_UI = {
      'pill.loading': '…',
      'pill.retry': 'Price unavailable · retry',
      'pill.title': 'Token price and off-peak timer',
      'pop.rateUnavailable': 'Exchange rate unavailable',
      'pop.refresh': 'Refresh',
      'pop.stale': 'Rate not refreshed — showing the last known data',
      'pop.balance': 'Balance: {amount} ₽',
      'pop.sessionCost': 'Session: {amount} ₽',
      'pop.sessionTokens': '{n} tokens',
      'pop.sessionNone': 'Session cost unavailable',
      'toast.peak': 'Peak period started — prices ×2',
      'toast.offPeak': 'Off-peak period — prices ×0.5',
    }

    function translator(t) {
      const base = typeof t === 'function' ? t : key => key
      return (key, params) => {
        const text = base(key, params)
        if (text !== key) return text
        const fallback = FALLBACK_UI[key]
        return fallback === undefined ? key : fallback
      }
    }

    const CSS = `
      .dtp-pill{display:inline-flex;align-items:center;gap:8px;padding:4px 10px;border-radius:999px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary);font-size:12px;line-height:18px;cursor:pointer;font-family:inherit;vertical-align:middle}
      .dtp-pill:hover{border-color:var(--dsw-alias-border-l2)}
      .dtp-pill.dtp-error{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
      .dtp-dot{width:8px;height:8px;border-radius:50%;flex:none}
      .dtp-peak .dtp-dot{background:var(--dsw-alias-state-error-primary)}
      .dtp-off .dtp-dot{background:var(--dsw-alias-state-success-primary)}
      .dtp-status{font-weight:600;white-space:nowrap}
      .dtp-count{color:var(--dsw-alias-label-secondary);font-variant-numeric:tabular-nums;white-space:nowrap}
      .dtp-price{color:var(--dsw-alias-label-secondary);white-space:nowrap}
      .dtp-price b{color:var(--dsw-alias-label-primary);font-weight:600}
      .dtp-model{color:var(--dsw-alias-label-secondary);white-space:nowrap}
      .dtp-anchor{position:fixed;left:12px;bottom:80px;z-index:900;pointer-events:none;max-width:42vw}
      .dtp-anchor > *{pointer-events:auto}
      .dtp-card{display:flex;flex-direction:column;gap:2px;align-items:flex-start;width:224px;max-width:100%;padding:8px 10px;border-radius:12px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);color:var(--dsw-alias-label-primary);font-size:12px;line-height:1.35;font-family:inherit;text-align:left;cursor:pointer}
      .dtp-card:hover{border-color:var(--dsw-alias-border-l2)}
      .dtp-card.dtp-card-error{border-color:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-state-error-primary)}
      .dtp-card-head{display:flex;align-items:center;gap:6px;white-space:nowrap}
      .dtp-card .dtp-price{color:var(--dsw-alias-label-secondary);white-space:nowrap}
      .dtp-card .dtp-price b{color:var(--dsw-alias-label-primary);font-weight:600}
      .dtp-card .dtp-muted{color:var(--dsw-alias-label-secondary)}
      .dtp-card-account{color:var(--dsw-alias-label-secondary);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
      .dtp-pop{position:fixed;z-index:1000;background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l2);border-radius:10px;padding:12px 14px;width:432px;max-width:calc(100vw - 24px);overflow:auto;font-size:12px;color:var(--dsw-alias-label-primary);font-family:inherit;text-align:left}
      .dtp-pop h4{margin:10px 0 4px;font-size:13px}
      .dtp-pop h4:first-child{margin-top:0}
      .dtp-pop table{width:100%;border-collapse:collapse;margin:4px 0}
      .dtp-pop th,.dtp-pop td{padding:3px 6px;text-align:right;border-bottom:1px solid var(--dsw-alias-border-l1);white-space:nowrap}
      .dtp-pop th:first-child,.dtp-pop td:first-child{text-align:left}
      .dtp-pop th{color:var(--dsw-alias-label-secondary);font-weight:500}
      .dtp-pop .on{background:var(--dsw-alias-bg-layer-2)}
      .dtp-pop .sec{color:var(--dsw-alias-label-secondary)}
      .dtp-meta{color:var(--dsw-alias-label-secondary);margin-top:10px;line-height:1.5}
      .dtp-meta .dtp-stale{font-style:italic}
      .dtp-account{color:var(--dsw-alias-label-primary);margin-top:8px;line-height:1.5}
      .dtp-account b{font-weight:600}
      .dtp-account .dtp-muted{color:var(--dsw-alias-label-secondary);font-weight:400}
      .dtp-refresh{margin-top:6px;padding:2px 10px;border-radius:6px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary);font:inherit;font-size:11px;cursor:pointer}
      .dtp-refresh:hover{border-color:var(--dsw-alias-border-l2)}
      .dtp-refresh:disabled{opacity:.6;cursor:default}
      .dtp-toast{position:fixed;top:16px;right:16px;z-index:1100;max-width:340px;padding:10px 14px;border-radius:10px;background:var(--dsw-alias-bg-overlay);border:1px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-primary);font-size:13px;line-height:1.4;font-family:inherit}
      .dtp-toast.dtp-toast-peak{border-left:3px solid var(--dsw-alias-state-error-primary)}
      .dtp-toast.dtp-toast-off{border-left:3px solid var(--dsw-alias-state-success-primary)}
    `

    function Root({ t, registerLocales, sessionId }) {
      const tr = translator(t)
      const register = typeof registerLocales === 'function' ? registerLocales : () => {}
      const [data, setData] = useState(null)
      const [error, setError] = useState(null)
      const [loading, setLoading] = useState(true)
      const [cost, setCost] = useState(null)
      const [balance, setBalance] = useState(null)
      const [now, setNow] = useState(Date.now())
      const [open, setOpen] = useState(false)
      const [rect, setRect] = useState(null)
      const [toast, setToast] = useState(null)
      const anchorRef = useRef(null)
      const popRef = useRef(null)
      const aliveRef = useRef(true)
      const prevPeakRef = useRef(null)

      async function load() {
        try {
          const res = await fetch(ROUTE, { cache: 'no-store' })
          if (!res.ok) throw new Error('HTTP ' + res.status)
          const payload = await res.json()
          if (!aliveRef.current) return
          if (payload && payload.locales) register(payload.locales)
          setData(payload)
          setError(null)
        } catch (e) {
          if (aliveRef.current) setError((e && e.message) || String(e))
        } finally {
          if (aliveRef.current) setLoading(false)
        }
      }

      function reload() {
        setLoading(true)
        load()
      }

      async function loadCost() {
        if (!sessionId) return
        try {
          const res = await fetch(COST_ROUTE + '?sessionId=' + encodeURIComponent(String(sessionId)), { cache: 'no-store' })
          if (!res.ok) return
          const payload = await res.json()
          if (aliveRef.current) {
            setCost(payload ? payload.cost : null)
            setBalance(payload && payload.balance ? payload.balance.cny : null)
          }
        } catch {
          /* the cost strip is optional */
        }
      }

      useEffect(() => {
        aliveRef.current = true
        load()
        const rateTimer = setInterval(reload, 30 * 60 * 1000)
        const tick = setInterval(() => setNow(Date.now()), 1000)
        return () => {
          aliveRef.current = false
          clearInterval(rateTimer)
          clearInterval(tick)
        }
      }, [])

      useEffect(() => {
        if (!sessionId) return
        loadCost()
        const costTimer = setInterval(loadCost, 20 * 1000)
        return () => clearInterval(costTimer)
      }, [sessionId])

      useEffect(() => {
        if (!open) return
        function onKey(e) {
          if (e.key === 'Escape') setOpen(false)
        }
        function onDown(e) {
          const anchor = anchorRef.current
          const pop = popRef.current
          if (anchor && anchor.contains(e.target)) return
          if (pop && pop.contains(e.target)) return
          setOpen(false)
        }
        document.addEventListener('keydown', onKey)
        document.addEventListener('mousedown', onDown)
        return () => {
          document.removeEventListener('keydown', onKey)
          document.removeEventListener('mousedown', onDown)
        }
      }, [open])

      useEffect(() => {
        if (!toast) return
        const timer = setTimeout(() => setToast(null), 6000)
        return () => clearTimeout(timer)
      }, [toast])

      const cfg = data ? data.config : null
      const rate = data ? data.rate : null
      const mult = cfg && typeof cfg.rateMultiplier === 'number' ? cfg.rateMultiplier : 1

      // Detect a peak↔off-peak transition and surface a transient notice.
      useEffect(() => {
        if (!cfg) return
        const peakNow = isPeak(now, cfg)
        if (prevPeakRef.current === null) {
          prevPeakRef.current = peakNow
          return
        }
        if (prevPeakRef.current !== peakNow) {
          prevPeakRef.current = peakNow
          setToast(peakNow ? 'peak' : 'off')
        }
      }, [now, cfg])

      function toggle() {
        if (!open && anchorRef.current) {
          const r = anchorRef.current.getBoundingClientRect()
          setRect({ left: r.left, top: r.top })
        }
        setOpen(o => !o)
      }

      const balanceRub = balance ? toRub(balance.cny, rate, mult) : null
      const costRub = cost ? toRub(cost.cny, rate, mult) : null
      const tokensTotal = cost && cost.tokens ? (cost.tokens.total || 0) : null

      let card
      if (!cfg) {
        if (error) {
          card = h(
            'button',
            {
              ref: anchorRef,
              type: 'button',
              className: 'dtp-card dtp-card-error',
              title: tr('pill.retry'),
              onClick: reload,
            },
            h('span', { className: 'dtp-status', role: 'status' }, tr('pill.retry')),
          )
        } else {
          card = h('div', { className: 'dtp-card' }, h('span', { className: 'dtp-count' }, tr('pill.loading')))
        }
      } else {
        const isPeakNow = isPeak(now, cfg)
        const remainMs = nextBoundary(now, cfg) - now
        const models = Array.isArray(cfg.models) ? cfg.models : []
        const primary = models.find(m => String(m.id) === String(cfg.primaryModel)) || models[0]
        let yen = null
        if (primary && primary.prices && primary.prices.output) {
          yen = primary.prices.output[isPeakNow ? 'peak' : 'offPeak']
        }
        const rub = toRub(yen, rate, mult)
        const accountLine = [
          balanceRub !== null ? tr('pop.balance', { amount: fmtMoney(balanceRub) }) : null,
          costRub !== null ? tr('pop.sessionCost', { amount: fmtMoney(costRub) }) : null,
        ].filter(Boolean).join(' · ')
        card = h(
          'button',
          {
            ref: anchorRef,
            type: 'button',
            className: 'dtp-card ' + (isPeakNow ? 'dtp-peak' : 'dtp-off'),
            'aria-expanded': open,
            'aria-haspopup': 'dialog',
            'aria-controls': 'dtp-popover',
            title: tr('pill.title'),
            onClick: toggle,
          },
          h('span', { className: 'dtp-card-head' },
            h('span', { className: 'dtp-dot' }),
            h('span', { className: 'dtp-status' }, isPeakNow ? tr('pill.statusPeak') : tr('pill.statusOffPeak')),
            h('span', { className: 'dtp-count' },
              isPeakNow ? tr('pill.toOffPeak', { time: fmtDur(remainMs) }) : tr('pill.remaining', { time: fmtDur(remainMs) })),
          ),
          h('span', { className: 'dtp-price' },
            h('b', null, rub === null ? '—' : tr('pill.price', { price: fmtMoney(rub) })),
            h('span', { className: 'dtp-muted' }, ' · ' + tr('pill.priceYuan', { yen: yen === null ? '—' : fmtMoney(yen) })),
          ),
          primary ? h('span', { className: 'dtp-model' }, primary.label || primary.id) : null,
          accountLine ? h('span', { className: 'dtp-card-account' }, accountLine) : null,
        )
      }

      let popover = null
      if (open && rect && cfg) {
        const isPeakNow = isPeak(now, cfg)
        const models = Array.isArray(cfg.models) ? cfg.models : []
        const rateLine =
          rate && typeof rate.value === 'number'
            ? (mult !== 1
              ? tr('pop.rateMult', { rate: fmtMoney(rate.value), mult: fmtMoney(mult) })
              : tr('pop.rate', { rate: fmtMoney(rate.value) }))
            : tr('pop.rateUnavailable')
        const rows = [
          ['row.inputMiss', 'inputCacheMiss'],
          ['row.inputHit', 'inputCacheHit'],
          ['row.output', 'output'],
        ]
        const modelBlocks = models.map(m => {
          const p = m.prices || {}
          return h(
            'div',
            { key: String(m.id) },
            h('h4', null, m.label || m.id),
            h('table', null,
              h('thead', null,
                h('tr', null,
                  h('th', null, ''),
                  h('th', { className: isPeakNow ? undefined : 'on' }, tr('col.offPeak')),
                  h('th', { className: isPeakNow ? 'on' : undefined }, tr('col.peak')),
                ),
              ),
              h('tbody', null, rows.map(r => {
                const price = p[r[1]]
                if (!price) return null
                const off = toRub(price.offPeak, rate, mult)
                const pk = toRub(price.peak, rate, mult)
                return h('tr', { key: r[0] },
                  h('td', null, tr(r[0])),
                  h('td', { className: isPeakNow ? undefined : 'on' },
                    h('div', null, off === null ? '—' : tr('pill.price', { price: fmtMoney(off) })),
                    h('div', { className: 'sec' }, tr('pill.priceYuan', { yen: fmtMoney(price.offPeak) })),
                  ),
                  h('td', { className: isPeakNow ? 'on' : undefined },
                    h('div', null, pk === null ? '—' : tr('pill.price', { price: fmtMoney(pk) })),
                    h('div', { className: 'sec' }, tr('pill.priceYuan', { yen: fmtMoney(price.peak) })),
                  ),
                )
              })),
            ),
          )
        })
        const left = Math.max(8, Math.min(rect.left, (typeof window !== 'undefined' ? window.innerWidth : 1000) - 440))
        popover = createPortal(
          h('div', {
            ref: popRef,
            id: 'dtp-popover',
            className: 'dtp-pop',
            role: 'dialog',
            'aria-labelledby': 'dtp-pop-title',
            style: {
              left,
              top: rect.top - 8,
              transform: 'translateY(-100%)',
              maxHeight: Math.max(120, rect.top - 16) + 'px',
            },
          },
            h('h4', { id: 'dtp-pop-title' }, tr('pop.title')),
            ...modelBlocks,
            h('div', { className: 'dtp-account' },
              balanceRub !== null
                ? h('div', null, h('b', null, tr('pop.balance', { amount: fmtMoney(balanceRub) })))
                : null,
              cost && cost.cny !== null && cost.cny !== undefined
                ? h('div', null,
                    h('b', null, tr('pop.sessionCost', { amount: costRub === null ? '—' : fmtMoney(costRub) })),
                    tokensTotal !== null ? h('span', { className: 'dtp-muted' }, ' · ' + tr('pop.sessionTokens', { n: fmtInt(tokensTotal) })) : null,
                  )
                : h('div', { className: 'dtp-muted' }, tr('pop.sessionNone')),
            ),
            h('div', { className: 'dtp-meta' },
              h('div', null, rateLine + (rate && rate.date ? ' · ' + String(rate.date).slice(0, 10) : '')),
              error ? h('div', { className: 'dtp-stale', role: 'status' }, tr('pop.stale')) : null,
              h('div', null, tr('pop.schedule')),
              h('button', { type: 'button', className: 'dtp-refresh', onClick: () => { reload(); loadCost() }, disabled: loading }, tr('pop.refresh')),
            ),
          ),
          document.body,
        )
      }

      const toastEl = toast
        ? createPortal(
            h('div', { className: 'dtp-toast dtp-toast-' + toast, role: 'status' }, tr(toast === 'peak' ? 'toast.peak' : 'toast.offPeak')),
            document.body,
          )
        : null

      const anchored = createPortal(h('div', { className: 'dtp-anchor' }, card), document.body)
      return h(React.Fragment, null, h('style', null, CSS), anchored, popover, toastEl)
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        const registered = new Set()
        const disposers = []

        function registerLocales(locales) {
          if (!locales || typeof locales !== 'object') return
          for (const lang of Object.keys(locales)) {
            if (registered.has(lang)) continue
            const dict = locales[lang]
            if (!dict || typeof dict !== 'object' || Array.isArray(dict)) continue
            if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})?$/.test(lang)) continue
            try {
              disposers.push(ctx.locale.register(NS, lang, dict))
              registered.add(lang)
            } catch (err) {
              console.warn('[ds-token-price] locale "' + lang + '" not registered:', err)
            }
          }
        }

        ctx.effect(() => () => {
          for (const dispose of disposers.splice(0)) {
            try { dispose() } catch (err) { console.warn('[ds-token-price] locale disposer failed:', err) }
          }
          registered.clear()
        })

        ctx.slots.inject('conversation.composer.dock', () =>
          ctx.slots.register(
            {
              name: 'conversation.composer.dock',
              id: 'token-price',
              order: 3,
              locale: NS,
              inject: () => ({ registerLocales }),
            },
            Root,
          ),
        )
      },
    }
  },
})
