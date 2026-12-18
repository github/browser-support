// Compiled as a consumer (lib es2025 + dom) through the package's own `exports` map.
// scripts/globals.test.js requires a non-empty `// <polyfillKey>` block for every polyfill.
import type {} from '@github/browser-support/globals'

// requestIdleCallback
const idleHandle: number = requestIdleCallback(() => {})
cancelIdleCallback(idleHandle)

// scheduler
void scheduler.postTask(() => {}, {priority: 'background'})
void scheduler.yield()
const taskController: TaskController = new TaskController({priority: 'user-visible'})
taskController.setPriority('background')

// commandAndCommandFor
const button = document.createElement('button')
button.command = 'show-modal'
button.commandForElement = document.body

// promiseTry
void Promise.try(() => 1)

// errorIsError
const isError: boolean = Error.isError(new Error('x'))

// iteratorHelpers
const doubled: number[] = Iterator.from([1, 2, 3])
  .map(n => n * 2)
  .toArray()

// iteratorConcat
const combined: number[] = Iterator.concat([1], [2]).toArray()

// explicitResourceManagement
const stack = new DisposableStack()
stack.defer(() => {})
const disposeSymbol: symbol = Symbol.dispose
const asyncDisposeSymbol: symbol = Symbol.asyncDispose

// urlParse
const parsedUrl: URL | null = URL.parse('https://github.com')

// bytes
const blobBytes: Promise<Uint8Array> = new Blob(['x']).bytes()

// regexpEscape
const escaped: string = RegExp.escape('a.b')

// uint8ArrayBase64
const base64: string = new Uint8Array([1, 2, 3]).toBase64()
const fromBase64: Uint8Array = Uint8Array.fromBase64(base64)
const hex: string = fromBase64.toHex()

// mapGetOrInsert
const map = new Map<string, number>()
const inserted: number = map.getOrInsert('a', 1)
const computed: number = new WeakMap<object, number>().getOrInsertComputed({}, () => 2)

// readableStreamIteration
async function readChunks(stream: ReadableStream<Uint8Array>) {
  for await (const chunk of stream) void chunk
}
void readChunks

// dialogRequestClose
document.createElement('dialog').requestClose()

export {
  doubled,
  combined,
  isError,
  disposeSymbol,
  asyncDisposeSymbol,
  parsedUrl,
  blobBytes,
  escaped,
  inserted,
  computed,
  hex,
}
