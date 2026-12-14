import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'
import {collectRows, escapeHtml, renderRow} from './build-docs.js'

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

test('an assumed feature covered by a required or polyfilled row is not listed again', () => {
  assert.equal(
    rows.some(({id}) => id === 'promise-try'),
    false,
  )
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
