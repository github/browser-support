// Compares scripts/features.json with the browserslist target using MDN browser-compat-data.
// Pure: returns data, never prints or exits. See check-features.js and remove-unneeded-polyfills.js.
//
// features.json is an array of entries (JSON can't hold comments, so the shape lives here):
//   {kind: 'polyfill', name, polyfill, bcd}
//     `polyfill` is the key of the polyfill in `polyfills` in src/index.ts.
//   {kind: 'native', name, bcd, global?}
//     One per check in `baseSupport` in src/index.ts. `global` is [path from globalThis to the owner object, property],
//     used by tests to delete the feature at runtime; omit it when the check can't be removed at runtime.
//   `bcd` lists the browser-compat-data keys the feature needs.
//
// Contract: after `apply()`, every Baseline Widely Available JavaScript and Web API feature works in every target
// browser. `baseline` in the result enforces it: each `api.*` and `javascript.*` key that web-features reports as
// widely available on the target date (browserslist's `on YYYY-MM-DD`, else today; 30 months after Baseline low)
// must be supported at the floor natively or be listed in the `bcd` of a `polyfill` entry. CSS and HTML features
// are out of scope since this library cannot polyfill them. Removed keys and keys the floor hasn't caught up with
// (see isRemovedAtFloor and isFloorBacked) are reported without failing. Polyfills beyond that (URL.parse, bytes)
// stay while developers may rely on them; sync:polyfills removes them once the floor supports them.
import {createRequire} from 'node:module'
import browserslist from 'browserslist'
import {features as webFeatures} from 'web-features'

// JSON import attributes aren't parsed by our ESLint toolchain yet
const load = createRequire(import.meta.url)
const bcd = load('@mdn/browser-compat-data')
const features = load('./features.json')

const BCD_BROWSERS = {
  chrome: 'chrome',
  edge: 'edge',
  firefox: 'firefox',
  safari: 'safari',
  ios_saf: 'safari_ios',
  and_chr: 'chrome_android',
  and_ff: 'firefox_android',
  opera: 'opera',
  op_mob: 'opera_android',
  samsung: 'samsunginternet_android',
  android: 'webview_android',
}

const segments = version => version.split('.').map(Number)
const compare = (a, b) => {
  const [x, y] = [segments(a), segments(b)]
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const diff = (x[i] ?? 0) - (y[i] ?? 0)
    if (diff) return diff
  }
  return 0
}

const lookup = key => key.split('.').reduce((node, part) => node?.[part], bcd)?.__compat

const isVersion = v => typeof v === 'string' && v !== 'preview'

// Unflagged, unprefixed, complete implementations that shipped in some version.
const statements = (compat, browserId) =>
  [compat.support[browserId] ?? []]
    .flat()
    .filter(s => !(s.flags || s.prefix || s.alternative_name || s.partial_implementation))
    .filter(s => isVersion(s.version_added))

// A later `version_removed` doesn't matter; `true` and other non-versions count as removed.
const presentIn = (s, floorVersion) =>
  s.version_removed === undefined ||
  (isVersion(s.version_removed) && compare(s.version_removed.replace('≤', ''), floorVersion) > 0)

// Earliest implementation that is present in `floorVersion`; undefined when there is none.
function addedIn(compat, browserId, floorVersion) {
  const versions = statements(compat, browserId)
    .filter(s => presentIn(s, floorVersion))
    .map(s => s.version_added.replace('≤', ''))
  return versions.sort(compare)[0]
}

const removedBy = (compat, browserId, floorVersion) =>
  statements(compat, browserId).some(s => !presentIn(s, floorVersion))

// Per target browser, the latest version in which every compat entry shipped (undefined when one never did).
function floorSupport(compats, floor) {
  const gaps = []
  const added = []
  for (const [browser, version] of floor) {
    const perKey = compats.map(compat => addedIn(compat, BCD_BROWSERS[browser], version))
    const latest = perKey.includes(undefined) ? undefined : perKey.sort(compare).at(-1)
    added.push([browser, latest])
    if (latest === undefined || compare(latest, version) > 0) {
      gaps.push(`${browser} ${version} (${latest === undefined ? 'unsupported' : `added ${latest}`})`)
    }
  }
  return {gaps, added}
}

// Mirrors baseline-browser-mapping exactly, including its local-time month arithmetic, so a feature counts as widely
// available here precisely when the browserslist floor was derived from a date at or after it.
function widelyAvailableCutoff(date) {
  const cutoff = date ? new Date(date) : new Date()
  cutoff.setMonth(cutoff.getMonth() - 30)
  return cutoff
}

// web-features can lag behind browser-compat-data: a key a browser has since removed (for example moved to another
// interface) still reads as widely available. Nothing sensible can restore it, so it warns instead of failing.
function isRemovedAtFloor(compat, floor) {
  return floor
    .filter(([browser, version]) => floorSupport([compat], [[browser, version]]).gaps.length)
    .every(([browser, version]) => removedBy(compat, BCD_BROWSERS[browser], version))
}

const lowDate = status => status.baseline_low_date && new Date(status.baseline_low_date.replace('≤', ''))
const isWidelyAvailable = (status, cutoff) => Boolean(status.baseline_low_date) && lowDate(status) <= cutoff

// The browserslist floor is derived from feature-level Baseline dates only. A key is backed by the floor when its
// feature is widely available and the key was already Baseline when the feature became so. Newer keys can be widely
// available on their own (for example `api.RTCDataChannel.binaryType.blob_value`, added to a feature that has been
// widely available since 2020) before any feature-level date moves the floor past them.
const isFloorBacked = (feature, keyStatus, cutoff) =>
  isWidelyAvailable(feature.status, cutoff) && lowDate(keyStatus) <= lowDate(feature.status)

// Uses ISO dates throughout, so past and future `on YYYY-MM-DD` targets work, unlike web-features' `baseline: 'high'`.
function checkBaseline(floor, polyfillKeys, errors) {
  const queries = browserslist.loadConfig({path: process.cwd()})
  const date = String(queries).match(/\bon (\d{4}-\d{2}-\d{2})/)?.[1]
  const cutoff = widelyAvailableCutoff(date)
  const baseline = {
    date: date ?? new Date().toISOString().slice(0, 10),
    cutoff: cutoff.toISOString().slice(0, 10),
    checked: 0,
    skipped: 0,
    gaps: [],
    covered: [],
    removed: [],
    lagging: [],
  }
  for (const [id, feature] of Object.entries(webFeatures)) {
    if (feature.kind !== 'feature') continue
    for (const [key, status] of Object.entries(feature.status.by_compat_key ?? {})) {
      if (!/^(api|javascript)\./.test(key)) continue
      if (!isWidelyAvailable(status, cutoff)) continue
      const compat = lookup(key)
      if (!compat) {
        baseline.skipped++
        continue
      }
      baseline.checked++
      const {gaps} = floorSupport([compat], floor)
      if (!gaps.length) continue
      if (polyfillKeys.has(key)) {
        baseline.covered.push({feature: id, key, gaps, polyfill: polyfillKeys.get(key)})
      } else if (isRemovedAtFloor(compat, floor)) {
        baseline.removed.push({feature: id, key, gaps})
      } else if (!isFloorBacked(feature, status, cutoff)) {
        baseline.lagging.push({feature: id, key, gaps})
      } else {
        baseline.gaps.push({feature: id, key, gaps})
        errors.push(
          `${id} (${key}) is Baseline Widely Available but missing in ${gaps.join(
            ', ',
          )}; add a polyfill to src/ and scripts/features.json`,
        )
      }
    }
  }
  return baseline
}

/**
 * @returns {{
 *   floor: Array<[string, string]>,
 *   polyfills: Array<{feature: object, gaps: string[], added: Array<[string, string | undefined]>}>,
 *   native: Array<{feature: object, gaps: string[], added: Array<[string, string | undefined]>}>,
 *   baseline: {
 *     date: string,
 *     cutoff: string,
 *     checked: number,
 *     skipped: number,
 *     gaps: Array<{feature: string, key: string, gaps: string[]}>,
 *     covered: Array<{feature: string, key: string, gaps: string[], polyfill: string}>,
 *     removed: Array<{feature: string, key: string, gaps: string[]}>,
 *     lagging: Array<{feature: string, key: string, gaps: string[]}>,
 *   },
 *   errors: string[],
 * }}
 * `gaps` describes the target browsers lacking the feature; `added` is the latest version (per target browser)
 * in which every `bcd` key shipped, undefined when some key never did.
 * `baseline.checked` counts the widely available API/JS keys found in browser-compat-data, `skipped` those it lacks
 * (installed data older than web-features), `gaps` the ones neither native at the floor nor polyfilled, and
 * `covered` the ones a polyfill entry provides, `removed` the ones every lacking browser shipped and later removed, `lagging` the
 * ones widely available only as a key, which the browserslist floor does not cover yet.
 */
export function analyzeFeatures() {
  const errors = []
  const floors = new Map()
  for (const entry of browserslist()) {
    const [browser, range] = entry.split(' ')
    const version = range.split('-')[0]
    if (!floors.has(browser) || compare(version, floors.get(browser)) < 0) floors.set(browser, version)
  }
  const floor = [...floors].filter(([browser]) => {
    if (BCD_BROWSERS[browser]) return true
    errors.push(`target browser "${browser}" has no mapping to a browser-compat-data id`)
    return false
  })

  const result = {floor, polyfills: [], native: [], baseline: undefined, errors}
  for (const feature of features) {
    const compats = feature.bcd.map(lookup)
    const unknown = feature.bcd.filter((_, i) => !compats[i])
    if (unknown.length) {
      errors.push(`${feature.name}: browser-compat-data has no entry for ${unknown.join(', ')}`)
      continue
    }

    const {gaps, added} = floorSupport(compats, floor)

    if (feature.kind === 'native' && gaps.length) {
      errors.push(
        `${feature.name} is required by baseSupport but missing in ${gaps.join(
          ', ',
        )}; add a polyfill or remove the check`,
      )
    }
    result[feature.kind === 'native' ? 'native' : 'polyfills'].push({feature, gaps, added})
  }

  const polyfillKeys = new Map(
    features.filter(f => f.kind === 'polyfill').flatMap(f => f.bcd.map(key => [key, f.polyfill])),
  )
  result.baseline = checkBaseline(floor, polyfillKeys, errors)
  return result
}
