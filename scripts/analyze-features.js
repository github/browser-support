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
import {createRequire} from 'node:module'
import browserslist from 'browserslist'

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

// Earliest unflagged, unprefixed, complete implementation that is still present in `floorVersion`
// (a later `version_removed` doesn't matter); undefined when there is none.
function addedIn(compat, browserId, floorVersion) {
  const versions = [compat.support[browserId] ?? []]
    .flat()
    .filter(s => !(s.flags || s.prefix || s.alternative_name || s.partial_implementation))
    .filter(s => isVersion(s.version_added))
    .filter(
      s =>
        s.version_removed === undefined ||
        (isVersion(s.version_removed) && compare(s.version_removed.replace('≤', ''), floorVersion) > 0),
    )
    .map(s => s.version_added.replace('≤', ''))
  return versions.sort(compare)[0]
}

/**
 * @returns {{
 *   floor: Array<[string, string]>,
 *   polyfills: Array<{feature: object, gaps: string[], added: Array<[string, string | undefined]>}>,
 *   native: Array<{feature: object, gaps: string[], added: Array<[string, string | undefined]>}>,
 *   errors: string[],
 * }}
 * `gaps` describes the target browsers lacking the feature; `added` is the latest version (per target browser)
 * in which every `bcd` key shipped, undefined when some key never did.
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

  const result = {floor, polyfills: [], native: [], errors}
  for (const feature of features) {
    const compats = feature.bcd.map(lookup)
    const unknown = feature.bcd.filter((_, i) => !compats[i])
    if (unknown.length) {
      errors.push(`${feature.name}: browser-compat-data has no entry for ${unknown.join(', ')}`)
      continue
    }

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

    if (feature.kind === 'native' && gaps.length) {
      errors.push(
        `${feature.name} is required by baseSupport but missing in ${gaps.join(
          ', ',
        )}; add a polyfill or remove the check`,
      )
    }
    result[feature.kind === 'native' ? 'native' : 'polyfills'].push({feature, gaps, added})
  }
  return result
}
