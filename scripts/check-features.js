// Verifies scripts/features.json against the browserslist target using MDN browser-compat-data.
// Errors (exit 1): a baseSupport feature a target lacks, a Baseline Widely Available API/JS feature that a target
// lacks and no polyfill provides, an unknown BCD key, an unmapped browser.
// Warnings: a polyfill no target needs, a widely available key that a browser removed or that only the key (not its
// feature) has reached Baseline for, a baseSupport runtime floor below the target (a detectable Baseline Widely
// Available feature that browsers under the floor lack but baseSupport doesn't check). Warnings never fail, since the
// floor moves with the date: a lower-bound leak, like a removable polyfill, must not fail unrelated PRs or block
// sync:polyfills.
import {analyzeFeatures} from './analyze-features.js'

const {floor, polyfills, native, baseline, baseSupportFloor, errors} = analyzeFeatures()

console.log(`Browser floor: ${floor.map(([browser, version]) => `${browser} ${version}`).join(', ')}\n`)

for (const {feature, gaps} of polyfills) {
  if (gaps.length) {
    console.log(`ok    polyfill ${feature.name} is needed by ${gaps.join(', ')}`)
  } else {
    console.log(
      `warn  polyfill ${feature.name} is no longer needed by any target; removable after consulting @github/web-systems`,
    )
  }
}

const nativeOk = native.filter(({gaps}) => !gaps.length).length
console.log(`ok    ${nativeOk} native baseSupport checks supported by every target`)

const enforced = baseSupportFloor.enforced.map(([browser, version]) => `${browser} ${version ?? 'none'}`).join(', ')
console.log(`ok    baseSupport runtime floor: ${enforced}`)
for (const {browser, enforced: lowest, features: leaked} of baseSupportFloor.leaks) {
  const [example] = leaked
  const more = leaked.length > 1 ? ` and ${leaked.length - 1} more` : ''
  console.log(
    `warn  baseSupport runtime floor for ${browser} (${lowest}) is below ${example.version} needed by ${example.feature} (${example.key})${more}; add a check to baseSupport in src/index.ts and scripts/features.json`,
  )
}

const {cutoff, checked, skipped, gaps, covered, removed, lagging} = baseline
const nativeKeys = checked - gaps.length - covered.length - removed.length - lagging.length
const status = gaps.length ? 'error' : 'ok   '
console.log(
  `${status} baseline widely available (cutoff ${cutoff}): ${nativeKeys} API/JS keys native at the floor, ${covered.length} covered by polyfills`,
)
for (const {key, polyfill} of covered) console.log(`        ${key} (polyfill ${polyfill})`)
for (const {feature, key, gaps: lacking} of removed) {
  const by = lacking.join(', ')
  console.log(`warn  ${feature} (${key}) is Baseline Widely Available but was removed by ${by}; web-features lags BCD`)
}
for (const {feature, key, gaps: lacking} of lagging) {
  const by = lacking.join(', ')
  console.log(
    `warn  ${feature} (${key}) is widely available only as a key and missing in ${by}; the floor will catch up`,
  )
}
if (skipped) {
  console.log(`warn  ${skipped} widely available API/JS keys are missing from browser-compat-data and were not checked`)
}
for (const error of errors) console.error(`error ${error}`)
process.exitCode = errors.length ? 1 : 0
