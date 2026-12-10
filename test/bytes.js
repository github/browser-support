import {expect} from 'chai'
import {apply, bytes, isPolyfilled, isSupported} from '../src/bytes.ts'

const hosts = {
  Blob: {proto: Blob.prototype, create: body => new Blob([body])},
  Request: {
    proto: Request.prototype,
    create: body => new Request('https://example.com/', {method: 'POST', body}),
  },
  Response: {proto: Response.prototype, create: body => new Response(body)},
}

describe('bytes', () => {
  it('has standard isSupported, isPolyfilled, apply API', () => {
    expect(isSupported).to.be.a('function')
    expect(isPolyfilled).to.be.a('function')
    expect(apply).to.be.a('function')
    expect(isSupported()).to.be.a('boolean')
    expect(isPolyfilled()).to.equal(false)
  })

  for (const [name, {create}] of Object.entries(hosts)) {
    describe(name, () => {
      it('resolves with a Uint8Array of the body', async () => {
        const result = await bytes.call(create('héllo'))
        expect(result).to.be.instanceof(Uint8Array)
        expect(result).to.eql(new TextEncoder().encode('héllo'))
      })

      it('resolves with an empty Uint8Array for an empty body', async () => {
        const result = await bytes.call(create(''))
        expect(result).to.be.instanceof(Uint8Array)
        expect(result.length).to.equal(0)
      })

      it('returns a Promise', () => {
        expect(bytes.call(create('x'))).to.be.instanceof(Promise)
      })
    })
  }

  for (const name of ['Request', 'Response']) {
    it(`rejects when the ${name} body was already used`, async () => {
      const host = hosts[name].create('used')
      await host.arrayBuffer()
      let error
      try {
        await bytes.call(host)
      } catch (e) {
        error = e
      }
      expect(error).to.be.instanceof(TypeError)
    })
  }

  describe('apply', () => {
    const originals = Object.entries(hosts).map(([name, {proto}]) => [
      name,
      proto,
      Object.getOwnPropertyDescriptor(proto, 'bytes'),
    ])
    const restore = () => {
      for (const [, proto, descriptor] of originals) {
        if (descriptor) Object.defineProperty(proto, 'bytes', descriptor)
        else delete proto.bytes
      }
    }
    afterEach(restore)

    it('installs bytes on every prototype when all are missing', async () => {
      for (const {proto} of Object.values(hosts)) delete proto.bytes
      expect(isSupported()).to.equal(false)
      expect(isPolyfilled()).to.equal(false)
      apply()
      expect(isSupported()).to.equal(true)
      expect(isPolyfilled()).to.equal(true)
      for (const {create} of Object.values(hosts)) {
        expect(await create('abc').bytes()).to.eql(new Uint8Array([97, 98, 99]))
      }
    })

    it('installs a non-enumerable, writable, configurable method', () => {
      for (const {proto} of Object.values(hosts)) delete proto.bytes
      apply()
      for (const {proto} of Object.values(hosts)) {
        expect(Object.getOwnPropertyDescriptor(proto, 'bytes')).to.eql({
          value: bytes,
          writable: true,
          enumerable: false,
          configurable: true,
        })
      }
    })

    it('only patches the prototypes that lack bytes', () => {
      const native = hosts.Response.proto.bytes
      delete hosts.Blob.proto.bytes
      apply()
      expect(hosts.Blob.proto.bytes).to.equal(bytes)
      expect(hosts.Response.proto.bytes).to.equal(native)
      expect(isSupported()).to.equal(true)
      if (typeof native === 'function' && native !== bytes) expect(isPolyfilled()).to.equal(false)
    })

    it('leaves native methods alone', () => {
      const before = Object.values(hosts).map(({proto}) => proto.bytes)
      apply()
      expect(Object.values(hosts).map(({proto}) => proto.bytes)).to.eql(before)
    })
  })
})
