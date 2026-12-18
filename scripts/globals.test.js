import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'

const manifest = JSON.parse(readFileSync(new URL('./features.json', import.meta.url), 'utf8'))
const fixture = readFileSync(new URL('../test-types/globals.ts', import.meta.url), 'utf8')

test('every polyfill has a type fixture in test-types/globals.ts', () => {
  const labels = new Set([...fixture.matchAll(/^\/\/ (\w+)$/gm)].map(([, key]) => key))
  for (const {polyfill} of manifest.filter(({kind}) => kind === 'polyfill')) {
    assert.ok(labels.has(polyfill), `test-types/globals.ts is missing a "// ${polyfill}" block`)
  }
})
