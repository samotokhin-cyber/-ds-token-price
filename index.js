/**
 * Host half of the token-price bundle.
 * Fetches the CNY→RUB rate from the Central Bank of Russia (server-side, no CORS),
 * the DeepSeek wallet balance, serves the UI dictionaries from locale/*.json, and
 * computes the current session's actual spend from committed token usage, all on
 * same-origin routes that the Client half polls.
 */

import { readdirSync, readFileSync } from 'node:fs'

const RATE_URL = 'https://www.cbr-xml-daily.ru/daily_json.js'
const RATE_TTL_MS = 6 * 60 * 60 * 1000
const BALANCE_TTL_MS = 5 * 60 * 1000
const LOCALE_DIR = new URL('./locale/', import.meta.url)
const LOCALE_FILE = /^([a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?)\.json$/
const ACCOUNT_VERSION = '0.2.2'
const TZ_OFFSET_SECONDS = -180 * 60

const PEAK_HOURS = [
  { start: '09:00', end: '12:00' },
  { start: '14:00', end: '18:00' },
]
const WEEKDAYS = [1, 2, 3, 4, 5]

/** Chinese public holidays (Beijing dates) for 2026–2027, per the State Council notices. */
const HOLIDAY_RANGES = [
  ['2026-01-01', '2026-01-03'],
  ['2026-02-15', '2026-02-23'],
  ['2026-04-04', '2026-04-06'],
  ['2026-05-01', '2026-05-05'],
  ['2026-06-19', '2026-06-21'],
  ['2026-09-25', '2026-09-27'],
  ['2026-10-01', '2026-10-07'],
  ['2027-01-01', '2027-01-03'],
  ['2027-02-05', '2027-02-13'],
  ['2027-04-03', '2027-04-05'],
  ['2027-05-01', '2027-05-05'],
  ['2027-06-09', '2027-06-09'],
  ['2027-09-15', '2027-09-15'],
  ['2027-10-01', '2027-10-07'],
]

function expandRanges(ranges) {
  const dates = []
  for (const [from, to] of ranges) {
    const start = Date.parse(from + 'T00:00:00Z')
    const end = Date.parse(to + 'T00:00:00Z')
    for (let t = start; t <= end; t += 86400000) {
      dates.push(new Date(t).toISOString().slice(0, 10))
    }
  }
  return dates
}

const DEFAULT_HOLIDAYS = expandRanges(HOLIDAY_RANGES)

const DEFAULT_MODELS = [
  {
    id: 'deepseek-flash',
    label: 'DeepSeek Flash',
    prices: {
      inputCacheHit: { offPeak: 0.02, peak: 0.04 },
      inputCacheMiss: { offPeak: 1.0, peak: 2.0 },
      output: { offPeak: 4.0, peak: 8.0 },
    },
  },
  {
    id: 'deepseek-v4-pro',
    label: 'DeepSeek V4 Pro',
    prices: {
      inputCacheHit: { offPeak: 0.15, peak: 0.3 },
      inputCacheMiss: { offPeak: 4.5, peak: 9.0 },
      output: { offPeak: 13.5, peak: 27.0 },
    },
  },
]

function normalizeConfig(config) {
  const c = config && typeof config === 'object' ? config : {}
  const models = Array.isArray(c.models) && c.models.length ? c.models : DEFAULT_MODELS
  const requested = typeof c.primaryModel === 'string' ? c.primaryModel : ''
  const primaryModel = models.some((m) => m && m.id === requested)
    ? requested
    : (models[0] && models[0].id) || ''
  return {
    rateMultiplier: typeof c.rateMultiplier === 'number' ? c.rateMultiplier : 1,
    holidays: Array.isArray(c.holidays) ? c.holidays.map(String) : DEFAULT_HOLIDAYS,
    peakHours: Array.isArray(c.peakHours) && c.peakHours.length ? c.peakHours : PEAK_HOURS,
    weekdays: Array.isArray(c.weekdays) ? c.weekdays : WEEKDAYS,
    primaryModel,
    models,
  }
}

function toMin(s) {
  const p = String(s).split(':')
  return (Number(p[0]) || 0) * 60 + (Number(p[1]) || 0)
}

function bjInfo(ms) {
  const d = new Date(ms + 8 * 60 * 60 * 1000)
  return {
    min: d.getUTCHours() * 60 + d.getUTCMinutes(),
    wd: d.getUTCDay(),
    date: d.toISOString().slice(0, 10),
  }
}

function isPeakAt(ms, cfg) {
  const b = bjInfo(ms)
  const weekdays = Array.isArray(cfg.weekdays) ? cfg.weekdays : WEEKDAYS
  if (weekdays.indexOf(b.wd) < 0) return false
  if ((cfg.holidays || []).indexOf(b.date) >= 0) return false
  return (cfg.peakHours || []).some((w) => b.min >= toMin(w.start) && b.min < toMin(w.end))
}

function findModel(cfg, modelId) {
  const models = cfg.models || []
  const exact = models.find((m) => m && String(m.id) === String(modelId))
  if (exact) return exact
  if (/flash/i.test(String(modelId))) return models.find((m) => /flash/i.test(String(m.id))) || models[0]
  return models.find((m) => String(m.id) === cfg.primaryModel) || models[0]
}

/** Read the `ui` sections of the bundle's locale/*.json files. */
function readUiDictionaries() {
  const dictionaries = {}
  let files
  try {
    files = readdirSync(LOCALE_DIR)
  } catch {
    return dictionaries
  }
  for (const name of files) {
    const match = LOCALE_FILE.exec(name)
    if (!match) continue
    try {
      const parsed = JSON.parse(readFileSync(new URL(name, LOCALE_DIR), 'utf8'))
      const ui = parsed && typeof parsed === 'object' ? parsed.ui : undefined
      if (ui && typeof ui === 'object' && !Array.isArray(ui)) dictionaries[match[1]] = ui
    } catch {
      /* a malformed locale file must not break the price route */
    }
  }
  return dictionaries
}

function costOfUsage(usage, prices, peak) {
  const tier = peak ? 'peak' : 'offPeak'
  const write = usage.cacheWriteTokens || 0
  const miss = (usage.inputTokens || 0) + write
  const hit = usage.cacheReadTokens || 0
  const out = usage.outputTokens || 0
  const p = prices || {}
  const pick = (group) => (group && typeof group[tier] === 'number' ? group[tier] : 0)
  const cny = (miss * pick(p.inputCacheMiss) + hit * pick(p.inputCacheHit) + out * pick(p.output)) / 1e6
  return { cny, hit, miss, out }
}

export const inject = ['webServer']

export function apply(ctx, config) {
  const webServer = ctx.get('webServer')
  if (webServer === undefined) return

  const cfg = normalizeConfig(config)
  const rateCache = { value: null, date: null, at: 0 }
  const balanceCache = { value: null, at: 0 }

  async function getRate() {
    const now = Date.now()
    if (rateCache.value !== null && now - rateCache.at < RATE_TTL_MS) {
      return { value: rateCache.value, date: rateCache.date }
    }
    try {
      const res = await fetch(RATE_URL)
      if (res.ok) {
        const text = await res.text()
        const data = JSON.parse(text)
        const cny = data && data.Valute && data.Valute.CNY
        if (cny && typeof cny.Value === 'number') {
          rateCache.value = cny.Value
          rateCache.date = typeof data.Date === 'string' ? data.Date : null
          rateCache.at = now
        }
      }
    } catch {
      /* keep the last known rate */
    }
    return { value: rateCache.value, date: rateCache.date }
  }

  let balanceRefreshing = false
  async function refreshBalance() {
    if (balanceRefreshing) return
    const account = ctx.get('deepseekAccount')
    if (account === undefined) return
    balanceRefreshing = true
    try {
      const result = await account.getBalance({
        version: ACCOUNT_VERSION,
        locale: 'ru',
        timezoneOffsetSeconds: TZ_OFFSET_SECONDS,
      })
      if (result && result.status === 'ready') {
        let sum = 0
        let found = false
        for (const wallet of [...(result.value || []), ...(result.bonusWallets || [])]) {
          if (wallet && wallet.currency === 'CNY') {
            const n = Number(wallet.balance)
            if (isFinite(n)) {
              sum += n
              found = true
            }
          }
        }
        if (found) balanceCache.value = sum
      }
    } catch {
      /* balance is optional; keep the last known value */
    } finally {
      balanceCache.at = Date.now()
      balanceRefreshing = false
    }
  }

  function getBalanceCached() {
    if (Date.now() - balanceCache.at >= BALANCE_TTL_MS) void refreshBalance()
    return balanceCache.value
  }

  function sessionCost(sessionId) {
    if (!sessionId) return null
    const sessions = ctx.get('sessions')
    const session = sessions ? sessions.get(sessionId) : undefined
    if (!session) return null
    let events
    try {
      events = session.snapshotEvents()
    } catch {
      return null
    }
    let cny = 0
    let input = 0
    let output = 0
    let cacheRead = 0
    let cacheWrite = 0
    const byModel = {}
    for (const event of events) {
      if (event.type !== 'assistant/message') continue
      const usage = event.data && event.data.usage
      if (!usage) continue
      const source = event.data.message && event.data.message.source
      const modelId = source && source.model
      const model = findModel(cfg, modelId)
      const priced = costOfUsage(usage, model.prices, isPeakAt(event.time, cfg))
      const ui = usage.inputTokens || 0
      const uo = usage.outputTokens || 0
      const ur = usage.cacheReadTokens || 0
      const uw = usage.cacheWriteTokens || 0
      cny += priced.cny
      input += ui
      output += uo
      cacheRead += ur
      cacheWrite += uw
      const key = String(modelId || (model && model.id) || 'unknown')
      byModel[key] = byModel[key] || { cny: 0, input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
      byModel[key].cny += priced.cny
      byModel[key].input += ui
      byModel[key].output += uo
      byModel[key].cacheRead += ur
      byModel[key].cacheWrite += uw
    }
    return { cny, tokens: { input, output, cacheRead, cacheWrite, total: input + output + cacheRead + cacheWrite }, byModel }
  }

  const json = (body) =>
    new Response(JSON.stringify(body), {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'no-store',
      },
    })

  ctx.effect(() => {
    const stateRoute = webServer.register({
      kind: 'exact',
      path: '/api/ds-token-price/state',
      resource: async () => {
        const rate = await getRate()
        return json({ rate, config: cfg, locales: readUiDictionaries() })
      },
    })
    const costRoute = webServer.register({
      kind: 'exact',
      path: '/api/ds-token-price/session-cost',
      resource: async (request) => {
        const sessionId = new URL(request.url).searchParams.get('sessionId') || ''
        return json({ cost: sessionCost(sessionId), balance: { cny: getBalanceCached() } })
      },
    })
    return () => {
      stateRoute()
      costRoute()
    }
  })

  // Warm the rate cache so the first paint has a number ready.
  getRate()
  void refreshBalance()
}
