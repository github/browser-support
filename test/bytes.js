import {expect} from 'chai'
import {apply, isPolyfilled, isSupported} from '../src/bytes.ts'

const hosts = {
  Blob: {proto: Blob.prototype, create: body => new Blob([body])},
  Request: {
    proto: Request.prototype,
    create: body => new Request('https://example.com/', {method: 'POST', body}),
  },
  Response: {proto: Response.prototype, create: body => new Response(body)},
}

const originals = Object.values(hosts).map(({proto}) => [proto, Object.getOwnPropertyDescriptor(proto, 'bytes')])
const restore = () => {
  for (const [proto, descriptor] of originals) {
    if (descriptor) Object.defineProperty(proto, 'bytes', descriptor)
    else delete proto.bytes
  }
}

// The polyfilled method of a host, installed over whatever the browser ships.
const polyfilled = name => {
  for (const {proto} of Object.values(hosts)) delete proto.bytes
  apply()
  return hosts[name].proto.bytes
}

describe('bytes', () => {
  afterEach(restore)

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
        const result = await polyfilled(name).call(create('héllo'))
        expect(result).to.be.instanceof(Uint8Array)
        expect(result).to.eql(new TextEncoder().encode('héllo'))
      })

      it('resolves with an empty Uint8Array for an empty body', async () => {
        const result = await polyfilled(name).call(create(''))
        expect(result).to.be.instanceof(Uint8Array)
        expect(result.length).to.equal(0)
      })

      it('returns a Promise', () => {
        expect(polyfilled(name).call(create('x'))).to.be.instanceof(Promise)
      })
    })
  }

  for (const name of ['Request', 'Response']) {
    it(`rejects when the ${name} body was already used`, async () => {
      const host = hosts[name].create('used')
      await host.arrayBuffer()
      let error
      try {
        await polyfilled(name).call(host)
      } catch (e) {
        error = e
      }
      expect(error).to.be.instanceof(TypeError)
    })
  }

  describe('apply', () => {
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

    it('installs an enumerable, writable, configurable method', () => {
      for (const {proto} of Object.values(hosts)) delete proto.bytes
      apply()
      for (const {proto} of Object.values(hosts)) {
        expect(Object.getOwnPropertyDescriptor(proto, 'bytes')).to.eql({
          value: proto.bytes,
          writable: true,
          enumerable: true,
          configurable: true,
        })
        expect(proto.bytes).to.be.a('function')
      }
    })

    it('only patches the prototypes that lack bytes', () => {
      const native = hosts.Response.proto.bytes
      delete hosts.Blob.proto.bytes
      apply()
      expect(hosts.Blob.proto.bytes).to.be.a('function')
      expect(hosts.Response.proto.bytes).to.equal(native)
      expect(isSupported()).to.equal(true)
      if (typeof native === 'function') expect(isPolyfilled()).to.equal(false)
    })

    for (const [name, {proto, create}] of Object.entries(hosts)) {
      it(`rejects a ${name}.prototype.bytes call on a receiver that only fakes arrayBuffer`, async () => {
        delete proto.bytes
        apply()
        let error
        try {
          await proto.bytes.call({arrayBuffer: async () => new ArrayBuffer(1)})
        } catch (e) {
          error = e
        }
        expect(error).to.be.instanceof(TypeError)
      })

      it(`ignores an overridden arrayBuffer on a ${name}`, async () => {
        delete proto.bytes
        apply()
        const host = create('real')
        Object.defineProperty(host, 'arrayBuffer', {value: async () => new ArrayBuffer(1)})
        expect(await host.bytes()).to.eql(new TextEncoder().encode('real'))
      })
    }

    it('leaves native methods alone', () => {
      const before = Object.values(hosts).map(({proto}) => proto.bytes)
      apply()
      expect(Object.values(hosts).map(({proto}) => proto.bytes)).to.eql(before)
    })
  })
})
