import * as requestIdleCallback from './requestidlecallback.js'
import * as scheduler from './scheduler.js'
import * as commandAndCommandFor from 'invokers-polyfill/fn'
import * as promiseTry from './promise-try.js'
import * as errorIsError from './error-is-error.js'
import * as iteratorHelpers from './iterator-helpers.js'
import * as iteratorConcat from './iterator-concat.js'
import * as explicitResourceManagement from './explicit-resource-management.js'
import * as urlParse from './url-parse.js'
import * as bytes from './bytes.js'
import * as regexpEscape from './regexp-escape.js'
import * as uint8ArrayBase64 from './uint8array-base64.js'
import * as mapGetOrInsert from './map-get-or-insert.js'
import * as readableStreamIteration from './readable-stream-iteration.js'
import * as dialogRequestClose from './dialog-request-close.js'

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
  // ES2025
  typeof Set === 'function' &&
  'union' in Set.prototype &&
  'intersection' in Set.prototype &&
  'difference' in Set.prototype &&
  'symmetricDifference' in Set.prototype &&
  'isSubsetOf' in Set.prototype &&
  'isSupersetOf' in Set.prototype &&
  'isDisjointFrom' in Set.prototype &&
  // Floor gates: members that raise the runtime floor of Chrome and Safari to the browserslist target
  typeof ShadowRoot === 'function' &&
  'clonable' in ShadowRoot.prototype &&
  typeof CSSImportRule === 'function' &&
  'supportsText' in CSSImportRule.prototype &&
  // 'requestIdleCallback' in window && // Polyfilled
  true

export const polyfills = {
  requestIdleCallback,
  scheduler,
  commandAndCommandFor,
  promiseTry,
  errorIsError,
  iteratorHelpers,
  iteratorConcat,
  explicitResourceManagement,
  urlParse,
  bytes,
  regexpEscape,
  uint8ArrayBase64,
  mapGetOrInsert,
  readableStreamIteration,
  dialogRequestClose,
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
