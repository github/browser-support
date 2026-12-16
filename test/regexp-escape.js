import {expect} from 'chai'
import {apply, isPolyfilled, isSupported} from '../src/regexp-escape.ts'

const nativeDescriptor = Object.getOwnPropertyDescriptor(RegExp, 'escape')
const nativeEscape = nativeDescriptor?.value

const restore = () => {
  if (nativeDescriptor) Object.defineProperty(RegExp, 'escape', nativeDescriptor)
  else delete RegExp.escape
}

// The polyfilled method, installed over whatever the browser ships.
const polyfilled = () => {
  delete RegExp.escape
  apply()
  return RegExp.escape
}

// Seeded so a failure reproduces
const random = seed => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

const interesting = [
  ...Array.from({length: 0x180}, (_, i) => i),
  0x1680, 0x180e, 0x2000, 0x200a, 0x200b, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff, 0xfffd,
  0xd7ff, 0xd800, 0xdbff, 0xdc00, 0xdfff, 0xe000, 0xffff, 0x10000, 0x1f600, 0x10ffff,
] // prettier-ignore

describe('regexp-escape', () => {
  afterEach(restore)

  it('has standard isSupported, isPolyfilled, apply API', () => {
    expect(isSupported).to.be.a('function')
    expect(isPolyfilled).to.be.a('function')
    expect(apply).to.be.a('function')
    expect(isSupported()).to.be.a('boolean')
    expect(isPolyfilled()).to.equal(false)
  })

  describe('apply', () => {
    it('installs RegExp.escape when missing', () => {
      delete RegExp.escape
      expect(isSupported()).to.equal(false)
      expect(isPolyfilled()).to.equal(false)
      apply()
      expect(isSupported()).to.equal(true)
      expect(isPolyfilled()).to.equal(true)
    })

    it('installs a writable, configurable, non-enumerable method like the native one', () => {
      const escape = polyfilled()
      expect(Object.getOwnPropertyDescriptor(RegExp, 'escape')).to.eql({
        value: escape,
        writable: true,
        enumerable: false,
        configurable: true,
      })
      expect(escape.name).to.equal('escape')
      expect(escape.length).to.equal(1)
      expect(() => new escape('a')).to.throw(TypeError)
    })

    it('leaves a native implementation alone', () => {
      function escape() {}
      Object.defineProperty(RegExp, 'escape', {value: escape, writable: true, configurable: true})
      apply()
      expect(RegExp.escape).to.equal(escape)
      expect(isSupported()).to.equal(true)
      expect(isPolyfilled()).to.equal(false)
    })
  })

  describe('escape', () => {
    it('returns an empty string for an empty string', () => {
      expect(polyfilled()('')).to.equal('')
    })

    it('hex-escapes only a leading digit or letter', () => {
      const escape = polyfilled()
      expect(escape('foo')).to.equal('\\x66oo')
      expect(escape('9lives')).to.equal('\\x39lives')
      expect(escape('Zed')).to.equal('\\x5aed')
      expect(escape('_a')).to.equal('_a')
      expect(escape('é1')).to.equal('é1')
    })

    it('backslash-escapes syntax characters and slash', () => {
      expect(polyfilled()('_^$\\.*+?()[]{}|/')).to.equal('_\\^\\$\\\\\\.\\*\\+\\?\\(\\)\\[\\]\\{\\}\\|\\/')
    })

    it('uses control escapes for tab, newline, vertical tab, form feed and carriage return', () => {
      expect(polyfilled()('_\t\n\v\f\r')).to.equal('_\\t\\n\\v\\f\\r')
    })

    it('hex-escapes other punctuators and white space', () => {
      expect(polyfilled()('_,-=<>#&!%:;@~\'`" ')).to.equal(
        '_\\x2c\\x2d\\x3d\\x3c\\x3e\\x23\\x26\\x21\\x25\\x3a\\x3b\\x40\\x7e\\x27\\x60\\x22\\x20',
      )
    })

    it('escapes white space, line terminators and lone surrogates, with \\x or \\u as the code unit needs', () => {
      expect(polyfilled()('_\u00a0\u2028\u2029\ufeff\u3000\ud800')).to.equal(
        '_\\xa0\\u2028\\u2029\\ufeff\\u3000\\ud800',
      )
      expect(polyfilled()('_\udfffx\udc00\ud800')).to.equal('_\\udfffx\\udc00\\ud800')
    })

    it('leaves valid surrogate pairs and other characters unchanged', () => {
      expect(polyfilled()('_😀é中')).to.equal('_😀é中')
    })

    it('throws a TypeError for anything but a string primitive', () => {
      const escape = polyfilled()
      for (const value of [undefined, null, 1, true, Symbol('s'), 1n, {}, [], ['a'], new String('a'), () => 'a']) {
        expect(() => escape(value), String(typeof value)).to.throw(TypeError)
      }
      expect(() => escape()).to.throw(TypeError)
    })

    it('does not depend on its receiver', () => {
      const escape = polyfilled()
      expect(escape.call(undefined, '.')).to.equal('\\.')
      expect(escape.call({}, '.')).to.equal('\\.')
    })

    it('produces output that matches exactly the input when used in a RegExp', () => {
      const escape = polyfilled()
      for (const cp of interesting) {
        const text = `${String.fromCodePoint(cp)}${String.fromCodePoint(cp)}`
        expect(new RegExp(`^${escape(text)}$`, 'u').test(text), cp.toString(16)).to.equal(true)
      }
    })

    // Skipped in a browser that has no native implementation to compare against
    const describeNative = typeof nativeEscape === 'function' ? describe : describe.skip

    describeNative('compared with the native implementation', () => {
      it('matches for every code point as the first and as a later character', () => {
        const escape = polyfilled()
        for (let cp = 0; cp <= 0x10ffff; cp++) {
          const char = String.fromCodePoint(cp)
          if (escape(char) !== nativeEscape(char)) expect.fail(`first U+${cp.toString(16)}`)
          if (escape(`_${char}`) !== nativeEscape(`_${char}`)) expect.fail(`later U+${cp.toString(16)}`)
        }
      }).timeout(30000)

      it('matches for seeded random strings, including lone and paired surrogates', () => {
        const escape = polyfilled()
        const next = random(20250101)
        for (let i = 0; i < 20000; i++) {
          let text = ''
          for (let length = Math.floor(next() * 12); length > 0; length--) {
            const cp = interesting[Math.floor(next() * interesting.length)]
            // Mix in raw code units so surrogates sometimes pair up and sometimes stay lone
            text += next() < 0.3 ? String.fromCharCode(Math.floor(next() * 0x10000)) : String.fromCodePoint(cp)
          }
          if (escape(text) !== nativeEscape(text)) expect.fail(JSON.stringify(text))
        }
      })

      it('throws the same kind of error for non-strings', () => {
        const escape = polyfilled()
        for (const value of [undefined, null, 0, {}, new String('a'), Symbol('s')]) {
          let expected
          try {
            nativeEscape(value)
          } catch (e) {
            expected = e.constructor
          }
          expect(() => escape(value)).to.throw(expected)
        }
      })

      it('has the same name and length', () => {
        const escape = polyfilled()
        expect(escape.name).to.equal(nativeEscape.name)
        expect(escape.length).to.equal(nativeEscape.length)
      })
    })
  })
})
