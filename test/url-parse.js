import {expect} from 'chai'
import {apply, isPolyfilled, isSupported, urlParse} from '../src/url-parse.ts'

describe('URL.parse', () => {
  it('has standard isSupported, isPolyfilled, apply API', () => {
    expect(isSupported).to.be.a('function')
    expect(isPolyfilled).to.be.a('function')
    expect(apply).to.be.a('function')
    expect(isSupported()).to.be.a('boolean')
    expect(isPolyfilled()).to.equal(false)
  })

  it('parses an absolute URL', () => {
    const url = urlParse('https://example.com/a?b=1#c')
    expect(url).to.be.instanceof(URL)
    expect(url.href).to.equal('https://example.com/a?b=1#c')
  })

  it('parses a relative URL against a base', () => {
    expect(urlParse('/path', 'https://example.com/other').href).to.equal('https://example.com/path')
  })

  it('returns null for an invalid URL', () => {
    expect(urlParse('not a url')).to.equal(null)
    expect(urlParse('/path')).to.equal(null)
    expect(urlParse('/path', 'not a base')).to.equal(null)
  })

  it('treats an undefined base as no base', () => {
    expect(urlParse('https://example.com/', undefined).href).to.equal('https://example.com/')
    expect(urlParse('/path', undefined)).to.equal(null)
  })

  it('accepts URL objects as url and base', () => {
    const base = new URL('https://example.com/dir/', window.location.origin)
    expect(urlParse(new URL('https://example.org/x', window.location.origin)).href).to.equal('https://example.org/x')
    expect(urlParse('file.txt', base).href).to.equal('https://example.com/dir/file.txt')
    expect(urlParse(new URL('../up', base), base).href).to.equal('https://example.com/up')
  })

  describe('apply', () => {
    let descriptor
    beforeEach(() => {
      descriptor = Object.getOwnPropertyDescriptor(URL, 'parse')
    })
    afterEach(() => {
      if (descriptor) Object.defineProperty(URL, 'parse', descriptor)
      else delete URL.parse
    })

    it('installs URL.parse when it is missing', () => {
      delete URL.parse
      expect(isSupported()).to.equal(false)
      expect(isPolyfilled()).to.equal(false)
      apply()
      expect(isSupported()).to.equal(true)
      expect(isPolyfilled()).to.equal(true)
      expect(URL.parse('https://example.com/').href).to.equal('https://example.com/')
      expect(URL.parse('nope')).to.equal(null)
    })

    it('leaves a native URL.parse alone', () => {
      if (!descriptor) return
      apply()
      expect(isPolyfilled()).to.equal(false)
      expect(URL.parse).to.equal(descriptor.value)
    })
  })
})
