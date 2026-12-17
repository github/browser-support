import {expect} from 'chai'
import {apply, isPolyfilled, isSupported} from '../src/readable-stream-iteration.ts'

const proto = ReadableStream.prototype
const nativeValues = Object.getOwnPropertyDescriptor(proto, 'values')
const nativeAsyncIterator = Object.getOwnPropertyDescriptor(proto, Symbol.asyncIterator)
const nativeStream = globalThis.ReadableStream

function restore() {
  globalThis.ReadableStream = nativeStream
  for (const [key, descriptor] of [
    ['values', nativeValues],
    [Symbol.asyncIterator, nativeAsyncIterator],
  ]) {
    if (descriptor) {
      Object.defineProperty(proto, key, descriptor)
    } else {
      delete proto[key]
    }
  }
}

function uninstall() {
  delete proto.values
  delete proto[Symbol.asyncIterator]
}

function install() {
  uninstall()
  apply()
}

function makeStream(chunks, log, {error} = {}) {
  let i = 0
  return new ReadableStream(
    {
      pull(controller) {
        if (i < chunks.length) {
          controller.enqueue(chunks[i++])
        } else if (error) {
          controller.error(error)
        } else {
          controller.close()
        }
      },
      cancel(reason) {
        log.push(`cancel ${String(reason)}`)
      },
    },
    {highWaterMark: 0},
  )
}

async function settle(promise) {
  try {
    return await promise
  } catch (error) {
    return `rejected ${error instanceof Error ? error.message : String(error)}`
  }
}

async function rejectionName(promise) {
  try {
    await promise
  } catch (error) {
    return error.constructor.name
  }
  return 'fulfilled'
}

const scenarios = {
  'drains a stream and unlocks it': async () => {
    const log = []
    const stream = makeStream([1, 2, 3], log)
    const seen = []
    for await (const chunk of stream) seen.push(chunk)
    return [seen, stream.locked, log]
  },
  'cancels and unlocks the stream on break': async () => {
    const log = []
    const stream = makeStream([1, 2, 3], log)
    const seen = []
    for await (const chunk of stream) {
      seen.push(chunk)
      break
    }
    return [seen, stream.locked, log]
  },
  'cancels and unlocks the stream when the loop body throws': async () => {
    const log = []
    const stream = makeStream([1, 2, 3], log)
    const outcome = await settle(
      (async () => {
        for await (const chunk of stream) throw new Error(`body ${chunk}`)
      })(),
    )
    return [outcome, stream.locked, log]
  },
  'does not cancel with preventCancel': async () => {
    const log = []
    const stream = makeStream([1, 2, 3], log)
    for await (const chunk of stream.values({preventCancel: true})) {
      if (chunk === 1) break
    }
    const reader = stream.getReader()
    const next = await reader.read()
    reader.releaseLock()
    return [stream.locked, log, next]
  },
  'rejects and unlocks when the stream errors': async () => {
    const log = []
    const stream = makeStream([1], log, {error: new Error('boom')})
    const seen = []
    const outcome = await settle(
      (async () => {
        for await (const chunk of stream) seen.push(chunk)
      })(),
    )
    return [outcome, seen, stream.locked, log]
  },
  'handles an already errored stream': async () => {
    const stream = new ReadableStream({start: controller => controller.error(new Error('early'))})
    const it = stream.values()
    return [await settle(it.next()), stream.locked, await it.next()]
  },
  'return(value) cancels with the value': async () => {
    const log = []
    const stream = makeStream([1], log)
    const it = stream.values()
    const results = [await it.return('why'), await it.next(), await it.return('again')]
    return [results, stream.locked, log]
  },
  'return() resolves done with an undefined value': async () => {
    const stream = makeStream([1], [])
    const it = stream.values()
    return [await it.return(), await it.return()]
  },
  'return() on a finished iterator does not cancel': async () => {
    const log = []
    const stream = makeStream([1], log)
    const it = stream.values()
    const results = [await it.next(), await it.next(), await it.next(), await it.return('x')]
    return [results, stream.locked, log]
  },
  'rejects return() when cancel rejects': async () => {
    const stream = new ReadableStream({
      cancel() {
        throw new Error('cancel failed')
      },
    })
    const it = stream.values()
    return [await settle(it.return('x')), stream.locked, await it.next()]
  },
  'serializes concurrent next() calls': async () => {
    const stream = makeStream(['a', 'b'], [])
    const it = stream.values()
    const results = await Promise.all([it.next(), it.next(), it.next(), it.next()])
    return [results, stream.locked]
  },
  'waits for a pending next() before return()': async () => {
    const log = []
    let controller
    const stream = new ReadableStream(
      {
        start(c) {
          controller = c
        },
        cancel(reason) {
          log.push(`cancel ${reason}`)
        },
      },
      {highWaterMark: 0},
    )
    const it = stream.values()
    const next = (async () => {
      const result = await it.next()
      log.push('next settled')
      return result
    })()
    const ret = (async () => {
      const result = await it.return('R')
      log.push('return settled')
      return result
    })()
    await new Promise(resolve => setTimeout(resolve, 10))
    log.push(`pending locked=${stream.locked}`)
    controller.enqueue('chunk')
    return [await next, await ret, stream.locked, log]
  },
  'throws a TypeError for a locked stream': async () => {
    const stream = new ReadableStream()
    const reader = stream.getReader()
    let name
    try {
      stream.values()
    } catch (error) {
      name = error.constructor.name
    }
    reader.releaseLock()
    return name
  },
  'releases the lock synchronously when return() follows a settled next()': async () => {
    const results = []
    for (const preventCancel of [true, false]) {
      const log = []
      const stream = makeStream([1, 2, 3], log)
      const it = stream.values({preventCancel})
      await it.next()
      const returned = it.return('r')
      results.push(stream.locked)
      try {
        stream.getReader().releaseLock()
        results.push('getReader ok')
      } catch (error) {
        results.push(error.constructor.name)
      }
      results.push(await returned, stream.locked, log)
    }
    return results
  },
  'releases the lock synchronously when return() is the first call': async () => {
    const results = []
    for (const preventCancel of [true, false]) {
      const stream = makeStream([1], [])
      const returned = stream.values({preventCancel}).return()
      results.push(stream.locked, await returned, stream.locked)
    }
    return results
  },
  'keeps the lock while next() is pending and return() is queued': async () => {
    const results = []
    for (const preventCancel of [true, false]) {
      const stream = makeStream([1, 2], [])
      const it = stream.values({preventCancel})
      const next = it.next()
      const returned = it.return()
      results.push(stream.locked, await next, await returned, stream.locked)
    }
    return results
  },
  'acquires the reader eagerly': async () => {
    const stream = new ReadableStream()
    const it = stream.values()
    const locked = stream.locked
    await it.return()
    return [locked, stream.locked]
  },
  'rejects invalid options': async () => {
    const stream = new ReadableStream()
    let name
    try {
      stream.values(1)
    } catch (error) {
      name = error.constructor.name
    }
    return [name, stream.locked, stream.values(null) !== undefined, stream.locked]
  },
  'rejects when next() is called on another receiver': async () => {
    const it = new ReadableStream().values()
    const itProto = Object.getPrototypeOf(it)
    const outcomes = []
    for (const receiver of [{}, undefined, 1]) {
      outcomes.push(await rejectionName(itProto.next.call(receiver)))
      outcomes.push(await rejectionName(itProto.return.call(receiver)))
    }
    return outcomes
  },
  'throws a TypeError for a non-stream receiver': async () => {
    try {
      proto.values.call({})
    } catch (error) {
      return error.constructor.name
    }
  },
}

describe('ReadableStream async iteration', () => {
  afterEach(restore)

  it('has standard isSupported, isPolyfilled, apply API', () => {
    expect(isSupported).to.be.a('function')
    expect(isPolyfilled).to.be.a('function')
    expect(apply).to.be.a('function')
    expect(isSupported()).to.be.a('boolean')
    expect(isPolyfilled()).to.equal(false)
  })

  it('leaves a native implementation alone', () => {
    expect(isSupported()).to.equal(true)
    expect(isPolyfilled()).to.equal(false)
    apply()
    expect(proto.values === nativeValues.value).to.equal(true)
    expect(proto[Symbol.asyncIterator] === nativeAsyncIterator.value).to.equal(true)
  })

  it('installs when missing', () => {
    uninstall()
    expect(isSupported()).to.equal(false)
    expect(isPolyfilled()).to.equal(false)
    apply()
    expect(isSupported()).to.equal(true)
    expect(isPolyfilled()).to.equal(true)
    expect(proto.values === nativeValues.value).to.equal(false)
  })

  it('installs only what is missing', () => {
    delete proto[Symbol.asyncIterator]
    apply()
    expect(proto.values === nativeValues.value).to.equal(true)
    expect(proto[Symbol.asyncIterator] === nativeValues.value).to.equal(true)
  })

  it('does nothing when ReadableStream is absent', () => {
    delete globalThis.ReadableStream
    expect(isSupported()).to.equal(false)
    expect(isPolyfilled()).to.equal(false)
    expect(() => apply()).to.not.throw()
    expect('ReadableStream' in globalThis).to.equal(false)
  })

  it('installs with the same descriptors, names and lengths as native', () => {
    install()
    const values = proto.values
    expect(proto[Symbol.asyncIterator] === values).to.equal(true)
    for (const [key, native] of [
      ['values', nativeValues],
      [Symbol.asyncIterator, nativeAsyncIterator],
    ]) {
      const {value, ...flags} = Object.getOwnPropertyDescriptor(proto, key)
      const {value: nativeValue, ...nativeFlags} = native
      expect(flags, String(key)).to.eql(nativeFlags)
      expect(value.name).to.equal(nativeValue.name)
      expect(value.length).to.equal(nativeValue.length)
    }
    expect(() => new values()).to.throw(TypeError)
  })

  it('returns async iterators shaped like native ones', () => {
    install()
    const it = new ReadableStream().values()
    const itProto = Object.getPrototypeOf(it)
    const nativeProto = Object.getPrototypeOf(nativeValues.value.call(new ReadableStream()))
    const asyncIteratorPrototype = Object.getPrototypeOf(Object.getPrototypeOf(async function* () {}).prototype)
    expect(Object.getPrototypeOf(itProto) === asyncIteratorPrototype).to.equal(true)
    expect(Reflect.ownKeys(itProto).map(String)).to.eql(Reflect.ownKeys(nativeProto).map(String))
    for (const key of Reflect.ownKeys(nativeProto)) {
      const {value, ...flags} = Object.getOwnPropertyDescriptor(itProto, key)
      const {value: nativeValue, ...nativeFlags} = Object.getOwnPropertyDescriptor(nativeProto, key)
      expect(flags, String(key)).to.eql(nativeFlags)
      if (typeof nativeValue === 'function') {
        expect(value.name).to.equal(nativeValue.name)
        expect(value.length).to.equal(nativeValue.length)
      } else {
        expect(value).to.equal(nativeValue)
      }
    }
    expect(Object.prototype.toString.call(it)).to.equal('[object ReadableStream AsyncIterator]')
    expect(it[Symbol.asyncIterator]() === it).to.equal(true)
  })

  it('supports for await over response.body', async () => {
    install()
    const decoder = new TextDecoder()
    let text = ''
    for await (const chunk of new Response('abc').body) text += decoder.decode(chunk, {stream: true})
    expect(text).to.equal('abc')
  })

  it('supports for await over a stream via [Symbol.asyncIterator]', async () => {
    install()
    const seen = []
    for await (const chunk of makeStream([1, 2], [])) seen.push(chunk)
    expect(seen).to.eql([1, 2])
  })

  for (const [name, scenario] of Object.entries(scenarios)) {
    it(`matches native: ${name}`, async () => {
      const expected = await scenario()
      install()
      const actual = await scenario()
      expect(actual).to.eql(expected)
    })
  }

  // Tested against the polyfill only: native Chrome 159 deadlocks on this call, while Node 26 and the
  // WHATWG Streams spec settle cleanly.
  it('queues a return() made synchronously inside pull() behind the pending next()', async () => {
    install()
    const log = []
    let returned
    const stream = new ReadableStream(
      {
        pull(controller) {
          returned = it.return('early')
          controller.enqueue('chunk1')
        },
        cancel(reason) {
          log.push(`cancel ${String(reason)}`)
        },
      },
      {highWaterMark: 0},
    )
    const it = stream.values()
    // Lets the stream finish starting, so that pull() runs synchronously inside next().
    await new Promise(resolve => setTimeout(resolve, 0))
    const next = await settle(it.next())
    expect([next, await settle(returned), stream.locked, log]).to.eql([
      {value: 'chunk1', done: false},
      {value: 'early', done: true},
      false,
      ['cancel early'],
    ])
  })

  it('cancels and unlocks on break', async () => {
    install()
    const log = []
    const stream = makeStream([1, 2, 3], log)
    for await (const chunk of stream) {
      expect(chunk).to.equal(1)
      break
    }
    expect(log).to.eql(['cancel undefined'])
    expect(stream.locked).to.equal(false)
  })

  it('leaves the stream uncancelled and unlocked with preventCancel', async () => {
    install()
    const log = []
    const stream = makeStream([1, 2, 3], log)
    for await (const chunk of stream.values({preventCancel: true})) {
      expect(chunk).to.equal(1)
      break
    }
    expect(log).to.eql([])
    expect(stream.locked).to.equal(false)
  })

  it('throws a TypeError for a locked stream', () => {
    install()
    const stream = new ReadableStream()
    stream.getReader()
    expect(() => stream.values()).to.throw(TypeError)
  })
})
