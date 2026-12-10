// Single source of truth for what this library polyfills or requires natively.
// Imported by scripts/check-features.js (Node) and test/index.js (browser).

/** @typedef {{kind: 'polyfill', name: string, polyfill: string, bcd: string[]}} PolyfillFeature */
/**
 * `global` is [path from globalThis to the owner object, property], used by tests to delete the feature at runtime.
 * Omit it when the check can't be removed at runtime.
 * @typedef {{kind: 'native', name: string, bcd: string[], global?: [string, string]}} NativeFeature
 */

/** @type {Array<PolyfillFeature | NativeFeature>} */
export const features = [
  // Polyfills: `polyfill` must be a key of `polyfills` in src/index.ts
  {
    kind: 'polyfill',
    name: 'requestIdleCallback',
    polyfill: 'requestIdleCallback',
    bcd: ['api.Window.requestIdleCallback'],
  },
  {
    kind: 'polyfill',
    name: 'command & commandfor',
    polyfill: 'commandAndCommandFor',
    bcd: ['api.HTMLButtonElement.command', 'api.HTMLButtonElement.commandForElement'],
  },
  {kind: 'polyfill', name: 'Promise.try', polyfill: 'promiseTry', bcd: ['javascript.builtins.Promise.try']},
  {
    kind: 'polyfill',
    name: 'Iterator helpers',
    polyfill: 'iteratorHelpers',
    bcd: [
      'javascript.builtins.Iterator.from',
      'javascript.builtins.Iterator.map',
      'javascript.builtins.Iterator.filter',
      'javascript.builtins.Iterator.take',
      'javascript.builtins.Iterator.drop',
      'javascript.builtins.Iterator.flatMap',
      'javascript.builtins.Iterator.reduce',
      'javascript.builtins.Iterator.toArray',
      'javascript.builtins.Iterator.forEach',
      'javascript.builtins.Iterator.some',
      'javascript.builtins.Iterator.every',
      'javascript.builtins.Iterator.find',
    ],
  },
  {
    kind: 'polyfill',
    name: 'Set methods',
    polyfill: 'setMethods',
    bcd: [
      'javascript.builtins.Set.union',
      'javascript.builtins.Set.intersection',
      'javascript.builtins.Set.difference',
      'javascript.builtins.Set.symmetricDifference',
      'javascript.builtins.Set.isSubsetOf',
      'javascript.builtins.Set.isSupersetOf',
      'javascript.builtins.Set.isDisjointFrom',
    ],
  },
  {kind: 'polyfill', name: 'ClipboardItem', polyfill: 'clipboardItem', bcd: ['api.ClipboardItem']},
  {
    kind: 'polyfill',
    name: 'navigator.clipboard read/write',
    polyfill: 'navigatorClipboard',
    bcd: ['api.Clipboard.read', 'api.Clipboard.write'],
  },

  // Native: one per check in `baseSupport` in src/index.ts
  {kind: 'native', name: 'globalThis', bcd: ['javascript.builtins.globalThis']},
  {
    kind: 'native',
    name: 'Object.fromEntries',
    bcd: ['javascript.builtins.Object.fromEntries'],
    global: ['Object', 'fromEntries'],
  },
  {
    kind: 'native',
    name: 'Array.prototype.flatMap',
    bcd: ['javascript.builtins.Array.flatMap'],
    global: ['Array.prototype', 'flatMap'],
  },
  {
    kind: 'native',
    name: 'String.prototype.trimEnd',
    bcd: ['javascript.builtins.String.trimEnd'],
    global: ['String.prototype', 'trimEnd'],
  },
  {
    kind: 'native',
    name: 'Promise.allSettled',
    bcd: ['javascript.builtins.Promise.allSettled'],
    global: ['Promise', 'allSettled'],
  },
  {
    kind: 'native',
    name: 'String.prototype.matchAll',
    bcd: ['javascript.builtins.String.matchAll'],
    global: ['String.prototype', 'matchAll'],
  },
  {
    kind: 'native',
    name: 'String.prototype.replaceAll',
    bcd: ['javascript.builtins.String.replaceAll'],
    global: ['String.prototype', 'replaceAll'],
  },
  {kind: 'native', name: 'Promise.any', bcd: ['javascript.builtins.Promise.any'], global: ['Promise', 'any']},
  {
    kind: 'native',
    name: 'String.prototype.at',
    bcd: ['javascript.builtins.String.at'],
    global: ['String.prototype', 'at'],
  },
  {
    kind: 'native',
    name: 'Array.prototype.at',
    bcd: ['javascript.builtins.Array.at'],
    global: ['Array.prototype', 'at'],
  },
  {kind: 'native', name: 'Object.hasOwn', bcd: ['javascript.builtins.Object.hasOwn'], global: ['Object', 'hasOwn']},
  {
    kind: 'native',
    name: 'Array.prototype.toSorted',
    bcd: ['javascript.builtins.Array.toSorted'],
    global: ['Array.prototype', 'toSorted'],
  },
  {
    kind: 'native',
    name: 'Array.prototype.toReversed',
    bcd: ['javascript.builtins.Array.toReversed'],
    global: ['Array.prototype', 'toReversed'],
  },
  {
    kind: 'native',
    name: 'Array.prototype.toSpliced',
    bcd: ['javascript.builtins.Array.toSpliced'],
    global: ['Array.prototype', 'toSpliced'],
  },
  {
    kind: 'native',
    name: 'Array.prototype.with',
    bcd: ['javascript.builtins.Array.with'],
    global: ['Array.prototype', 'with'],
  },
  {
    kind: 'native',
    name: 'Array.prototype.findLast',
    bcd: ['javascript.builtins.Array.findLast'],
    global: ['Array.prototype', 'findLast'],
  },
  {
    kind: 'native',
    name: 'Array.prototype.findLastIndex',
    bcd: ['javascript.builtins.Array.findLastIndex'],
    global: ['Array.prototype', 'findLastIndex'],
  },
  {
    kind: 'native',
    name: 'String.prototype.toWellFormed',
    bcd: ['javascript.builtins.String.toWellFormed'],
    global: ['String.prototype', 'toWellFormed'],
  },
  {
    kind: 'native',
    name: 'String.prototype.isWellFormed',
    bcd: ['javascript.builtins.String.isWellFormed'],
    global: ['String.prototype', 'isWellFormed'],
  },
  {kind: 'native', name: 'AbortSignal.abort', bcd: ['api.AbortSignal.abort_static'], global: ['AbortSignal', 'abort']},
  {
    kind: 'native',
    name: 'AbortSignal.timeout',
    bcd: ['api.AbortSignal.timeout_static'],
    global: ['AbortSignal', 'timeout'],
  },
  {kind: 'native', name: 'AbortSignal.any', bcd: ['api.AbortSignal.any_static'], global: ['AbortSignal', 'any']},
  {kind: 'native', name: 'queueMicrotask', bcd: ['api.queueMicrotask'], global: ['globalThis', 'queueMicrotask']},
  {
    kind: 'native',
    name: 'HTMLDialogElement',
    bcd: ['api.HTMLDialogElement'],
    global: ['globalThis', 'HTMLDialogElement'],
  },
  {kind: 'native', name: ':modal', bcd: ['css.selectors.modal']},
  {
    kind: 'native',
    name: 'AggregateError',
    bcd: ['javascript.builtins.AggregateError'],
    global: ['globalThis', 'AggregateError'],
  },
  {kind: 'native', name: 'BroadcastChannel', bcd: ['api.BroadcastChannel'], global: ['globalThis', 'BroadcastChannel']},
  {
    kind: 'native',
    name: 'crypto.randomUUID',
    bcd: ['api.Crypto.randomUUID'],
    global: ['Crypto.prototype', 'randomUUID'],
  },
  {
    kind: 'native',
    name: 'Element.prototype.replaceChildren',
    bcd: ['api.Element.replaceChildren'],
    global: ['Element.prototype', 'replaceChildren'],
  },
  {
    kind: 'native',
    name: 'HTMLFormElement.prototype.requestSubmit',
    bcd: ['api.HTMLFormElement.requestSubmit'],
    global: ['HTMLFormElement.prototype', 'requestSubmit'],
  },
  {kind: 'native', name: 'URL.canParse', bcd: ['api.URL.canParse_static'], global: ['URL', 'canParse']},
  {kind: 'native', name: 'reportError', bcd: ['api.reportError'], global: ['globalThis', 'reportError']},
]
