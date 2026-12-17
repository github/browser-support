type Options = Record<string, unknown>
type Decoded = {read: number; written: number; error: boolean}
type Method = (this: unknown, ...args: never[]) => unknown

const ALPHABETS = ['base64', 'base64url'] as const
const LAST_CHUNKS = ['loose', 'strict', 'stop-before-partial'] as const
const BASE64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

// Captured in apply() so later changes to %TypedArray%.prototype can't affect the polyfill.
let getTag: (this: unknown) => unknown
let keys: (this: unknown) => unknown
let getLength: (this: unknown) => number

// Built on first use so that merely importing this module does no work.
let hexTable: string[] | undefined

function getHexTable(): string[] {
  if (!hexTable) {
    hexTable = []
    for (let i = 0; i < 256; i++) hexTable.push((i + 256).toString(16).slice(1))
  }
  return hexTable
}

function getOptions(options: unknown): Options {
  if (options === undefined) return {}
  if ((typeof options !== 'object' || options === null) && typeof options !== 'function') {
    throw new TypeError('options must be an object')
  }
  return options as Options
}

// The first entry of `allowed` is the default
function getChoice<T extends string>(options: Options, key: string, allowed: readonly T[]): T {
  const value = options[key]
  if (value === undefined) return allowed[0]!
  if (!allowed.includes(value as T)) throw new TypeError(`Invalid ${key}`)
  return value as T
}

function validate(that: unknown): Uint8Array {
  if (getTag.call(that) !== 'Uint8Array') throw new TypeError('Receiver must be a Uint8Array')
  return that as Uint8Array
}

// %TypedArray%.prototype.keys throws a TypeError for a detached or out of bounds array, and has no other effect
function validateBuffer(that: unknown): void {
  keys.call(that)
}

function skipWhitespace(string: string, index: number): number {
  for (; index < string.length; index++) {
    const code = string.charCodeAt(index)
    if (code !== 32 && (code < 9 || code > 13 || code === 11)) break
  }
  return index
}

function sextet(code: number, url: boolean): number {
  if (code >= 65 && code <= 90) return code - 65
  if (code >= 97 && code <= 122) return code - 71
  if (code >= 48 && code <= 57) return code + 4
  if (code === (url ? 45 : 43)) return 62
  return code === (url ? 95 : 47) ? 63 : -1
}

// Writes at most `max` bytes into `bytes`, which must be able to hold them. Bytes decoded before an error stay written.
function decodeBase64(string: string, alphabet: string, lastChunk: string, bytes: Uint8Array, max: number): Decoded {
  let written = 0
  const length = string.length
  let read = 0
  let index = 0
  let chunk = 0
  let count = 0
  const fail = () => ({read, written, error: true})
  const done = (at: number) => ({read: at, written, error: false})
  // Appends the bytes of the pending 2-4 character chunk, unless it has non-zero unused trailing bits when `strict`
  // (error) or does not fit in the target (full)
  const flush = (strict: boolean) => {
    const bits = chunk << (6 * (4 - count))
    if (strict && bits & (0xffffff >> (8 * (count - 1)))) return 'error'
    if (count - 1 > max - written) return 'full'
    for (let i = 0; i < count - 1; i++) bytes[written++] = (bits >> (16 - 8 * i)) & 255
    return 'ok'
  }

  if (max === 0) return done(0)
  for (;;) {
    index = skipWhitespace(string, index)
    if (index === length) {
      if (count && lastChunk === 'stop-before-partial') return done(read)
      if (count && (lastChunk !== 'loose' || count === 1)) return fail()
      return done(count && flush(false) === 'full' ? read : length)
    }
    if (string[index++] === '=') {
      if (count < 2) return fail()
      index = skipWhitespace(string, index)
      if (count === 2) {
        if (index === length) return lastChunk === 'stop-before-partial' ? done(read) : fail()
        if (string[index] === '=') index = skipWhitespace(string, index + 1)
      }
      if (index < length) return fail()
      const result = flush(lastChunk === 'strict')
      return result === 'error' ? fail() : done(result === 'full' ? read : length)
    }
    const value = sextet(string.charCodeAt(index - 1), alphabet === 'base64url')
    if (value < 0) return fail()
    chunk = (chunk << 6) | value
    if (++count === 4) {
      if (flush(false) === 'full') return done(read)
      chunk = count = 0
      read = index
    }
  }
}

function hexValue(code: number): number {
  const digit = code - 48
  if (digit >= 0 && digit < 10) return digit
  const letter = (code | 32) - 97
  return letter >= 0 && letter < 6 ? letter + 10 : -1
}

function decodeHex(string: string, bytes: Uint8Array, max: number): Decoded {
  let read = 0
  let written = 0
  if (string.length % 2) return {read, written, error: true}
  while (read < string.length && written < max) {
    const high = hexValue(string.charCodeAt(read))
    const low = hexValue(string.charCodeAt(read + 1))
    if (high < 0 || low < 0) return {read, written, error: true}
    read += 2
    bytes[written++] = (high << 4) | low
  }
  return {read, written, error: false}
}

function finish({read, written, error}: Decoded): {read: number; written: number} {
  if (error) throw new SyntaxError('Invalid input')
  return {read, written}
}

// The decoded size never exceeds the upper bound the buffer was allocated with, so trimming only copies when needed
function create(bytes: Uint8Array, decoded: Decoded): Uint8Array {
  const {written} = finish(decoded)
  return written === bytes.length ? bytes : bytes.slice(0, written)
}

function requireString(string: unknown): string {
  if (typeof string !== 'string') throw new TypeError('Argument must be a string')
  return string
}

// Method shorthand keeps these non-constructors without a prototype, and parameters with defaults match the native `length`.
const statics = {
  fromBase64(string: unknown, options: unknown = undefined): Uint8Array {
    requireString(string)
    const opts = getOptions(options)
    const alphabet = getChoice(opts, 'alphabet', ALPHABETS)
    const lastChunk = getChoice(opts, 'lastChunkHandling', LAST_CHUNKS)
    const bytes = new Uint8Array(Math.floor((string as string).length * 0.75))
    return create(bytes, decodeBase64(string as string, alphabet, lastChunk, bytes, Infinity))
  },
  fromHex(string: unknown): Uint8Array {
    const bytes = new Uint8Array(requireString(string).length >>> 1)
    return create(bytes, decodeHex(string as string, bytes, Infinity))
  },
}

const prototype = {
  toBase64(this: unknown, options: unknown = undefined): string {
    const array = validate(this)
    const opts = getOptions(options)
    const alphabet = getChoice(opts, 'alphabet', ALPHABETS)
    const omitPadding = Boolean(opts['omitPadding'])
    validateBuffer(array)
    const table = alphabet === 'base64url' ? `${BASE64.slice(0, 62)}-_` : BASE64
    let result = ''
    const length = getLength.call(array)
    for (let i = 0; i < length; i += 3) {
      const bits = (array[i]! << 16) | ((array[i + 1] || 0) << 8) | (array[i + 2] || 0)
      result += table[bits >> 18]! + table[(bits >> 12) & 63]! + table[(bits >> 6) & 63]! + table[bits & 63]!
    }
    const rest = length % 3
    if (!rest) return result
    return result.slice(0, rest - 3) + (omitPadding ? '' : '='.repeat(3 - rest))
  },
  toHex(this: unknown): string {
    const array = validate(this)
    validateBuffer(array)
    const hex = getHexTable()
    let result = ''
    const length = getLength.call(array)
    for (let i = 0; i < length; i++) result += hex[array[i]!]!
    return result
  },
  setFromBase64(this: unknown, string: unknown, options: unknown = undefined): {read: number; written: number} {
    const array = validate(this)
    requireString(string)
    const opts = getOptions(options)
    const alphabet = getChoice(opts, 'alphabet', ALPHABETS)
    const lastChunk = getChoice(opts, 'lastChunkHandling', LAST_CHUNKS)
    validateBuffer(array)
    return finish(decodeBase64(string as string, alphabet, lastChunk, array, getLength.call(array)))
  },
  setFromHex(this: unknown, string: unknown): {read: number; written: number} {
    const array = validate(this)
    requireString(string)
    validateBuffer(array)
    return finish(decodeHex(string as string, array, getLength.call(array)))
  },
}

const targets = (): Array<[Record<string, unknown>, Record<string, Method>]> => [
  [Uint8Array as unknown as Record<string, unknown>, statics as unknown as Record<string, Method>],
  [Uint8Array.prototype as unknown as Record<string, unknown>, prototype as unknown as Record<string, Method>],
]

/*#__PURE__*/
export function isSupported(): boolean {
  return targets().every(([target, methods]) => Object.keys(methods).every(name => typeof target[name] === 'function'))
}

/*#__PURE__*/
export function isPolyfilled(): boolean {
  return targets().every(([target, methods]) => Object.keys(methods).every(name => target[name] === methods[name]))
}

export function apply(): void {
  if (isSupported()) return
  const typedArray = Object.getPrototypeOf(Uint8Array.prototype) as {keys: () => unknown}
  getTag = Object.getOwnPropertyDescriptor(typedArray, Symbol.toStringTag)!.get!
  getLength = Object.getOwnPropertyDescriptor(typedArray, 'length')!.get! as typeof getLength
  keys = typedArray.keys
  // Each method is installed on its own: engines shipped them at different times
  for (const [target, methods] of targets()) {
    for (const [name, value] of Object.entries(methods)) {
      if (typeof target[name] !== 'function') {
        Object.defineProperty(target, name, {value, writable: true, enumerable: false, configurable: true})
      }
    }
  }
}
