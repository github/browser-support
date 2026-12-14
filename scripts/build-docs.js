// Builds the documentation site into _site/ from the same data `npm run check:features` uses.
// Run `npm run build` first: the page's live column imports the built lib/ copied to _site/lib/, so it tests the
// code it documents. Rows come from collectRows(), never from hand-written HTML.
//
// A row is {section, id, name, href, baselineLow, check, support}:
//   section      'required' (a `native` entry of scripts/features.json, checked by isSupported()),
//                'polyfilled' (a `polyfill` entry, provided by apply()) or
//                'assumed' (Baseline Widely Available on the analysis date, not covered by the other two).
//   check        how the page detects the feature in the visitor's browser: {kind: 'polyfill', key},
//                {kind: 'expr', code} or null when it can't be detected.
//   support      per floor browser (same order as `floor`), the version that shipped the feature, or undefined.
//
// collectRows() also returns `minimums`, one summary per floor browser: the support target, the version that
// isSupported()'s checks need at runtime (`gate`) and the version from which every polyfill is native (`nativeAll`).
import {execFileSync} from 'node:child_process'
import {cpSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {dirname, join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {features as webFeatures} from 'web-features'
import {
  BCD_BROWSERS,
  addedAt,
  analyzeFeatures,
  isWidelyAvailable,
  lookup,
  measuredCompats,
  runtimeAdded,
} from './analyze-features.js'

const root = fileURLToPath(new URL('../', import.meta.url))

const BROWSER_NAMES = {
  chrome: 'Chrome',
  and_chr: 'Chrome Android',
  edge: 'Edge',
  firefox: 'Firefox',
  and_ff: 'Firefox Android',
  safari: 'Safari',
  ios_saf: 'Safari on iOS',
  opera: 'Opera',
  op_mob: 'Opera Android',
  samsung: 'Samsung Internet',
  android: 'Android WebView',
}

const MOBILE_LATEST_ONLY = ['and_chr', 'and_ff']

const SECTIONS = [
  {
    id: 'required',
    label: 'Required',
    title: 'Required by isSupported()',
    text: 'isSupported() returns false in a browser that lacks any of these. Every browser at or above the floor has them natively, so the library does not polyfill them.',
  },
  {
    id: 'polyfilled',
    label: 'Polyfilled',
    title: 'Polyfilled by apply()',
    text: 'apply() installs these in a browser that lacks them. isSupported() also checks each one, so it returns false until apply() has run.',
  },
  {
    id: 'assumed',
    label: 'Assumed',
    title: 'Assumed by the support target',
    text: 'The target guarantees these Baseline Widely Available features, but isSupported() does not check them at runtime. A browser below the floor can pass isSupported() and still lack one of them. Newest first.',
  },
]

// Syntax can't be derived from a compat key. Optional chaining and named capture groups have no web-features id of
// their own (they sit inside `object-object` and `regexp`), so they have no entry here.
const SYNTAX = {
  exponentiation: '1 ** 1',
  destructuring: 'var {a, ...rest} = { ...{ b: 2 }, a: 1 }; rest.b + a === 3',
  spread: 'var {a, ...rest} = { ...{ b: 2 }, a: 1 }; rest.b + a === 3',
  'async-generators':
    '(async function(){async function*iter(){ yield 1 }let c=0;for await(const i of iter()) { c+= i};return c===1})()',
  'async-iterators':
    '(async function(){async function*iter(){ yield 1 }let c=0;for await(const i of iter()) { c+= i};return c===1})()',
  'optional-catch-binding': 'try{}catch{};true',
  'nullish-coalescing': 'window.foo ?? true',
  'logical-assignments': 'let x; x ??= 1',
  'class-syntax':
    'class A{a=true;#b=true;static c;static{this.c=true};get b(){return this.#b}};new A().a && new A().b && A.c',
}

// CSS keys can't be derived, so the checks are written out. These match the ones in src/index.ts.
const KEY_CHECKS = {
  'css.selectors.modal': "document.body.matches(':modal') === false", // throws a SyntaxError where :modal is unknown
}

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/

// Keys a window can't test: instance properties (a prototype lookup can't see them) and interfaces that only
// exist in a worker, a worklet or behind a WebGL extension.
const UNTESTABLE = [
  'javascript.builtins.Error.cause',
  'javascript.builtins.AggregateError.errors', // instance property
  'javascript.builtins.RegExp.lastIndex', // instance property
  'javascript.builtins.Intl.Segments', // the result of Segmenter.segment(), not a property of Intl
  'javascript.builtins.SharedArrayBuffer', // only exposed to cross-origin isolated pages
  'javascript.builtins.undefined', // a value, not a global that `typeof` can find missing
  'api.Document.location',
  'api.Event.isTrusted', // unforgeable instance property
  'api.AbstractRange.startContainer', // Chromium defines it on Range.prototype
  'api.AbstractRange.endContainer', // Chromium defines it on Range.prototype
  // Exposed only in workers, service workers and worklets:
  'api.AudioWorkletProcessor',
  'api.Client',
  'api.Clients',
  'api.ExtendableEvent',
  'api.ExtendableMessageEvent',
  'api.FetchEvent',
  'api.FileReaderSync',
  'api.FileSystemFileHandle.createSyncAccessHandle',
  'api.FileSystemSyncAccessHandle',
  'api.PushEvent',
  'api.PushMessageData',
  'api.WebGLVertexArrayObjectOES',
  'api.WindowClient',
  'api.WorkerLocation',
  'api.WorkerNavigator',
]

// Interfaces with a single instance whose members are unforgeable: they sit on the object, not on the prototype.
const SINGLETONS = {Window: 'window', Location: 'location'}

// `javascript.builtins.Iterator` is the iterator protocol, which every browser had long before the `Iterator` global
// (see its constructor entry). A top-level builtin whose constructor entry shipped at a different version is not the
// global, so a `typeof` check would report browsers that have the protocol as missing it.
const versionsAdded = compat =>
  Object.entries(compat.support)
    .map(([browser, statements]) => `${browser}:${[statements].flat().map(({version_added}) => version_added)}`)
    .join()
const describesGlobal = owner => {
  const [top, constructor] = [`javascript.builtins.${owner}`, `javascript.builtins.${owner}.${owner}`].map(lookup)
  return !top || !constructor || versionsAdded(top) === versionsAdded(constructor)
}

// Mechanical detection from a browser-compat-data key; undefined when a window can't test it reliably. Skipped:
// - ECMAScript intrinsics that are not globals (AsyncFunction, Generator, TypedArray...), found by their absence from
//   Node's global object;
// - owners that are not window globals (WebGL extensions, `*GlobalScope`);
// - sub-feature names such as `permission_push` or `x_event`, which are not properties.
function deriveCode(key) {
  if (key in KEY_CHECKS) return KEY_CHECKS[key]
  if (UNTESTABLE.some(skipped => key === skipped || key.startsWith(`${skipped}.`))) return
  const [area, ...rest] = key.split('.')
  if (area === 'javascript' && rest[0] === 'builtins') {
    const [, owner, member, ...deeper] = rest
    if (!IDENTIFIER.test(owner) || !(owner in global) || deeper.length) return
    if (member === undefined) return describesGlobal(owner) ? `typeof ${owner} !== 'undefined'` : undefined
    if (member === owner || !IDENTIFIER.test(member) || /[a-z0-9]_[a-z0-9]/.test(member)) return
    return `'${member}' in ${owner} || (${owner}.prototype != null && '${member}' in ${owner}.prototype)`
  }
  if (area === 'api') {
    const [owner, member, ...deeper] = rest
    if (!IDENTIFIER.test(owner) || /_|GlobalScope$/.test(owner) || deeper.length) return
    if (member === undefined) return `typeof ${owner} !== 'undefined'`
    const isStatic = member.endsWith('_static')
    const name = isStatic ? member.slice(0, -'_static'.length) : member
    if (name === owner || !IDENTIFIER.test(name) || name.includes('_')) return
    if (isStatic) return `'${name}' in ${owner}`
    // A capitalized member is a named constructor (Audio, Image, Option), which is a global of its own.
    if (/^[A-Z][a-z]/.test(name)) return `'${name}' in globalThis`
    // Window is [Global], so its members live on the window itself, not on Window.prototype.
    return owner in SINGLETONS ? `'${name}' in ${SINGLETONS[owner]}` : `'${name}' in ${owner}.prototype`
  }
}

// Every derivable key has to pass, because a browser can ship the interface long before its newer members (Firefox
// has Clipboard since 63 but Clipboard.read only since 127). Shallower keys go first so `typeof` guards the member
// checks; Array.prototype.sort is stable, so the feature's own order breaks ties.
function deriveCheck(keys) {
  const depth = key => key.split('.').length
  const codes = [
    ...new Set(
      [...keys]
        .sort((a, b) => depth(a) - depth(b))
        .map(deriveCode)
        .filter(Boolean),
    ),
  ]
  if (!codes.length) return null
  return {kind: 'expr', code: codes.length === 1 ? codes[0] : codes.map(code => `(${code})`).join(' && ')}
}

const mdnUrl = keys => keys.map(lookup).find(compat => compat?.mdn_url)?.mdn_url

/**
 * @returns {{
 *   floor: Array<[string, string]>,
 *   date: string,
 *   cutoff: string,
 *   rows: Array<{section: string, id: string, name: string, href?: string, baselineLow: string | null, check: object | null, support: Array<string | undefined>}>,
 *   minimums: Array<{
 *     browser: string,
 *     name: string,
 *     target: string,
 *     latestOnly: boolean,
 *     gate: {version: string | undefined, features: string[]},
 *     nativeAll: {version: string | undefined, features: string[], missing: string[]},
 *   }>,
 *   errors: string[],
 * }}
 */
export function collectRows() {
  const {floor: resolved, polyfills, native, baseline, errors} = analyzeFeatures()
  if (!resolved.length) throw new Error('The browserslist target resolved to an empty browser floor')
  // Desktop browsers first, in the order of BROWSER_NAMES; `order` reorders analyzeFeatures' `added` pairs to match.
  const rank = index => Object.keys(BROWSER_NAMES).indexOf(resolved[index][0])
  const order = resolved.map((_, index) => index).sort((a, b) => rank(a) - rank(b))
  const floor = order.map(index => resolved[index])
  const cutoff = new Date(baseline.cutoff)
  const covered = new Set()
  const rows = []
  const runtimes = []

  // The earliest version at which baseSupport's check for this entry passes, as checkBaseSupportFloor measures it.
  const runtimeSupport = feature =>
    floor.map(([browser, version]) =>
      measuredCompats(feature)
        .map(compat => runtimeAdded(compat, BCD_BROWSERS[browser], version))
        .filter(Boolean)
        .sort(compareVersion)
        .at(0),
    )

  const addManifestRow = (section, id, check, {feature, added}) => {
    for (const key of feature.bcd) covered.add(key)
    rows.push({
      section,
      id,
      name: feature.name,
      href: mdnUrl(feature.bcd),
      baselineLow: null,
      check,
      support: order.map(index => added[index][1]),
    })
    if (section === 'required') runtimes.push({name: feature.name, versions: runtimeSupport(feature)})
  }
  for (const entry of native) {
    const {global, bcd} = entry.feature
    const check = global ? {kind: 'expr', code: `'${global[1]}' in ${global[0]}`} : deriveCheck(bcd)
    addManifestRow('required', bcd[0], check, entry)
  }
  for (const entry of polyfills) {
    const {polyfill} = entry.feature
    addManifestRow('polyfilled', polyfill, {kind: 'polyfill', key: polyfill}, entry)
  }

  const assumed = []
  for (const [id, feature] of Object.entries(webFeatures)) {
    if (feature.kind !== 'feature' || !isWidelyAvailable(feature.status, cutoff)) continue
    const keys = Object.entries(feature.status.by_compat_key ?? {})
      .filter(([key, status]) => /^(api|javascript)\./.test(key) && isWidelyAvailable(status, cutoff))
      .map(([key]) => key)
    if (!keys.length || keys.every(key => covered.has(key))) continue
    const compats = keys.map(lookup).filter(Boolean)
    const code = SYNTAX[id]
    assumed.push({
      section: 'assumed',
      id,
      name: feature.name,
      href: mdnUrl(keys) ?? feature.spec?.[0],
      baselineLow: feature.status.baseline_low_date.replace('≤', ''),
      check: code ? {kind: 'expr', code} : deriveCheck(keys),
      support: floor.map(([browser, version]) => {
        const browserId = BCD_BROWSERS[browser]
        // A key a browser removed or never shipped would otherwise hide when the rest of the feature arrived.
        const shipped = compats.filter(compat => addedAt([compat], browserId, version) !== undefined)
        return shipped.length ? addedAt(shipped, browserId, version) : undefined
      }),
    })
  }
  assumed.sort((a, b) => b.baselineLow.localeCompare(a.baselineLow) || a.id.localeCompare(b.id))
  rows.push(...assumed)

  const minimums = computeMinimums(
    floor,
    runtimes,
    rows.filter(({section}) => section === 'polyfilled'),
  )

  return {floor, date: baseline.date, cutoff: baseline.cutoff, rows, minimums, errors}
}

// The highest version among the entries that have one, with every name that shares it.
const highest = entries => {
  const shipped = entries.filter(({version}) => version !== undefined)
  const version = shipped
    .map(entry => entry.version)
    .sort(compareVersion)
    .at(-1)
  return {version, features: shipped.filter(entry => entry.version === version).map(({name}) => name)}
}

/**
 * @param {Array<[string, string]>} floor
 * @param {Array<{name: string, versions: Array<string | undefined>}>} runtimes `required` features, with the version at which each passes per floor browser
 * @param {Array<{name: string, support: Array<string | undefined>}>} polyfilled
 */
export function computeMinimums(floor, runtimes, polyfilled) {
  return floor.map(([browser, target], index) => {
    const natives = polyfilled.map(row => ({name: row.name, version: row.support[index]}))
    return {
      browser,
      name: browserName(browser),
      target,
      latestOnly: MOBILE_LATEST_ONLY.includes(browser),
      gate: highest(runtimes.map(({name, versions}) => ({name, version: versions[index]}))),
      nativeAll: {
        ...highest(natives),
        missing: natives.filter(({version}) => version === undefined).map(({name}) => name),
      },
    }
  })
}

export const escapeHtml = value =>
  String(value).replace(
    /[&<>"']/g,
    char => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[char],
  )

// Interpolations are escaped unless they are the output of another html`` call, so markup can't pick up raw text.
class Markup {
  constructor(value) {
    this.value = value
  }
  toString() {
    return this.value
  }
}
const part = value =>
  value instanceof Markup ? value.value : Array.isArray(value) ? value.map(part).join('') : escapeHtml(value)
const html = (strings, ...values) => new Markup(strings.reduce((out, text, i) => out + part(values[i - 1]) + text))

const browserName = browser => BROWSER_NAMES[browser] ?? browser

// The symbol is decorative; the sr-only text carries the state for screen readers. docs/template.html's settle()
// rewrites both.
function liveCell(check) {
  if (!check) {
    return html`<td data-supported="unknown" title="Cannot be detected at runtime">
      <span class="sr-only">Cannot be detected at runtime</span>
      <div aria-hidden="true">?</div>
    </td>`
  }
  const pending = html`<span class="sr-only">Checking</span>
    <div aria-hidden="true">…</div>`
  if (check.kind === 'polyfill') return html`<td data-polyfill="${check.key}">${pending}</td>`
  return html`<td data-code="${check.code}">${pending}</td>`
}

const compareVersion = (a, b) => {
  const [left, right] = [a, b].map(version => version.split('.').map(Number))
  for (let i = 0; i < Math.max(left.length, right.length); i++) {
    const difference = (left[i] ?? 0) - (right[i] ?? 0)
    if (difference) return difference
  }
  return 0
}

// A support cell is the version that shipped the feature. On a polyfilled row, a floor browser that shipped it after
// its floor version (or never) needs apply().
function supportCell(row, version, [browserId, floorVersion]) {
  const browser = browserName(browserId)
  if (row.section === 'polyfilled') {
    if (version === undefined) {
      return html`<td data-supported="polyfilled" title="Not shipped in ${browser}; polyfilled by apply()">
        <div>n/a *</div>
      </td>`
    }
    if (compareVersion(version, floorVersion) > 0) {
      return html`<td
        data-supported="polyfilled"
        title="Polyfilled at ${browser} ${floorVersion}; native in ${version}+"
      >
        <div>${version}+ *</div>
      </td>`
    }
  } else if (version === undefined) {
    return html`<td data-supported="unknown" title="Not shipped in ${browser}"><div>n/a</div></td>`
  }
  return html`<td data-supported="true" title="Shipped in ${browser} ${version}"><div>${version}+</div></td>`
}

export function renderRow(row, floor) {
  const name = html`<code>${row.name}</code>`
  const label = row.href ? html`<a href="${row.href}">${name}</a>` : name
  const baseline = row.baselineLow ? html`<span class="baseline">Baseline ${row.baselineLow}</span>` : ''
  const cells = row.support.map((version, index) => supportCell(row, version, floor[index]))
  return String(
    html`<tr data-id="${row.id}" data-section="${row.section}" data-name="${row.name.toLowerCase()}">
      <th>${label}${baseline}</th>
      ${liveCell(row.check)}${cells}
    </tr>`,
  )
}

// "Set.prototype.union (+6)": the first check at a version, and how many more share it.
const withMore = features => (features.length > 1 ? `${features[0]} (+${features.length - 1})` : features[0])

export function renderMinimums(minimums) {
  return minimums
    .map(m => {
      const target = html`${m.target}+${m.latestOnly ? html` <span class="sub">latest tracked</span>` : ''}`
      const gate = html`${m.gate.version}+ <span class="sub">${withMore(m.gate.features)}</span>`
      const {version, features, missing} = m.nativeAll
      let native = html`All native`
      if (missing.length) {
        native = html`Needs apply()
          <span class="sub">${missing.join(', ')} unshipped${version ? `; others ${version}+` : ''}</span>`
      } else if (version) {
        native = html`${version}+ <span class="sub">${withMore(features)}</span>`
      }
      return String(
        html`<tr>
          <th>${m.name}</th>
          <td>${target}</td>
          <td>${gate}</td>
          <td>${native}</td>
        </tr>`,
      )
    })
    .join('\n')
}

function renderSections({rows, floor}) {
  return SECTIONS.map(({id, title, text}) => {
    const heading = html`<tr class="section-heading" id="section-${id}" data-section="${id}">
      <th colspan="${floor.length + 2}">
        <h2>${title}</h2>
        <p>${text}</p>
      </th>
    </tr>`
    return [heading, ...rows.filter(row => row.section === id).map(row => renderRow(row, floor))].join('\n')
  }).join('\n')
}

function renderNav(rows) {
  const links = SECTIONS.map(({id, label}) => {
    const count = rows.filter(row => row.section === id).length
    return html`<a href="#section-${id}">${label} (${count})</a>`
  })
  return links.join(' · ')
}

const fill = (template, values) =>
  template.replace(/\{\{(\w+)\}\}/g, (_, name) => {
    if (!(name in values)) throw new Error(`docs/template.html has an unknown placeholder {{${name}}}`)
    return values[name]
  })

// lib/*.js import their npm dependencies by bare specifier, which a browser can't resolve. Copy each one into
// _site/vendor and rewrite the import to a relative path. An import map would do the same, but browsers below the
// floor (Safari < 16.4, Firefox < 108) ignore it and the module would fail to load.
export function vendorImports(site, resolve = specifier => fileURLToPath(import.meta.resolve(specifier))) {
  const bare = /\bfrom (['"])([^./'"][^'"]*)\1/g
  for (const file of readdirSync(join(site, 'lib')).filter(name => name.endsWith('.js'))) {
    const path = join(site, 'lib', file)
    const rewritten = readFileSync(path, 'utf8').replace(bare, (_, quote, specifier) => {
      const source = resolve(specifier)
      if (new RegExp(bare.source).test(readFileSync(source, 'utf8'))) {
        throw new Error(`${specifier} imports another package; vendor it too`)
      }
      const target = `vendor/${specifier}.js`
      mkdirSync(dirname(join(site, target)), {recursive: true})
      copyFileSync(source, join(site, target))
      return `from ${quote}../${target}${quote}`
    })
    writeFileSync(path, rewritten)
  }
}

function sha() {
  return process.env.GITHUB_SHA ?? execFileSync('git', ['rev-parse', 'HEAD'], {cwd: root, encoding: 'utf8'}).trim()
}

function build() {
  const lib = join(root, 'lib')
  if (!existsSync(join(lib, 'index.js'))) throw new Error('lib/ is missing; run `npm run build` first')
  const site = join(root, '_site')
  const data = collectRows()
  const commit = sha()
  for (const error of data.errors) console.warn(`warning: ${error}`)

  rmSync(site, {recursive: true, force: true})
  mkdirSync(site)
  cpSync(lib, join(site, 'lib'), {recursive: true})
  copyFileSync(join(root, 'docs', 'favicon.ico'), join(site, 'favicon.ico'))
  vendorImports(site)

  const heading = ({browser, version}) => `${browserName(browser)} ${version}+`
  const floor = data.floor.map(([browser, version]) => ({browser, version}))
  const template = readFileSync(join(root, 'docs', 'template.html'), 'utf8')
  const page = fill(template, {
    date: escapeHtml(data.date),
    cutoff: escapeHtml(data.cutoff),
    floor: escapeHtml(floor.map(heading).join(', ')),
    floorNote: data.floor.some(([browser]) => MOBILE_LATEST_ONLY.includes(browser))
      ? ' Browserslist tracks only the latest release for Chrome Android and Firefox Android.'
      : '',
    nav: renderNav(data.rows),
    colspan: String(floor.length + 2),
    sha: escapeHtml(commit),
    columns: floor.map(column => html`<th>${heading(column)}</th>`).join('\n'),
    minimums: renderMinimums(data.minimums),
    sections: renderSections(data),
  })
  writeFileSync(join(site, 'index.html'), page)
  const counts = SECTIONS.map(({id}) => `${data.rows.filter(row => row.section === id).length} ${id}`)
  console.log(`Wrote _site/index.html (${counts.join(', ')}) from ${commit.slice(0, 7)}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) build()
