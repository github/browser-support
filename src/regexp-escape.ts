type RegExpConstructorWithEscape = RegExpConstructor & {escape?: (string: string) => string}

const controlEscapes: Record<string, string> = {'\t': '\\t', '\n': '\\n', '\v': '\\v', '\f': '\\f', '\r': '\\r'}

// Every match is a single UTF-16 code unit. A leading digit or letter is hex-escaped so that the output can't extend a
// preceding `\0` or `\c` escape. With the `u` flag a lone surrogate matches but half of a valid pair doesn't, and `\s`
// is exactly WhiteSpace plus LineTerminator.
const escapable = /^[0-9A-Za-z]|[\^$\\.*+?()[\]{}|/]|[,\-=<>#&!%:;@~'`"\s]|[\ud800-\udfff]/gu

// A method (rather than a function declaration) is not a constructor and is named `escape`, as the native one is.
const regExpEscape = {
  escape(string: unknown): string {
    if (typeof string !== 'string') throw new TypeError('RegExp.escape requires a string')
    return string.replace(escapable, char => {
      if ('^$\\.*+?()[]{}|/'.includes(char)) return `\\${char}`
      const control = controlEscapes[char]
      if (control) return control
      const code = char.charCodeAt(0)
      const hex = code.toString(16)
      return code < 0x100 ? `\\x${hex.padStart(2, '0')}` : `\\u${hex.padStart(4, '0')}`
    })
  },
}.escape

/*#__PURE__*/
export function isSupported(): boolean {
  return typeof (RegExp as RegExpConstructorWithEscape).escape === 'function'
}

/*#__PURE__*/
export function isPolyfilled(): boolean {
  return (RegExp as RegExpConstructorWithEscape).escape === regExpEscape
}

export function apply(): void {
  if (!isSupported()) {
    Object.defineProperty(RegExp, 'escape', {
      value: regExpEscape,
      writable: true,
      enumerable: false,
      configurable: true,
    })
  }
}
