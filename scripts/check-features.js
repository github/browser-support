// Verifies scripts/features.json against the browserslist target using MDN browser-compat-data.
// Errors (exit 1): a baseSupport feature a target lacks, an unknown BCD key, an unmapped browser.
// Warnings: a polyfill no target needs. Warnings never fail, since the floor moves with the date.
import {analyzeFeatures} from './analyze-features.js'

const {floor, polyfills, native, errors} = analyzeFeatures()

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
for (const error of errors) console.error(`error ${error}`)
process.exitCode = errors.length ? 1 : 0
