// Verifies scripts/features.js against the browserslist target using MDN browser-compat-data.
// Errors (exit 1): a baseSupport feature a target lacks, an unknown BCD key, an unmapped browser.
// Warnings: a polyfill no target needs. Warnings never fail, since the floor moves with the date.
import {createRequire} from 'node:module'
import browserslist from 'browserslist'
import {features} from './features.js'

// JSON import attributes aren't parsed by our ESLint toolchain yet
const bcd = createRequire(import.meta.url)('@mdn/browser-compat-data')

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

// Earliest unflagged, unprefixed, complete, still-present implementation; undefined when there is none.
function addedIn(compat, browserId) {
  const versions = [compat.support[browserId] ?? []]
    .flat()
    .filter(s => !(s.flags || s.prefix || s.alternative_name || s.partial_implementation || s.version_removed))
    .map(s => s.version_added)
    .filter(v => typeof v === 'string' && v !== 'preview')
    .map(v => v.replace('≤', ''))
  return versions.sort(compare)[0]
}

const errors = []
const floors = new Map()
for (const entry of browserslist()) {
  const [browser, range] = entry.split(' ')
  const version = range.split('-')[0]
  if (!floors.has(browser) || compare(version, floors.get(browser)) < 0) floors.set(browser, version)
}
const targets = [...floors].filter(([browser]) => {
  if (BCD_BROWSERS[browser]) return true
  errors.push(`target browser "${browser}" has no mapping to a browser-compat-data id`)
  return false
})

console.log(`Browser floor: ${targets.map(([browser, version]) => `${browser} ${version}`).join(', ')}\n`)

let nativeOk = 0
for (const feature of features) {
  const compats = feature.bcd.map(lookup)
  const unknown = feature.bcd.filter((_, i) => !compats[i])
  if (unknown.length) {
    errors.push(`${feature.name}: browser-compat-data has no entry for ${unknown.join(', ')}`)
    continue
  }

  const gaps = []
  for (const [browser, floor] of targets) {
    const added = compats.map(compat => addedIn(compat, BCD_BROWSERS[browser]))
    const latest = added.includes(undefined) ? undefined : added.sort(compare).at(-1)
    if (latest === undefined || compare(latest, floor) > 0) {
      gaps.push(`${browser} ${floor} (${latest === undefined ? 'unsupported' : `added ${latest}`})`)
    }
  }

  if (feature.kind === 'native') {
    if (gaps.length) {
      errors.push(
        `${feature.name} is required by baseSupport but missing in ${gaps.join(
          ', ',
        )}; add a polyfill or remove the check`,
      )
    } else {
      nativeOk++
    }
  } else if (gaps.length) {
    console.log(`ok    polyfill ${feature.name} is needed by ${gaps.join(', ')}`)
  } else {
    console.log(
      `warn  polyfill ${feature.name} is no longer needed by any target; removable after consulting @github/web-systems`,
    )
  }
}

console.log(`ok    ${nativeOk} native baseSupport checks supported by every target`)
for (const error of errors) console.error(`error ${error}`)
process.exitCode = errors.length ? 1 : 0
