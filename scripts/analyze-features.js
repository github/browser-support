// Compares scripts/features.json with the browserslist target using MDN browser-compat-data.
// Pure: returns data, never prints or exits. See check-features.js and remove-unneeded-polyfills.js.
//
// features.json is an array of entries (JSON can't hold comments, so the shape lives here):
//   {kind: 'polyfill', name, polyfill, bcd, global}
//     `polyfill` is the key of the polyfill in `polyfills` in src/index.ts. `global` is required: sync:polyfills
//     turns it into the `baseSupport` check and the `native` entry when it removes the polyfill. It must not throw
//     where the feature is missing, so use "globalThis" as the path for a global that may not exist.
//   {kind: 'native', name, bcd, global?}
//     One per check in `baseSupport` in src/index.ts. `global` is [path from globalThis to the owner object, property],
//     used by tests to delete the feature at runtime; omit it when the check can't be removed at runtime.
//   `bcd` lists the browser-compat-data keys the feature needs.
//
// Contract: after `apply()`, every Baseline Widely Available JavaScript and Web API feature works in every target
// browser. `baseline` in the result enforces it: each `api.*` and `javascript.*` key that web-features reports as
// widely available on the target date (browserslist's `on YYYY-MM-DD`, else today; 30 months after Baseline low)
// must be supported natively in every resolved version of every target browser (not only the lowest, the floor)
// or be listed in the `bcd` of a `polyfill` entry. CSS and HTML features are out of scope since this library cannot
// polyfill them. Removed keys, including ones a later target version removed, and keys the floor hasn't caught up
// with (see isRemovedAtFloor and isFloorBacked) are reported without failing. Polyfills beyond that (Error.isError,
// URL.parse, bytes, RegExp.escape, Uint8Array base64/hex, Map and WeakMap getOrInsert, Iterator.concat, explicit
// resource management (DisposableStack), scheduler, ReadableStream async iteration,
// HTMLDialogElement.requestClose) stay while developers may rely on them; sync:polyfills removes them once the floor
// supports them.
//
// `baseline` is the upper bound (every baseSupport check passes at the floor). `baseSupportFloor` is the lower bound:
// baseSupport must reject versions below the floor that lack a detectable Baseline Widely Available feature. Its
// runtime floor is the highest version at which every `native` check is true, counting partial implementations
// because `'prop' in Owner` is already true for them. Lower-bound leaks are reported, never added to `errors`: like
// removable polyfills they appear when the calendar moves, so they must not fail unrelated PRs or stop sync:polyfills.
import {createRequire} from 'node:module'
import browserslist from 'browserslist'
import {features as webFeatures} from 'web-features'

// JSON import attributes aren't parsed by our ESLint toolchain yet
const load = createRequire(import.meta.url)
const bcd = load('@mdn/browser-compat-data')
const features = load('./features.json')

export const BCD_BROWSERS = {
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

export const lookup = key => key.split('.').reduce((node, part) => node?.[part], bcd)?.__compat

const isVersion = v => typeof v === 'string' && v !== 'preview'

// Unflagged, unprefixed, complete implementations that shipped in some version.
const statements = (compat, browserId) =>
  [compat.support[browserId] ?? []]
    .flat()
    .filter(s => !(s.flags || s.prefix || s.alternative_name || s.partial_implementation))
    .filter(s => isVersion(s.version_added))

// A later `version_removed` doesn't matter; `true` and other non-versions count as removed.
const presentIn = (s, version) =>
  s.version_removed === undefined ||
  (isVersion(s.version_removed) && compare(s.version_removed.replace('≤', ''), version) > 0)

// Earliest implementation that is present in `version`; undefined when there is none.
function addedIn(compat, browserId, version) {
  const versions = statements(compat, browserId)
    .filter(s => presentIn(s, version))
    .map(s => s.version_added.replace('≤', ''))
  return versions.sort(compare)[0]
}

const removedBy = (compat, browserId, version) => statements(compat, browserId).some(s => !presentIn(s, version))

// The latest version in which every compat entry shipped and is still present in `version` (undefined when one
// never did, or was removed by then).
export function addedAt(compats, browserId, version) {
  const perKey = compats.map(compat => addedIn(compat, browserId, version))
  return perKey.includes(undefined) ? undefined : perKey.sort(compare).at(-1)
}

// The lowest resolved version of `browser` that lacks a compat entry, or undefined when every version has them all.
function firstGap(compats, browser, versions) {
  const browserId = BCD_BROWSERS[browser]
  for (const version of versions) {
    const added = addedAt(compats, browserId, version)
    if (added === undefined || compare(added, version) > 0) {
      return {
        version,
        added,
        removed: added === undefined && compats.some(compat => removedBy(compat, browserId, version)),
      }
    }
  }
}

// A browser is supported only when every one of its resolved target versions has every compat entry natively.
// `added` is evaluated at the lowest version per browser, `gaps` names the lowest version that fails.
function floorSupport(compats, targets) {
  const gaps = []
  const added = []
  for (const [browser, versions] of targets) {
    added.push([browser, addedAt(compats, BCD_BROWSERS[browser], versions[0])])
    const gap = firstGap(compats, browser, versions)
    if (gap) {
      const reason = gap.added ? `added ${gap.added}` : gap.removed ? 'removed' : 'unsupported'
      gaps.push(`${browser} ${gap.version} (${reason})`)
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
// That includes a key present at the lowest version that a later target version removed.
export function isRemovedAtFloor(compat, targets) {
  return [...targets].every(([browser, versions]) => {
    const gap = firstGap([compat], browser, versions)
    return !gap || gap.removed
  })
}

const lowDate = status => status.baseline_low_date && new Date(status.baseline_low_date.replace('≤', ''))
export const isWidelyAvailable = (status, cutoff) => Boolean(status.baseline_low_date) && lowDate(status) <= cutoff

// The browserslist floor is derived from feature-level Baseline dates only. A key is backed by the floor when its
// feature is widely available and the key was already Baseline when the feature became so. Newer keys can be widely
// available on their own (for example `api.RTCDataChannel.binaryType.blob_value`, added to a feature that has been
// widely available since 2020) before any feature-level date moves the floor past them.
const isFloorBacked = (feature, keyStatus, cutoff) =>
  isWidelyAvailable(feature.status, cutoff) && lowDate(keyStatus) <= lowDate(feature.status)

// The first version in which `'prop' in Owner` is true at runtime, as baseSupport tests it. Unlike addedIn it counts
// partial implementations (Chrome 103 shipped AbortSignal.timeout with the wrong error name, so the property has
// existed since then, not since the full implementation in 124). Statements that touch (`version_removed` at or after
// the start of the run) are one continuous run; a removal gap earlier than that does not extend it. Considers the
// statements present in `version`, or those never removed when it is omitted.
export function runtimeAdded(compat, browserId, version) {
  const bare = v => v.replace('≤', '')
  const all = [compat.support[browserId] ?? []]
    .flat()
    .filter(s => !(s.flags || s.prefix || s.alternative_name))
    .filter(s => isVersion(s.version_added))
  const current = all.filter(s => (version === undefined ? s.version_removed === undefined : presentIn(s, version)))
  if (!current.length) return undefined
  let start = current.map(s => bare(s.version_added)).sort(compare)[0]
  const isEarlierRun = s =>
    isVersion(s.version_removed) &&
    compare(bare(s.version_removed), start) >= 0 &&
    compare(bare(s.version_added), start) < 0
  for (let earlier = all.find(isEarlierRun); earlier; earlier = all.find(isEarlierRun)) {
    start = bare(earlier.version_added)
  }
  return start
}

const NAME = /^[A-Za-z][A-Za-z0-9]*$/

// Keys a `'member' in Owner` or `typeof Owner` check in baseSupport could express: `api.Owner`, `api.Owner.member`,
// `javascript.builtins.Owner` and `javascript.builtins.Owner.member`. Sub-features (`url_parameter`, extra segments),
// events, worker-only globals and constructors (`member` equal to `Owner`) can't.
function isDetectable(key) {
  const parts = key.split('.')
  const isApi = parts[0] === 'api'
  if (!isApi && parts[1] !== 'builtins') return false
  const [owner, member, ...deeper] = parts.slice(isApi ? 1 : 2)
  if (deeper.length || !NAME.test(owner) || (isApi ? owner.endsWith('GlobalScope') : !(owner in global))) return false
  if (member === undefined) return true
  const name = member.replace(/_static$/, '')
  return name !== owner && NAME.test(name)
}

// baseSupport checks `entry.global`'s property on its owner, so the BCD key for that owner and property is what the
// entry measures (`['Blob.prototype', 'bytes']` is `api.Blob.bytes`, not `api.Request.bytes`). Keys match the owner's
// exact BCD name. Without a `global` or a matching key, every key counts and the earliest one is the conservative
// guarantee.
export function measuredCompats(entry) {
  const [ownerPath, prop] = entry.global ?? []
  let matched = []
  if (ownerPath && prop) {
    const owner = ownerPath.replace(/\.prototype$/, '')
    const names = [prop, `${prop}_static`]
    const globalKeys = [`javascript.builtins.${prop}`, `api.${prop}`, ...names.map(name => `api.Window.${name}`)]
    matched =
      owner === 'globalThis'
        ? entry.bcd.filter(key => globalKeys.includes(key))
        : entry.bcd.filter(key => names.some(name => key.endsWith(`.${owner}.${name}`)))
  }
  return (matched.length ? matched : entry.bcd).map(lookup).filter(Boolean)
}

// The upper bound (floorSupport) only proves every baseSupport check passes in the floor browsers. This is the lower
// bound: baseSupport must also reject the versions just below the floor. `enforced` is the highest version at which
// every baseSupport check is true at runtime, so a detectable Baseline Widely Available key that arrived later (but
// at or before the floor) is a leak: browsers between `enforced` and that version pass isSupported() without it.
export function checkBaseSupportFloor(targets, nativeEntries, polyfillKeys, cutoff) {
  const baseSupportFloor = {enforced: [], leaks: []}
  const nativeCompats = nativeEntries.map(measuredCompats).filter(c => c.length)
  const candidates = []
  for (const [id, feature] of Object.entries(webFeatures)) {
    if (feature.kind !== 'feature') continue
    for (const [key, status] of Object.entries(feature.status.by_compat_key ?? {})) {
      if (!isDetectable(key) || polyfillKeys.has(key)) continue
      if (!isWidelyAvailable(status, cutoff)) continue
      const compat = lookup(key)
      if (compat) candidates.push({id, key, compat})
    }
  }

  for (const [browser, versions] of targets) {
    const browserId = BCD_BROWSERS[browser]
    const target = versions[0]
    // baseSupport checks one property per entry, so an entry only guarantees its earliest key.
    const enforced = nativeCompats
      .map(compats =>
        compats
          .map(compat => runtimeAdded(compat, browserId, target))
          .filter(Boolean)
          .sort(compare)
          .at(0),
      )
      .filter(Boolean)
      .sort(compare)
      .at(-1)
    baseSupportFloor.enforced.push([browser, enforced])

    const byFeature = new Map()
    for (const {id, key, compat} of candidates) {
      if (addedAt([compat], browserId, target) === undefined) continue
      const version = runtimeAdded(compat, browserId, target)
      if (!version || compare(version, enforced ?? '0') <= 0 || compare(version, target) > 0) continue
      if (!byFeature.has(id) || compare(version, byFeature.get(id).version) > 0)
        byFeature.set(id, {feature: id, key, version})
    }
    if (!byFeature.size) continue

    const leaked = [...byFeature.values()].sort(
      (a, b) => compare(b.version, a.version) || a.feature.localeCompare(b.feature),
    )
    baseSupportFloor.leaks.push({browser, enforced, target, features: leaked})
  }
  return baseSupportFloor
}

// Uses ISO dates throughout, so past and future `on YYYY-MM-DD` targets work, unlike web-features' `baseline: 'high'`.
function checkBaseline(targets, polyfillKeys, cutoff, date, errors) {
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
      const {gaps} = floorSupport([compat], targets)
      if (!gaps.length) continue
      if (polyfillKeys.has(key)) {
        baseline.covered.push({feature: id, key, gaps, polyfill: polyfillKeys.get(key)})
      } else if (isRemovedAtFloor(compat, targets)) {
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
 *   baseSupportFloor: {
 *     enforced: Array<[string, string | undefined]>,
 *     leaks: Array<{
 *       browser: string,
 *       enforced: string,
 *       target: string,
 *       features: Array<{feature: string, key: string, version: string}>,
 *     }>,
 *   },
 *   errors: string[],
 * }}
 * `floor` is the lowest resolved version per target browser. `gaps` has one entry per target browser lacking the
 * feature in some resolved version, naming the lowest such version, e.g. `chrome 125 (added 128)` or
 * `chrome 152 (removed)`; `added` is the latest version (per target browser) in which every `bcd` key shipped,
 * evaluated at the floor, undefined when some key never did.
 * `baseline.checked` counts the widely available API/JS keys found in browser-compat-data, `skipped` those it lacks
 * (installed data older than web-features), `gaps` the ones neither native at the floor nor polyfilled, and
 * `covered` the ones a polyfill entry provides, `removed` the ones every lacking browser shipped and later removed, `lagging` the
 * ones widely available only as a key, which the browserslist floor does not cover yet.
 * `baseSupportFloor.enforced` is the highest version per target browser at which every `native` check is true at
 * runtime (partial implementations count, see runtimeAdded). `leaks` has one entry per browser for which a detectable
 * Baseline Widely Available key (`features`, highest version first) arrived after `enforced` but at or before the
 * floor, so baseSupport lets the versions in between through. Leaks are warnings and never appear in `errors`.
 */
export function analyzeFeatures() {
  const errors = []
  const resolved = new Map()
  for (const entry of browserslist()) {
    const [browser, range] = entry.split(' ')
    const versions = resolved.get(browser) ?? []
    // A range such as ios_saf 17.5-17.6 stands for both ends
    for (const version of range.split('-')) if (!versions.includes(version)) versions.push(version)
    resolved.set(browser, versions)
  }
  const targets = new Map(
    [...resolved]
      .filter(([browser]) => {
        if (BCD_BROWSERS[browser]) return true
        errors.push(`target browser "${browser}" has no mapping to a browser-compat-data id`)
        return false
      })
      .map(([browser, versions]) => [browser, versions.sort(compare)]),
  )
  if (!targets.size) errors.push('browserslist resolved to no targets; nothing can be checked')
  const floor = [...targets].map(([browser, versions]) => [browser, versions[0]])

  const result = {floor, polyfills: [], native: [], baseline: undefined, baseSupportFloor: undefined, errors}
  for (const feature of features) {
    const compats = feature.bcd.map(lookup)
    const unknown = feature.bcd.filter((_, i) => !compats[i])
    if (unknown.length) {
      errors.push(`${feature.name}: browser-compat-data has no entry for ${unknown.join(', ')}`)
      continue
    }

    const {gaps, added} = floorSupport(compats, targets)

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
  const queries = browserslist.loadConfig({path: process.cwd()})
  const date = String(queries).match(/\bon (\d{4}-\d{2}-\d{2})/)?.[1]
  const cutoff = widelyAvailableCutoff(date)
  result.baseline = checkBaseline(targets, polyfillKeys, cutoff, date, errors)
  result.baseSupportFloor = checkBaseSupportFloor(
    targets,
    features.filter(f => f.kind === 'native'),
    polyfillKeys,
    cutoff,
  )
  return result
}
