import * as requestIdleCallback from './requestidlecallback.js'
import * as commandAndCommandFor from 'invokers-polyfill/fn'
import * as promiseTry from './promise-try.js'
import * as iteratorHelpers from './iterator-helpers.js'
import * as setMethods from './set-methods.js'
import * as clipboardItem from './clipboarditem.js'
import * as navigatorClipboard from './navigator-clipboard.js'
import * as urlParse from './url-parse.js'
import * as bytes from './bytes.js'

let supportsModalPseudo = false
try {
  // This will error in older browsers
  supportsModalPseudo = document.body.matches(':modal') === false
} catch {
  supportsModalPseudo = false
}

export const baseSupport =
  typeof globalThis === 'object' &&
  // ES2019
  'fromEntries' in Object &&
  'flatMap' in Array.prototype &&
  'trimEnd' in String.prototype &&
  // ES2020
  'allSettled' in Promise &&
  'matchAll' in String.prototype &&
  // ES2021
  'replaceAll' in String.prototype &&
  'any' in Promise &&
  // ES2022
  'at' in String.prototype &&
  'at' in Array.prototype &&
  'hasOwn' in Object &&
  // ES2023
  'toSorted' in Array.prototype &&
  'toReversed' in Array.prototype &&
  'toSpliced' in Array.prototype &&
  'with' in Array.prototype &&
  'findLast' in Array.prototype &&
  'findLastIndex' in Array.prototype &&
  // ES2024
  'toWellFormed' in String.prototype &&
  'isWellFormed' in String.prototype &&
  // ESNext
  'abort' in AbortSignal &&
  'timeout' in AbortSignal &&
  'any' in AbortSignal &&
  // DOM / HTML and other specs
  typeof queueMicrotask === 'function' &&
  typeof HTMLDialogElement === 'function' &&
  supportsModalPseudo &&
  typeof AggregateError === 'function' &&
  typeof BroadcastChannel === 'function' &&
  'randomUUID' in crypto &&
  'replaceChildren' in Element.prototype &&
  'requestSubmit' in HTMLFormElement.prototype &&
  'canParse' in URL &&
  'reportError' in globalThis &&
  // 'requestIdleCallback' in window && // Polyfilled
  true

export const polyfills = {
  requestIdleCallback,
  commandAndCommandFor,
  promiseTry,
  iteratorHelpers,
  setMethods,
  clipboardItem,
  navigatorClipboard,
  urlParse,
  bytes,
}

export function isSupported() {
  return baseSupport && Object.values(polyfills).every(polyfill => polyfill.isSupported())
}

export function isPolyfilled() {
  return Object.values(polyfills).every(polyfill => polyfill.isPolyfilled())
}

export function apply() {
  for (const polyfill of Object.values(polyfills)) {
    if (!polyfill.isSupported()) polyfill.apply()
  }
}
