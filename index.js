/**
 * Host half of the token-price bundle.
 * Fetches the CNY→RUB rate from the Central Bank of Russia (server-side, no CORS)
 * and serves it, together with the plugin config and the UI dictionaries from
 * locale/*.json, on a same-origin route that the Client half polls.
 */

import { readdirSync, readFileSync } from 'node:fs'

const RATE_URL = 'https://www.cbr-xml-daily.ru/daily_json.js'
const RATE_TTL_MS = 6 * 60 * 60 * 1000
const LOCALE_DIR = new URL('./locale/', import.meta.url)
const LOCALE_FILE = /^([a-z]{2,3}(?:-[A-Za-z0-9]{2,8})?)\.json$/

const PEAK_HOURS = [
  { start: '09:00', end: '12:00' },
  { start: '14:00', end: '18:00' },
]
const WEEKDAYS = [1, 2, 3, 4, 5]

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
    holidays: Array.isArray(c.holidays) ? c.holidays.map(String) : [],
    peakHours: Array.isArray(c.peakHours) && c.peakHours.length ? c.peakHours : PEAK_HOURS,
    weekdays: Array.isArray(c.weekdays) ? c.weekdays : WEEKDAYS,
    primaryModel,
    models,
  }
}

/**
 * Read the `ui` sections of the bundle's locale/*.json files, so the Client
 * half can register them with the locale service. Files are re-read per request
 * because editing a dictionary should not require a restart.
 */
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

export const inject = ['webServer']

export function apply(ctx, config) {
  const webServer = ctx.get('webServer')
  if (webServer === undefined) return

  const cfg = normalizeConfig(config)
  const cache = { value: null, date: null, at: 0 }

  async function getRate() {
    const now = Date.now()
    if (cache.value !== null && now - cache.at < RATE_TTL_MS) {
      return { value: cache.value, date: cache.date }
    }
    try {
      const res = await fetch(RATE_URL)
      if (res.ok) {
        const text = await res.text()
        const data = JSON.parse(text)
        const cny = data && data.Valute && data.Valute.CNY
        if (cny && typeof cny.Value === 'number') {
          cache.value = cny.Value
          cache.date = typeof data.Date === 'string' ? data.Date : null
          cache.at = now
        }
      }
    } catch {
      /* keep the last known rate */
    }
    return { value: cache.value, date: cache.date }
  }

  ctx.effect(() => {
    const disposer = webServer.register({
      kind: 'exact',
      path: '/api/ds-token-price/state',
      resource: async () => {
        const rate = await getRate()
        const body = JSON.stringify({ rate, config: cfg, locales: readUiDictionaries() })
        return new Response(body, {
          status: 200,
          headers: {
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
          },
        })
      },
    })
    return () => disposer()
  })

  // Warm the rate cache so the first paint has a number ready.
  getRate()
}
