import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {test} from 'node:test'

const manifest = JSON.parse(readFileSync(new URL('./features.json', import.meta.url), 'utf8'))
const fixture = readFileSync(new URL('../test-types/globals.ts', import.meta.url), 'utf8')

test('every polyfill has a non-empty type fixture in test-types/globals.ts', () => {
  const blocks = new Map()
  let current
  for (const line of fixture.split('\n')) {
    const label = line.match(/^\/\/ (\w+)$/)
    if (label) blocks.set((current = label[1]), 0)
    else if (current && line.trim() && !line.trim().startsWith('//')) blocks.set(current, blocks.get(current) + 1)
  }
  for (const {polyfill} of manifest.filter(({kind}) => kind === 'polyfill')) {
    assert.ok(blocks.get(polyfill) > 0, `test-types/globals.ts is missing code under a "// ${polyfill}" label`)
  }
})
