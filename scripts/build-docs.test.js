import assert from 'node:assert/strict'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {collectRows, escapeHtml, renderRow, vendorImports} from './build-docs.js'

const manifest = JSON.parse(readFileSync(new URL('./features.json', import.meta.url), 'utf8'))
const {rows, floor} = collectRows()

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

test('floor cells carry their browser and the version that shipped, omitted for n/a', () => {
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
  assert.match(rendered, /data-supported="true"[^>]*data-browser="safari" data-added="26\.2"/)
  assert.match(rendered, /data-supported="unknown"[^>]*data-browser="firefox">/)
})

test('AbortSignal.timeout records the partial Chrome implementation as data-runtime', () => {
  const row = rows.find(({id}) => id === 'api.AbortSignal.timeout_static')
  const chrome = floor.findIndex(([browser]) => browser === 'chrome')
  assert.ok(chrome >= 0)
  const cell = renderRow(row, floor).match(/<td[^>]*data-browser="chrome"[^>]*>/)[0]
  assert.match(cell, /data-added="124" data-runtime="103"/)
})

test('required rows carry runtimeSupport per floor browser, other rows do not', () => {
  for (const row of rows) {
    if (row.section === 'required') assert.equal(row.runtimeSupport.length, floor.length, row.id)
    else assert.ok(!row.runtimeSupport, row.id)
  }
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
    mkdirSync(join(site, 'lib'))
    writeFileSync(
      join(site, 'lib', 'index.js'),
      `import * as a from './a.js'\nimport * as b from 'invokers-polyfill/fn'\nimport * as c from "invokers-polyfill/fn"\n`,
    )
    vendorImports(site)
    const rewritten = readFileSync(join(site, 'lib', 'index.js'), 'utf8')
    assert.equal(
      rewritten,
      `import * as a from './a.js'\nimport * as b from '../vendor/invokers-polyfill/fn.js'\nimport * as c from "../vendor/invokers-polyfill/fn.js"\n`,
    )
    assert.doesNotMatch(rewritten, /from ['"][^./'"]/)
    assert.ok(readFileSync(join(site, 'vendor', 'invokers-polyfill', 'fn.js'), 'utf8').length > 0)
  } finally {
    rmSync(site, {recursive: true, force: true})
  }
  assert.doesNotMatch(readFileSync(new URL('../docs/template.html', import.meta.url), 'utf8'), /importmap/)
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
