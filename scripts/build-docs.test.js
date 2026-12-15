import assert from 'node:assert/strict'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {test} from 'node:test'
import {collectRows, escapeHtml, renderRow, vendorImports} from './build-docs.js'

const manifest = JSON.parse(readFileSync(new URL('./features.json', import.meta.url), 'utf8'))
const {rows, floor} = collectRows()

test('Promise.withResolvers is a reference-only assumed feature', () => {
  const row = rows.find(({id}) => id === 'promise-withresolvers')
  assert.equal(row?.section, 'assumed')
  assert.equal(row.baselineLow, '2024-03-05')
  assert.equal(row.check, null)
  assert.equal(row.support.length, floor.length)
  const rendered = renderRow(row, floor)
  assert.doesNotMatch(rendered, /data-code|data-polyfill/)
  assert.equal(rendered.match(/<td[\s>]/g).length, floor.length)
  assert.match(rendered, /<span class="baseline">Baseline 2024-03-05<\/span>/)
})

test('no assumed row is live-probed and every live row has a check', () => {
  for (const row of rows) assert.equal(row.check === null, row.section === 'assumed', row.id)
})

test('every polyfill and every native check has a row in its section', () => {
  const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8')
  const registered = source.match(/export const polyfills = \{([^}]*)\}/)[1].match(/\w+/g) ?? []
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
  assert.match(rendered, /data-section="assumed" data-name="promise\.withresolvers\(\)"/)
})

test('the :modal required row is probed like src/index.ts does', () => {
  const row = rows.find(({id}) => id === 'css.selectors.modal')
  assert.equal(row?.section, 'required')
  assert.deepEqual(row.check, {kind: 'expr', code: "document.body.matches(':modal') === false"})
})

test('live cells carry a sr-only status label and hide their symbol from screen readers', () => {
  const live = check =>
    renderRow({section: 'required', id: 'x', name: 'x', baselineLow: null, check, support: []}, []).match(
      /<td[^>]*>[\s\S]*?<\/td>/,
    )[0]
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
      section: 'required',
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
