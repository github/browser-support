import assert from 'node:assert/strict'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {collectRows, computeMinimums, escapeHtml, renderMinimums, renderRow, vendorImports} from './build-docs.js'
import {analyzeFeatures} from './analyze-features.js'

const manifest = JSON.parse(readFileSync(new URL('./features.json', import.meta.url), 'utf8'))
const {rows, floor, minimums} = collectRows()

test('Promise.withResolvers is an assumed feature with a runtime check', () => {
  const row = rows.find(({id}) => id === 'promise-withresolvers')
  assert.equal(row?.section, 'assumed')
  assert.equal(row.baselineLow, '2024-03-05')
  assert.equal(row.check?.kind, 'expr')
  assert.match(row.check.code, /^'withResolvers' in Promise/)
  assert.equal(row.support.length, floor.length)
})

test('the iterators row does not mistake the iterator protocol for the Iterator global', () => {
  const row = rows.find(({id}) => id === 'iterators')
  assert.equal(row?.section, 'assumed')
  assert.doesNotMatch(row.check?.code ?? '', /\bIterator\b/)
})

test('a feature is checked on every one of its keys, not only the first', () => {
  const {code} = rows.find(({id}) => id === 'async-clipboard').check
  for (const part of [
    "typeof Clipboard !== 'undefined'",
    "'read' in Clipboard.prototype",
    "typeof ClipboardItem !== 'undefined'",
  ]) {
    assert.ok(code.includes(part), `${part} is missing from ${code}`)
  }
  assert.ok(code.indexOf('typeof Clipboard ') < code.indexOf("'read' in Clipboard.prototype"))
  const parts = code.split(' && ')
  assert.equal(new Set(parts).size, parts.length)
})

test('every polyfill and every native check has a row in its section', () => {
  const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')
  const registered = source.match(/export const polyfills = \{([^}]*)\}/)[1].match(/\w+/g)
  const polyfilled = rows.filter(({section}) => section === 'polyfilled')
  assert.deepEqual(polyfilled.map(({id}) => id).sort(), [...registered].sort())
  for (const {id} of polyfilled) assert.deepEqual(rows.find(row => row.id === id).check, {kind: 'polyfill', key: id})

  const required = rows.filter(({section}) => section === 'required').map(({name}) => name)
  assert.deepEqual(
    required,
    manifest.filter(({kind}) => kind === 'native').map(({name}) => name),
  )
})

test('floor cells show the version that shipped, n/a when it never did', () => {
  const rendered = renderRow(
    {
      section: 'assumed',
      id: 'x',
      name: 'x',
      baselineLow: null,
      check: null,
      support: ['26.2', undefined],
    },
    [
      ['safari', '17.5'],
      ['firefox', '125'],
    ],
  )
  assert.match(rendered, /data-supported="true"[^>]*>\s*<div>26\.2\+<\/div>/)
  assert.match(rendered, /data-supported="unknown"[^>]*>\s*<div>n\/a<\/div>/)
})

test('computeMinimums picks the highest version per browser and every feature that shares it', () => {
  const synthetic = [
    ['chrome', '125'],
    ['safari', '17.5'],
    ['firefox', '127'],
    ['and_chr', '140'],
    ['and_ff', '140'],
  ]
  const runtimes = [
    {name: 'A', versions: ['120', '17.0', '127', '140', '140']},
    {name: 'B', versions: ['124', '17.5', '120', '139', '140']},
    {name: 'C', versions: ['124', '16.4', undefined, '140', '138']},
  ]
  const polyfilled = [
    {name: 'requestIdleCallback', support: ['47', undefined, '55', '47', '55']},
    {name: 'URL.parse()', support: ['126', '18.2', '126', '126', '126']},
    {name: 'bytes()', support: ['144', '26.2', '133', '144', '133']},
  ]
  const [chrome, safari, firefox, andChr, andFf] = computeMinimums(synthetic, runtimes, polyfilled)

  // A gate below the target, with a tie that names both features.
  assert.deepEqual(chrome, {
    browser: 'chrome',
    name: 'Chrome',
    target: '125',
    latestOnly: false,
    gate: {version: '124', features: ['B', 'C']},
    nativeAll: {version: '144', features: ['bytes()'], missing: []},
  })
  // One polyfill never shipped: it is reported as missing and the version tracks the rest.
  assert.deepEqual(safari.gate, {version: '17.5', features: ['B']})
  assert.deepEqual(safari.nativeAll, {version: '26.2', features: ['bytes()'], missing: ['requestIdleCallback']})
  // A feature that never shipped does not count toward the gate.
  assert.deepEqual(firefox.gate, {version: '127', features: ['A']})
  assert.deepEqual(firefox.nativeAll, {version: '133', features: ['bytes()'], missing: []})
  assert.equal(andChr.latestOnly, true)
  assert.equal(andFf.latestOnly, true)
  assert.deepEqual(andChr.gate, {version: '140', features: ['A', 'C']})
  assert.deepEqual(andFf.gate, {version: '140', features: ['A', 'B']})
})

test('computeMinimums leaves versions undefined when nothing shipped', () => {
  const [entry] = computeMinimums(
    [['chrome', '125']],
    [{name: 'A', versions: [undefined]}],
    [{name: 'p', support: [undefined]}],
  )
  assert.deepEqual(entry.gate, {version: undefined, features: []})
  assert.deepEqual(entry.nativeAll, {version: undefined, features: [], missing: ['p']})
})

test('minimums has one entry per floor browser, in order, aimed at its floor version', () => {
  assert.deepEqual(
    minimums.map(({browser}) => browser),
    floor.map(([browser]) => browser),
  )
  assert.deepEqual(
    minimums.map(({target}) => target),
    floor.map(([, version]) => version),
  )
})

test("each browser's gate is the version baseSupport enforces, so a half-shipped feature never inflates it", () => {
  const enforced = new Map(analyzeFeatures().baseSupportFloor.enforced)
  for (const {browser, gate} of minimums) {
    assert.equal(gate.version, enforced.get(browser), browser)
    assert.ok(gate.features.length > 0, `${browser} has no gate feature`)
  }
})

test('nativeAll.missing lists exactly the polyfilled rows a browser never shipped', () => {
  const polyfilled = rows.filter(({section}) => section === 'polyfilled')
  for (const [index, {browser, nativeAll}] of minimums.entries()) {
    assert.deepEqual(
      nativeAll.missing,
      polyfilled.filter(({support}) => support[index] === undefined).map(({name}) => name),
      browser,
    )
  }
})

test('renderMinimums summarizes each browser, flags latest-only ones and escapes text', () => {
  const lt = '<'
  const rendered = renderMinimums([
    {
      browser: 'and_chr',
      name: `${lt}b>Chrome`,
      target: '140',
      latestOnly: true,
      gate: {version: '140', features: ['a', 'b', 'c']},
      nativeAll: {version: undefined, features: [], missing: []},
    },
    {
      browser: 'safari',
      name: 'Safari',
      target: '17.5',
      latestOnly: false,
      gate: {version: '17.5', features: [`${lt}i>x`]},
      nativeAll: {version: '26.2', features: ['y'], missing: ['requestIdleCallback', 'z']},
    },
    {
      browser: 'chrome',
      name: 'Chrome',
      target: '125',
      latestOnly: false,
      gate: {version: '124', features: ['a']},
      nativeAll: {version: '144', features: ['p', 'q'], missing: []},
    },
  ])
  const [mobile, safari, chrome] = rendered.split('</tr>')
  assert.match(mobile, /<th>&lt;b&gt;Chrome<\/th>/)
  assert.match(mobile, /140\+ <span class="sub">latest tracked<\/span>/)
  assert.match(mobile, /140\+ <span class="sub">a \(\+2\)<\/span>/)
  assert.match(mobile, /All native/)
  assert.doesNotMatch(chrome, /latest tracked/)
  assert.match(safari, /&lt;i&gt;x/)
  assert.match(safari, /Needs apply\(\)\s*<span class="sub">requestIdleCallback, z unshipped; others 26\.2\+<\/span>/)
  assert.match(chrome, /144\+ <span class="sub">p \(\+1\)<\/span>/)
  assert.equal(rendered.includes(`${lt}b>`), false)
  assert.equal(rendered.includes(`${lt}i>`), false)
})

test('an assumed feature covered by a required or polyfilled row is not listed again', () => {
  assert.equal(
    rows.some(({id}) => id === 'promise-try'),
    false,
  )
})

const floorCells = html =>
  [...html.matchAll(/<td\s+data-supported="(\w+)"[^>]*>\s*<div>([^<]*)<\/div>/g)].map(match => match.slice(1))

test('a polyfilled row marks floor browsers that shipped after the floor, or never, as polyfilled', () => {
  const rendered = renderRow(
    {
      section: 'polyfilled',
      id: 'x',
      name: 'x',
      baselineLow: null,
      check: {kind: 'polyfill', key: 'x'},
      support: ['47', '18.2', undefined, '125'],
    },
    [
      ['chrome', '125'],
      ['safari', '17.5'],
      ['safari', '17.5'],
      ['chrome', '125'],
    ],
  )
  assert.deepEqual(floorCells(rendered), [
    ['true', '47+'],
    ['polyfilled', '18.2+ *'],
    ['polyfilled', 'n/a *'],
    ['true', '125+'],
  ])
  assert.match(rendered, /title="Polyfilled at Safari 17\.5; native in 18\.2\+"/)
  assert.match(rendered, /title="Not shipped in Safari; polyfilled by apply\(\)"/)
})

test('required and assumed rows keep native styling regardless of version', () => {
  for (const section of ['required', 'assumed']) {
    const rendered = renderRow(
      {
        section,
        id: 'x',
        name: 'x',
        baselineLow: null,
        check: {kind: 'expr', code: 'true'},
        support: ['26.2', undefined],
      },
      [
        ['safari', '17.5'],
        ['safari', '17.5'],
      ],
    )
    assert.deepEqual(floorCells(rendered), [
      ['true', '26.2+'],
      ['unknown', 'n/a'],
    ])
  }
})

test('every polyfilled row of the real table follows the floor comparison', () => {
  for (const row of rows.filter(({section}) => section === 'polyfilled')) {
    const cells = floorCells(renderRow(row, floor))
    assert.equal(cells.length, floor.length)
    for (const [index, [state, text]] of cells.entries()) {
      assert.equal(text.endsWith('*'), state === 'polyfilled', `${row.id} column ${index}`)
    }
  }
})

test('an assumed row shows its Baseline date, and each row carries its section and lowercase name', () => {
  const row = rows.find(({id}) => id === 'promise-withresolvers')
  const rendered = renderRow(row, floor)
  assert.match(rendered, /<span class="baseline">Baseline 2024-03-05<\/span>/)
  assert.match(rendered, /data-section="assumed" data-name="promise\.withresolvers\(\)"/)
})

test('the :modal required row is probed like src/index.ts does', () => {
  const row = rows.find(({id}) => id === 'css.selectors.modal')
  assert.equal(row?.section, 'required')
  assert.deepEqual(row.check, {kind: 'expr', code: "document.body.matches(':modal') === false"})
})

test('live cells carry a sr-only status label and hide their symbol from screen readers', () => {
  const live = check =>
    renderRow({section: 'assumed', id: 'x', name: 'x', baselineLow: null, check, support: []}, []).match(
      /<td[^>]*>[\s\S]*?<\/td>/,
    )[0]
  assert.match(
    live(null),
    /data-supported="unknown"[^>]*>\s*<span class="sr-only">Cannot be detected at runtime<\/span>\s*<div aria-hidden="true">\?<\/div>/,
  )
  for (const check of [
    {kind: 'expr', code: 'true'},
    {kind: 'polyfill', key: 'x'},
  ]) {
    assert.match(live(check), /<span class="sr-only">Checking<\/span>\s*<div aria-hidden="true">…<\/div>/)
  }
})

test('vendorImports rewrites bare imports to relative paths and the page has no import map', () => {
  const site = mkdtempSync(join(tmpdir(), 'build-docs-'))
  try {
    mkdirSync(join(site, 'fake-pkg'))
    const fixture = join(site, 'fake-pkg', 'fn.js')
    writeFileSync(fixture, 'export const ok = true\n')
    const resolve = specifier => {
      assert.equal(specifier, 'fake-pkg/fn')
      return fixture
    }
    mkdirSync(join(site, 'lib'))
    writeFileSync(
      join(site, 'lib', 'index.js'),
      `import * as a from './a.js'\nimport * as b from 'fake-pkg/fn'\nimport * as c from "fake-pkg/fn"\n`,
    )
    vendorImports(site, resolve)
    const rewritten = readFileSync(join(site, 'lib', 'index.js'), 'utf8')
    assert.equal(
      rewritten,
      `import * as a from './a.js'\nimport * as b from '../vendor/fake-pkg/fn.js'\nimport * as c from "../vendor/fake-pkg/fn.js"\n`,
    )
    assert.doesNotMatch(rewritten, /from ['"][^./'"]/)
    assert.equal(readFileSync(join(site, 'vendor', 'fake-pkg', 'fn.js'), 'utf8'), 'export const ok = true\n')
  } finally {
    rmSync(site, {recursive: true, force: true})
  }
  assert.doesNotMatch(readFileSync(new URL('../docs/template.html', import.meta.url), 'utf8'), /importmap/)
})

test('vendorImports rejects a vendored file that imports another bare specifier', () => {
  const site = mkdtempSync(join(tmpdir(), 'build-docs-'))
  try {
    mkdirSync(join(site, 'fake-pkg'))
    const fixture = join(site, 'fake-pkg', 'fn.js')
    writeFileSync(fixture, `import * as other from 'other-pkg'\nexport {other}\n`)
    mkdirSync(join(site, 'lib'))
    writeFileSync(join(site, 'lib', 'index.js'), `import * as b from 'fake-pkg/fn'\n`)
    assert.throws(() => vendorImports(site, () => fixture), /fake-pkg\/fn imports another package; vendor it too/)
  } finally {
    rmSync(site, {recursive: true, force: true})
  }
})

test('interpolated names and checks are escaped', () => {
  const lt = '<'
  assert.equal(escapeHtml(`${lt}b class="a" id='b'>&`), '&lt;b class=&quot;a&quot; id=&#39;b&#39;&gt;&amp;')
  const html = renderRow(
    {
      section: 'assumed',
      id: `"${lt}script>`,
      name: `${lt}img src=x onerror=alert(1)>`,
      href: 'https://example.com/?a="b"',
      baselineLow: null,
      check: {kind: 'expr', code: `x === "1" && y ${lt} 2`},
      support: ['1'],
    },
    [['chrome', '1']],
  )
  assert.equal(html.includes(`${lt}img`), false)
  assert.equal(html.includes(`${lt}script`), false)
  assert.match(html, /&lt;img src=x onerror=alert\(1\)&gt;/)
  assert.match(html, /data-code="x === &quot;1&quot; &amp;&amp; y &lt; 2"/)
})
