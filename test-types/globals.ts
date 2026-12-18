// Triple-slash reference by path: the lint rule prefers imports, which would not load the lib references the same way.
// eslint-disable-next-line @typescript-eslint/triple-slash-reference
/// <reference path="../globals.d.ts" />

// Compiled as a consumer with lib es2025 + dom. Each block uses an API its polyfill provides.
// A relative path is used because TypeScript does not resolve a package's own name in a types reference.
// scripts/globals.test.js requires a `// <polyfillKey>` label for every polyfill.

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
