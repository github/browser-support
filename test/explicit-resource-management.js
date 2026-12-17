import {expect} from 'chai'
import {apply, isPolyfilled, isSupported} from '../src/explicit-resource-management.ts'

const iteratorPrototype = Object.getPrototypeOf(Object.getPrototypeOf([][Symbol.iterator]()))
const asyncIteratorPrototype = Object.getPrototypeOf(Object.getPrototypeOf(async function* () {}).prototype)

const globalNames = ['SuppressedError', 'DisposableStack', 'AsyncDisposableStack']
// Symbol.dispose and Symbol.asyncDispose are not configurable, so they always stay as the browser has them.
const pieces = [
  ...globalNames.map(name => [globalThis, name]),
  [iteratorPrototype, Symbol.dispose],
  [asyncIteratorPrototype, Symbol.asyncDispose],
]

const originals = pieces.map(([host, key]) => [host, key, Object.getOwnPropertyDescriptor(host, key)])
const restore = () => {
  for (const [host, key, descriptor] of originals) {
    if (descriptor) Object.defineProperty(host, key, descriptor)
    else delete host[key]
  }
}
const removeAll = () => {
  for (const [host, key] of pieces) delete host[key]
}
const polyfilled = () => {
  removeAll()
  apply()
}

// Stands in for a browser's native pieces, so tests don't depend on which browser runs them.
const defineNative = (host, key) => {
  const native = {[String(key)]() {}}[String(key)]
  Object.defineProperty(host, key, {value: native, writable: true, enumerable: false, configurable: true})
  return native
}

const native = {
  SuppressedError: originals[0][2]?.value,
  DisposableStack: originals[1][2]?.value,
  AsyncDisposableStack: originals[2][2]?.value,
  dispose: originals[3][2]?.value,
  asyncDispose: originals[4][2]?.value,
}
const hasNative = Object.values(native).every(value => typeof value === 'function')
const itWithNative = hasNative ? it : it.skip

const implementations = () => ({
  native: {...native, name: 'native'},
  polyfill: {
    SuppressedError: globalThis.SuppressedError,
    DisposableStack: globalThis.DisposableStack,
    AsyncDisposableStack: globalThis.AsyncDisposableStack,
    dispose: iteratorPrototype[Symbol.dispose],
    asyncDispose: asyncIteratorPrototype[Symbol.asyncDispose],
    name: 'polyfill',
  },
})

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
const after = async (ms, fn) => {
  await sleep(ms)
  return fn()
}

// Marks a rejection as handled, for checks that only look at the returned promise.
const isPromise = value => {
  void Promise.allSettled([value])
  return value instanceof Promise
}

// Reduces values (errors in particular) to plain data so two implementations can be compared with `eql`.
const show = (value, impl, depth = 0) => {
  if (value instanceof Error) {
    // Messages of engine-generated errors differ between engines and implementations
    const engineMessage = value instanceof TypeError || value instanceof ReferenceError
    const shown = {type: value.constructor.name, name: value.name, ...(engineMessage ? {} : {message: value.message})}
    if (depth < 5 && Object.hasOwn(value, 'error')) {
      shown.isSuppressedError = value instanceof impl.SuppressedError
      shown.error = show(value.error, impl, depth + 1)
      shown.suppressed = show(value.suppressed, impl, depth + 1)
      shown.keys = Reflect.ownKeys(value).filter(key => key !== 'stack')
    }
    return shown
  }
  if (typeof value === 'symbol') return String(value)
  if (typeof value === 'function') return 'function'
  if (typeof value === 'object' && value !== null)
    return Array.isArray(value) ? value.map(v => show(v, impl, depth)) : 'object'
  return value
}
const outcome = (fn, impl) => {
  try {
    return {value: show(fn(), impl)}
  } catch (error) {
    return {threw: show(error, impl)}
  }
}
const outcomeAsync = async (fn, impl) => {
  try {
    return {value: show(await fn(), impl)}
  } catch (error) {
    return {threw: show(error, impl)}
  }
}

const shape = target =>
  Reflect.ownKeys(target).map(key => {
    const descriptor = Object.getOwnPropertyDescriptor(target, key)
    const method = descriptor.value ?? descriptor.get
    return {
      key: String(key),
      enumerable: descriptor.enumerable,
      configurable: descriptor.configurable,
      writable: descriptor.writable,
      accessor: 'get' in descriptor,
      ...(typeof method === 'function' ? {name: method.name, length: method.length} : {}),
      ...(typeof descriptor.value === 'string' ? {value: descriptor.value} : {}),
    }
  })

// Counts how many microtask turns a promise takes to settle, so ordering relative to other promises matches.
const turns = promise => {
  let count = 0
  // The reaction is registered before the counter starts, so it runs on the turn the promise settles
  const settled = (async () => {
    try {
      await promise
    } catch {
      // Only the timing matters
    }
    return count
  })()
  const loop = () => {
    if (++count < 30) queueMicrotask(loop)
  }
  queueMicrotask(loop)
  return settled
}

describe('explicit-resource-management', () => {
  afterEach(restore)

  it('has standard isSupported, isPolyfilled, apply API', () => {
    expect(isSupported).to.be.a('function')
    expect(isPolyfilled).to.be.a('function')
    expect(apply).to.be.a('function')
    expect(isSupported()).to.be.a('boolean')
    expect(isPolyfilled()).to.equal(false)
  })

  describe('apply', () => {
    it('installs every missing piece', () => {
      removeAll()
      expect(isSupported()).to.equal(false)
      expect(isPolyfilled()).to.equal(false)
      apply()
      expect(isSupported()).to.equal(true)
      expect(isPolyfilled()).to.equal(true)
      expect(Symbol.dispose).to.be.a('symbol')
      expect(Symbol.asyncDispose).to.be.a('symbol')
      expect(typeof new DisposableStack()[Symbol.dispose]).to.equal('function')
    })

    it('installs writable, configurable, non-enumerable globals and methods', () => {
      polyfilled()
      for (const name of globalNames) {
        expect(Object.getOwnPropertyDescriptor(globalThis, name)).to.eql({
          value: globalThis[name],
          writable: true,
          enumerable: false,
          configurable: true,
        })
      }
      expect(Object.getOwnPropertyDescriptor(iteratorPrototype, Symbol.dispose)).to.include({
        writable: true,
        enumerable: false,
        configurable: true,
      })
      expect(Object.getOwnPropertyDescriptor(asyncIteratorPrototype, Symbol.asyncDispose)).to.include({
        writable: true,
        enumerable: false,
        configurable: true,
      })
    })

    it('is not supported when any one piece is missing', () => {
      polyfilled()
      for (const [host, key] of pieces) {
        const descriptor = Object.getOwnPropertyDescriptor(host, key)
        delete host[key]
        expect(isSupported(), String(key)).to.equal(false)
        expect(isPolyfilled(), String(key)).to.equal(false)
        Object.defineProperty(host, key, descriptor)
        expect(isSupported(), String(key)).to.equal(true)
        expect(isPolyfilled(), String(key)).to.equal(true)
      }
    })

    it('only installs the pieces that are missing', () => {
      removeAll()
      const nativeStack = defineNative(globalThis, 'DisposableStack')
      const nativeDispose = defineNative(iteratorPrototype, Symbol.dispose)
      expect(isSupported()).to.equal(false)
      apply()
      expect(globalThis.DisposableStack).to.equal(nativeStack)
      expect(iteratorPrototype[Symbol.dispose]).to.equal(nativeDispose)
      expect(globalThis.AsyncDisposableStack).to.be.a('function').and.not.equal(nativeStack)
      expect(globalThis.SuppressedError).to.be.a('function')
      expect(asyncIteratorPrototype[Symbol.asyncDispose]).to.be.a('function')
      expect(isSupported()).to.equal(true)
      expect(isPolyfilled()).to.equal(false)
    })

    it('leaves native pieces alone', () => {
      removeAll()
      const natives = pieces.map(([host, key]) => [host, key, defineNative(host, key)])
      apply()
      for (const [host, key, value] of natives) expect(host[key]).to.equal(value)
      expect(isSupported()).to.equal(true)
      expect(isPolyfilled()).to.equal(false)
    })

    it('keeps the same implementation when applied again', () => {
      polyfilled()
      const {SuppressedError, DisposableStack, AsyncDisposableStack} = globalThis
      polyfilled()
      expect(globalThis.SuppressedError).to.equal(SuppressedError)
      expect(globalThis.DisposableStack).to.equal(DisposableStack)
      expect(globalThis.AsyncDisposableStack).to.equal(AsyncDisposableStack)
    })
  })

  describe('SuppressedError', () => {
    beforeEach(polyfilled)

    it('is an Error subclass that can be called with or without new', () => {
      expect(Object.getPrototypeOf(SuppressedError)).to.equal(Error)
      expect(SuppressedError.prototype).to.be.instanceOf(Error)
      for (const error of [new SuppressedError(1, 2, 'm'), SuppressedError(1, 2, 'm')]) {
        expect(error).to.be.instanceOf(SuppressedError)
        expect(error).to.be.instanceOf(Error)
        expect(error.error).to.equal(1)
        expect(error.suppressed).to.equal(2)
        expect(error.message).to.equal('m')
        expect(error.name).to.equal('SuppressedError')
        expect(String(error)).to.equal('SuppressedError: m')
        expect(error.stack).to.be.a('string')
      }
    })

    it('has the specified length, name and prototype defaults', () => {
      expect(SuppressedError.length).to.equal(3)
      expect(SuppressedError.name).to.equal('SuppressedError')
      expect(SuppressedError.prototype.name).to.equal('SuppressedError')
      expect(SuppressedError.prototype.message).to.equal('')
      expect(SuppressedError.prototype.constructor).to.equal(SuppressedError)
    })

    it('only has an own message when one is given', () => {
      expect(Object.hasOwn(new SuppressedError(1, 2), 'message')).to.equal(false)
      expect(Object.hasOwn(new SuppressedError(1, 2, undefined), 'message')).to.equal(false)
      expect(Object.hasOwn(new SuppressedError(1, 2, null), 'message')).to.equal(true)
      expect(new SuppressedError(1, 2, 5).message).to.equal('5')
      expect(() => new SuppressedError(1, 2, Symbol('s'))).to.throw(TypeError)
    })

    it('supports subclassing and Reflect.construct', () => {
      class Sub extends SuppressedError {}
      expect(new Sub(1, 2)).to.be.instanceOf(Sub)
      class Other {}
      expect(Object.getPrototypeOf(Reflect.construct(SuppressedError, [1, 2], Other))).to.equal(Other.prototype)
    })
  })

  describe('DisposableStack', () => {
    beforeEach(polyfilled)

    it('disposes resources in reverse order and passes the right arguments', () => {
      const calls = []
      const stack = new DisposableStack()
      const resource = {
        [Symbol.dispose](...args) {
          calls.push(['use', this === resource, args.length])
        },
      }
      expect(stack.use(resource)).to.equal(resource)
      expect(stack.adopt('v', (...args) => calls.push(['adopt', ...args]))).to.equal('v')
      expect(stack.defer((...args) => calls.push(['defer', args.length]))).to.equal(undefined)
      expect(stack.disposed).to.equal(false)
      expect(stack.dispose()).to.equal(undefined)
      expect(stack.disposed).to.equal(true)
      expect(calls).to.eql([['defer', 0], ['adopt', 'v'], ['use', true, 0]]) // prettier-ignore
      expect(stack.dispose()).to.equal(undefined)
      expect(calls).to.have.lengthOf(3)
    })

    it('ignores null and undefined and rejects other non-objects in use', () => {
      const stack = new DisposableStack()
      expect(stack.use(null)).to.equal(null)
      expect(stack.use(undefined)).to.equal(undefined)
      for (const value of [1, 'str', true, Symbol('s'), 1n, {}, {[Symbol.dispose]: 1}, {[Symbol.asyncDispose]() {}}]) {
        expect(() => stack.use(value), String(typeof value)).to.throw(TypeError)
      }
    })

    it('throws a TypeError for a non-function in adopt and defer', () => {
      const stack = new DisposableStack()
      for (const value of [undefined, null, 1, {}]) {
        expect(() => stack.adopt(1, value)).to.throw(TypeError)
        expect(() => stack.defer(value)).to.throw(TypeError)
      }
    })

    it('does not coerce a non-function to a string in adopt and defer', () => {
      const stack = new DisposableStack()
      const hostile = {
        toString() {
          throw new RangeError('coerced')
        },
      }
      expect(() => stack.adopt(1, hostile)).to.throw(TypeError)
      expect(() => stack.defer(hostile)).to.throw(TypeError)
    })

    it('throws a ReferenceError once disposed or moved', () => {
      for (const consume of [stack => stack.dispose(), stack => stack.move()]) {
        const stack = new DisposableStack()
        consume(stack)
        expect(stack.disposed).to.equal(true)
        expect(() => stack.use(null)).to.throw(ReferenceError)
        expect(() => stack.use(1)).to.throw(ReferenceError)
        expect(() => stack.adopt(1, () => {})).to.throw(ReferenceError)
        expect(() => stack.adopt(1, 2)).to.throw(ReferenceError)
        expect(() => stack.defer(() => {})).to.throw(ReferenceError)
        expect(() => stack.move()).to.throw(ReferenceError)
      }
    })

    it('chains errors with the later error as `error` and the earlier as `suppressed`', () => {
      const stack = new DisposableStack()
      const [a, b, c] = ['a', 'b', 'c'].map(message => new Error(message))
      stack.defer(() => {
        throw a
      })
      stack.defer(() => {
        throw b
      })
      stack.defer(() => {
        throw c
      })
      let thrown
      try {
        stack.dispose()
      } catch (error) {
        thrown = error
      }
      expect(thrown).to.be.instanceOf(SuppressedError)
      expect(thrown.error).to.equal(a)
      expect(thrown.suppressed).to.be.instanceOf(SuppressedError)
      expect(thrown.suppressed.error).to.equal(b)
      expect(thrown.suppressed.suppressed).to.equal(c)
      expect(stack.disposed).to.equal(true)
    })

    it('rethrows a single error unchanged and keeps disposing the remaining resources', () => {
      const stack = new DisposableStack()
      const calls = []
      const only = new Error('only')
      stack.defer(() => calls.push('last'))
      stack.defer(() => {
        throw only
      })
      stack.defer(() => calls.push('first'))
      expect(() => stack.dispose()).to.throw(only)
      expect(calls).to.eql(['first', 'last'])
    })

    it('moves the resources into a new stack', () => {
      const calls = []
      const stack = new DisposableStack()
      stack.defer(() => calls.push(1))
      const moved = stack.move()
      expect(moved).to.be.instanceOf(DisposableStack).and.not.equal(stack)
      expect(stack.disposed).to.equal(true)
      expect(moved.disposed).to.equal(false)
      stack.dispose()
      expect(calls).to.eql([])
      moved.dispose()
      expect(calls).to.eql([1])
      class Sub extends DisposableStack {}
      expect(new Sub().move().constructor).to.equal(DisposableStack)
    })

    it('checks the receiver and requires new', () => {
      expect(() => DisposableStack()).to.throw(TypeError)
      const getter = Object.getOwnPropertyDescriptor(DisposableStack.prototype, 'disposed').get
      for (const receiver of [undefined, null, 1, {}, new AsyncDisposableStack()]) {
        for (const name of ['use', 'adopt', 'defer', 'move', 'dispose']) {
          expect(() => DisposableStack.prototype[name].call(receiver, null, () => {}), name).to.throw(TypeError)
        }
        expect(() => getter.call(receiver)).to.throw(TypeError)
      }
    })

    it('has Symbol.dispose as an alias of dispose and the right toStringTag', () => {
      expect(DisposableStack.prototype[Symbol.dispose]).to.equal(DisposableStack.prototype.dispose)
      expect(DisposableStack.prototype[Symbol.toStringTag]).to.equal('DisposableStack')
      expect(String(new DisposableStack())).to.equal('[object DisposableStack]')
    })
  })

  describe('AsyncDisposableStack', () => {
    beforeEach(polyfilled)

    it('disposes resources in reverse order, awaiting each one', async () => {
      const calls = []
      const stack = new AsyncDisposableStack()
      const resource = {
        async [Symbol.asyncDispose](...args) {
          await sleep(5)
          calls.push(['use', this === resource, args.length])
        },
      }
      expect(stack.use(resource)).to.equal(resource)
      expect(
        stack.adopt('v', async (...args) => {
          await sleep(5)
          calls.push(['adopt', ...args])
        }),
      ).to.equal('v')
      expect(stack.defer(() => calls.push(['defer']))).to.equal(undefined)
      const promise = stack.disposeAsync()
      expect(promise).to.be.instanceOf(Promise)
      expect(stack.disposed).to.equal(true)
      expect(await promise).to.equal(undefined)
      expect(calls).to.eql([['defer'], ['adopt', 'v'], ['use', true, 0]]) // prettier-ignore
      expect(await stack.disposeAsync()).to.equal(undefined)
      expect(calls).to.have.lengthOf(3)
    })

    it('falls back to Symbol.dispose without awaiting its result', async () => {
      const calls = []
      const stack = new AsyncDisposableStack()
      const resource = {
        [Symbol.dispose]() {
          calls.push(this === resource)
          return after(20, () => calls.push('late'))
        },
      }
      stack.use(resource)
      stack.use({[Symbol.asyncDispose]: undefined, [Symbol.dispose]: () => calls.push('undefined'), }) // prettier-ignore
      stack.use({[Symbol.asyncDispose]: null, [Symbol.dispose]: () => calls.push('null')})
      await stack.disposeAsync()
      expect(calls).to.eql(['null', 'undefined', true])
    })

    it('turns a synchronous throw from a disposer into a rejection', async () => {
      const stack = new AsyncDisposableStack()
      stack.use({
        [Symbol.dispose]() {
          throw new RangeError('sync')
        },
      })
      const promise = stack.disposeAsync()
      let thrown
      try {
        await promise
      } catch (error) {
        thrown = error
      }
      expect(thrown).to.be.instanceOf(RangeError)
    })

    it('ignores null and undefined and rejects other non-objects in use', () => {
      const stack = new AsyncDisposableStack()
      expect(stack.use(null)).to.equal(null)
      expect(stack.use(undefined)).to.equal(undefined)
      for (const value of [
        1,
        'str',
        {},
        {[Symbol.asyncDispose]: 1},
        {[Symbol.asyncDispose]: 0, [Symbol.dispose]() {}},
      ]) {
        expect(() => stack.use(value), String(typeof value)).to.throw(TypeError)
      }
    })

    it('does not coerce a non-function to a string in adopt and defer', () => {
      const stack = new AsyncDisposableStack()
      const hostile = {
        toString() {
          throw new RangeError('coerced')
        },
      }
      expect(() => stack.adopt(1, hostile)).to.throw(TypeError)
      expect(() => stack.defer(hostile)).to.throw(TypeError)
    })

    it('chains errors with the later error as `error` and the earlier as `suppressed`', async () => {
      const stack = new AsyncDisposableStack()
      for (const id of ['a', 'b', 'c']) {
        stack.defer(async () => {
          throw id
        })
      }
      let thrown
      try {
        await stack.disposeAsync()
      } catch (error) {
        thrown = error
      }
      expect(thrown).to.be.instanceOf(SuppressedError)
      expect(thrown.error).to.equal('a')
      expect(thrown.suppressed.error).to.equal('b')
      expect(thrown.suppressed.suppressed).to.equal('c')
    })

    it('rejects, rather than throws, for a wrong receiver', async () => {
      for (const receiver of [undefined, null, 1, {}, new DisposableStack()]) {
        const promise = AsyncDisposableStack.prototype.disposeAsync.call(receiver)
        expect(promise).to.be.instanceOf(Promise)
        let thrown
        try {
          await promise
        } catch (error) {
          thrown = error
        }
        expect(thrown).to.be.instanceOf(TypeError)
      }
    })

    it('moves synchronously and has the right aliases', () => {
      const stack = new AsyncDisposableStack()
      const moved = stack.move()
      expect(moved).to.be.instanceOf(AsyncDisposableStack)
      expect(stack.disposed).to.equal(true)
      expect(() => stack.move()).to.throw(ReferenceError)
      expect(() => AsyncDisposableStack()).to.throw(TypeError)
      expect(AsyncDisposableStack.prototype[Symbol.asyncDispose]).to.equal(AsyncDisposableStack.prototype.disposeAsync)
      expect(AsyncDisposableStack.prototype[Symbol.toStringTag]).to.equal('AsyncDisposableStack')
    })
  })

  describe('iterator disposal', () => {
    beforeEach(polyfilled)

    it('calls return on the iterator when present', () => {
      const calls = []
      const iterator = {
        __proto__: iteratorPrototype,
        return(...args) {
          calls.push([this === iterator, args.length])
          return {}
        },
      }
      expect(iterator[Symbol.dispose]()).to.equal(undefined)
      expect(calls).to.eql([[true, 0]])
      expect(iteratorPrototype[Symbol.dispose].call({})).to.equal(undefined)
      expect(iteratorPrototype[Symbol.dispose].call({return: null})).to.equal(undefined)
      expect(() => iteratorPrototype[Symbol.dispose].call({return: 1})).to.throw(TypeError)
      expect(() => iteratorPrototype[Symbol.dispose].call(undefined)).to.throw(TypeError)
    })

    it('runs generator cleanup', () => {
      let cleaned = false
      function* generator() {
        try {
          yield 1
        } finally {
          cleaned = true
        }
      }
      const iterator = generator()
      iterator.next()
      iterator[Symbol.dispose]()
      expect(cleaned).to.equal(true)
    })

    it('awaits return on the async iterator and resolves undefined', async () => {
      const calls = []
      const iterator = {
        async return(...args) {
          await sleep(5)
          calls.push([this === iterator, args.length])
          return {}
        },
      }
      const dispose = asyncIteratorPrototype[Symbol.asyncDispose]
      expect(await dispose.call(iterator)).to.equal(undefined)
      expect(calls).to.eql([[true, 0]])
      expect(await dispose.call({})).to.equal(undefined)
      expect(await dispose.call({return: null})).to.equal(undefined)
    })

    it('rejects instead of throwing', async () => {
      const dispose = asyncIteratorPrototype[Symbol.asyncDispose]
      for (const receiver of [undefined, {return: 1}, {return: () => Promise.reject(new RangeError())}]) {
        const promise = dispose.call(receiver)
        expect(promise).to.be.instanceOf(Promise)
        let thrown
        try {
          await promise
        } catch (error) {
          thrown = error
        }
        expect(thrown).to.be.instanceOf(Error)
      }
    })

    it('runs async generator cleanup', async () => {
      let cleaned = false
      async function* generator() {
        try {
          yield 1
        } finally {
          cleaned = true
        }
      }
      const iterator = generator()
      await iterator.next()
      await iterator[Symbol.asyncDispose]()
      expect(cleaned).to.equal(true)
    })
  })

  describe('compared with the native implementation', () => {
    // Runs `scenario` against both implementations and expects the same observable result.
    const same = (name, scenario) => {
      itWithNative(`matches the native ${name}`, async () => {
        polyfilled()
        const {native: nativeImpl, polyfill} = implementations()
        const expected = await scenario(nativeImpl)
        const actual = await scenario(polyfill)
        expect(actual).to.eql(expected)
      })
    }

    const receivers = impl => [
      undefined,
      null,
      0,
      'str',
      {},
      [],
      new impl.DisposableStack(),
      new impl.AsyncDisposableStack(),
    ]
    const weird = impl => [
      undefined,
      null,
      1,
      'str',
      Symbol('s'),
      1n,
      {},
      () => {},
      {[Symbol.dispose]: 1},
      {[Symbol.dispose]: null},
      {[Symbol.dispose]() {}},
      {[Symbol.asyncDispose]() {}},
      {[Symbol.asyncDispose]: null, [Symbol.dispose]() {}},
      {[Symbol.asyncDispose]: 0, [Symbol.dispose]() {}},
      {[Symbol.asyncDispose]: undefined, [Symbol.dispose]: 5},
      new impl.DisposableStack(),
    ]

    itWithNative('has the same property shapes as the native implementation', () => {
      polyfilled()
      const {native: nativeImpl, polyfill} = implementations()
      for (const name of ['SuppressedError', 'DisposableStack', 'AsyncDisposableStack']) {
        expect(shape(polyfill[name]), name).to.eql(shape(nativeImpl[name]))
        expect(shape(polyfill[name].prototype), `${name}.prototype`).to.eql(shape(nativeImpl[name].prototype))
        expect(Object.getPrototypeOf(polyfill[name])).to.equal(Object.getPrototypeOf(nativeImpl[name]))
      }
      const installed = (host, key) => {
        const {value, writable, enumerable, configurable} = Object.getOwnPropertyDescriptor(host, key)
        return {name: value.name, length: value.length, writable, enumerable, configurable}
      }
      for (const [index, [host, key]] of [
        [3, [iteratorPrototype, Symbol.dispose]],
        [4, [asyncIteratorPrototype, Symbol.asyncDispose]],
      ]) {
        const {value, writable, enumerable, configurable} = originals[index][2]
        expect(installed(host, key), String(key)).to.eql({
          name: value.name,
          length: value.length,
          writable,
          enumerable,
          configurable,
        })
      }
    })

    same('SuppressedError results', impl => {
      const results = []
      const messages = [undefined, null, '', 'm', 5, {toString: () => 'obj'}, Symbol('s')]
      for (const message of messages) {
        for (const construct of [
          () => new impl.SuppressedError(1, 2, message),
          () => impl.SuppressedError(1, 2, message),
          () => Reflect.construct(impl.SuppressedError, [1, 2, message], class Other {}),
        ]) {
          const result = outcome(construct, impl)
          const error = result.value ?? result.threw
          results.push(result)
          if (!result.threw)
            results.push(
              Reflect.ownKeys(construct()).filter(key => key !== 'stack'),
              error,
            )
        }
      }
      results.push(outcome(() => new impl.SuppressedError(), impl))
      results.push(outcome(() => String(new impl.SuppressedError(1, 2, 'x')), impl))
      return results
    })

    same('DisposableStack methods', impl => {
      const results = []
      const stack = new impl.DisposableStack()
      for (const value of weird(impl)) {
        results.push(outcome(() => stack.use(value) === value, impl))
        results.push(outcome(() => stack.adopt(value, value), impl))
        results.push(outcome(() => stack.defer(value), impl))
      }
      results.push(outcome(() => stack.disposed, impl))
      results.push(outcome(() => stack.dispose(), impl))
      results.push(outcome(() => stack.disposed, impl))
      results.push(outcome(() => stack.dispose(), impl))
      for (const value of weird(impl)) {
        results.push(outcome(() => stack.use(value), impl))
        results.push(outcome(() => stack.adopt(value, value), impl))
        results.push(outcome(() => stack.defer(value), impl))
      }
      results.push(outcome(() => stack.move(), impl))
      results.push(outcome(() => impl.DisposableStack(), impl))
      results.push(outcome(() => new impl.DisposableStack(1, 2).disposed, impl))
      results.push(
        outcome(() => impl.DisposableStack.prototype[Symbol.dispose] === impl.DisposableStack.prototype.dispose, impl),
      )
      results.push(outcome(() => String(new impl.DisposableStack()), impl))
      return results
    })

    same('DisposableStack receiver checks', impl => {
      const results = []
      const proto = impl.DisposableStack.prototype
      for (const receiver of receivers(impl)) {
        for (const name of ['use', 'adopt', 'defer', 'move', 'dispose']) {
          results.push(outcome(() => proto[name].call(receiver, null, () => {}), impl))
        }
        results.push(outcome(() => Object.getOwnPropertyDescriptor(proto, 'disposed').get.call(receiver), impl))
      }
      return results
    })

    same('DisposableStack disposal order, arguments and errors', impl => {
      const results = []
      const calls = []
      const stack = new impl.DisposableStack()
      const resource = {
        [Symbol.dispose](...args) {
          calls.push(['use', this === resource, args.length])
        },
      }
      stack.use(resource)
      stack.adopt('v', (...args) => calls.push(['adopt', ...args]))
      stack.defer(function (...args) {
        // eslint-disable-next-line @typescript-eslint/no-invalid-this
        calls.push(['defer', this, args.length])
      })
      results.push(
        outcome(() => stack.dispose(), impl),
        calls,
      )
      for (const count of [1, 2, 3, 4]) {
        const failing = new impl.DisposableStack()
        const order = []
        for (let id = 0; id < count; id++) {
          failing.defer(() => {
            order.push(id)
            throw id
          })
        }
        results.push(
          outcome(() => failing.dispose(), impl),
          order,
          failing.disposed,
        )
      }
      const reentrant = new impl.DisposableStack()
      const seen = []
      reentrant.defer(() => {
        seen.push(
          reentrant.disposed,
          reentrant.dispose(),
          outcome(() => reentrant.defer(() => {}), impl),
        )
      })
      reentrant.dispose()
      results.push(seen)
      let reads = 0
      const getter = {
        get [Symbol.dispose]() {
          reads++
          return () => {}
        },
      }
      const reading = new impl.DisposableStack()
      reading.use(getter)
      reading.dispose()
      results.push(reads)
      const moving = new impl.DisposableStack()
      const moved = []
      moving.defer(() => moved.push('moved'))
      const next = moving.move()
      results.push(moving.disposed, next.disposed, next instanceof impl.DisposableStack, moved)
      next.dispose()
      results.push(moved)
      class Sub extends impl.DisposableStack {}
      results.push(new Sub().move().constructor === impl.DisposableStack)
      return results
    })

    same('AsyncDisposableStack methods', async impl => {
      const results = []
      const stack = new impl.AsyncDisposableStack()
      for (const value of weird(impl)) {
        results.push(outcome(() => stack.use(value) === value, impl))
        results.push(outcome(() => stack.adopt(value, value), impl))
        results.push(outcome(() => stack.defer(value), impl))
      }
      results.push(outcome(() => stack.disposed, impl))
      results.push(await outcomeAsync(() => stack.disposeAsync(), impl))
      results.push(outcome(() => stack.disposed, impl))
      results.push(await outcomeAsync(() => stack.disposeAsync(), impl))
      for (const value of weird(impl)) {
        results.push(outcome(() => stack.use(value), impl))
        results.push(outcome(() => stack.adopt(value, value), impl))
        results.push(outcome(() => stack.defer(value), impl))
      }
      results.push(outcome(() => stack.move(), impl))
      results.push(outcome(() => impl.AsyncDisposableStack(), impl))
      results.push(
        outcome(
          () =>
            impl.AsyncDisposableStack.prototype[Symbol.asyncDispose] ===
            impl.AsyncDisposableStack.prototype.disposeAsync,
          impl,
        ),
      )
      results.push(outcome(() => String(new impl.AsyncDisposableStack()), impl))
      results.push(outcome(() => isPromise(stack.disposeAsync()), impl))
      results.push(outcome(() => stack.disposeAsync() === stack.disposeAsync(), impl))
      return results
    })

    same('AsyncDisposableStack receiver checks', async impl => {
      const results = []
      const proto = impl.AsyncDisposableStack.prototype
      for (const receiver of receivers(impl)) {
        for (const name of ['use', 'adopt', 'defer', 'move']) {
          results.push(outcome(() => proto[name].call(receiver, null, () => {}), impl))
        }
        results.push(await outcomeAsync(() => proto.disposeAsync.call(receiver), impl))
        results.push(outcome(() => isPromise(proto.disposeAsync.call(receiver)), impl))
        results.push(outcome(() => Object.getOwnPropertyDescriptor(proto, 'disposed').get.call(receiver), impl))
      }
      return results
    })

    same('AsyncDisposableStack disposal order, arguments, errors and timing', async impl => {
      const results = []
      const calls = []
      const stack = new impl.AsyncDisposableStack()
      const resource = {
        async [Symbol.asyncDispose](...args) {
          calls.push(['async', this === resource, args.length])
        },
      }
      const syncResource = {
        [Symbol.dispose](...args) {
          calls.push(['sync', this === syncResource, args.length])
          return after(10, () => calls.push('late'))
        },
      }
      stack.use(resource)
      stack.use(syncResource)
      stack.use(null)
      stack.adopt('v', async (...args) => calls.push(['adopt', ...args]))
      stack.defer(function (...args) {
        // eslint-disable-next-line @typescript-eslint/no-invalid-this
        calls.push(['defer', this, args.length])
      })
      const promise = stack.disposeAsync()
      calls.push('after call')
      results.push(await outcomeAsync(() => promise, impl), calls.slice())
      for (const count of [1, 2, 3, 4]) {
        for (const asynchronous of [false, true]) {
          const failing = new impl.AsyncDisposableStack()
          const order = []
          for (let id = 0; id < count; id++) {
            failing.defer(() => {
              order.push(id)
              if (asynchronous) return Promise.reject(id)
              throw id
            })
          }
          results.push(await outcomeAsync(() => failing.disposeAsync(), impl), order, failing.disposed)
        }
      }
      const syncThrowing = new impl.AsyncDisposableStack()
      syncThrowing.use({
        [Symbol.dispose]() {
          throw new RangeError('sync')
        },
      })
      syncThrowing.use({[Symbol.dispose]() {}})
      results.push(outcome(() => isPromise(syncThrowing.disposeAsync()), impl))
      const moving = new impl.AsyncDisposableStack()
      const moved = []
      moving.defer(() => moved.push('moved'))
      const next = moving.move()
      results.push(moving.disposed, next.disposed, next instanceof impl.AsyncDisposableStack)
      await next.disposeAsync()
      results.push(moved)
      return results
    })

    same('AsyncDisposableStack with a throwing Symbol.dispose after an earlier deferred disposer', async impl => {
      const log = []
      const stack = new impl.AsyncDisposableStack()
      stack.defer(() => log.push('earlier'))
      stack.use({
        [Symbol.dispose]() {
          log.push('throwing')
          throw new RangeError('sync')
        },
      })
      const promise = stack.disposeAsync()
      log.push('returned')
      return [await outcomeAsync(() => promise, impl), log]
    })

    same('AsyncDisposableStack microtask timing', async impl => {
      const results = []
      const scenarios = {
        empty: () => {},
        null: stack => stack.use(null),
        sync: stack => stack.use({[Symbol.dispose]() {}}),
        asynchronous: stack => stack.use({async [Symbol.asyncDispose]() {}}),
        defer: stack => stack.defer(() => {}),
        deferTwice: stack => {
          stack.defer(() => {})
          stack.defer(() => {})
        },
        mixed: stack => {
          stack.use({[Symbol.dispose]() {}})
          stack.defer(() => {})
        },
        throwing: stack =>
          stack.defer(() => {
            throw new Error('x')
          }),
        rejecting: stack => stack.defer(() => Promise.reject(new Error('x'))),
      }
      for (const setup of Object.values(scenarios)) {
        const stack = new impl.AsyncDisposableStack()
        setup(stack)
        results.push(await turns(stack.disposeAsync()))
      }
      return results
    })

    same('AsyncDisposableStack nullish resource ordering and timing', async impl => {
      const results = []
      const scenarios = {
        syncThenNullish: (stack, log) => {
          stack.use({[Symbol.dispose]: () => log.push('sync')})
          stack.use(null)
          stack.use(undefined)
        },
        nullishOnly: (stack, log) => {
          stack.use(null)
          stack.use(undefined)
          stack.defer(() => log.push('defer'))
          stack.use(null)
        },
        asyncThenNullish: (stack, log) => {
          stack.use({async [Symbol.asyncDispose]() {log.push('async')}}) // prettier-ignore
          stack.use(null)
        },
        nullishThenAsync: (stack, log) => {
          stack.use(null)
          stack.use({async [Symbol.asyncDispose]() {log.push('async')}}) // prettier-ignore
        },
        nullishBetween: (stack, log) => {
          stack.defer(() => log.push('first'))
          stack.use(null)
          stack.defer(() => log.push('last'))
        },
        throwingThenNullish: (stack, log) => {
          stack.defer(() => {
            log.push('throwing')
            throw new RangeError('x')
          })
          stack.use(null)
        },
        nullishThenThrowing: (stack, log) => {
          stack.use(null)
          stack.defer(() => {
            log.push('throwing')
            throw new RangeError('x')
          })
        },
        rejectingThenNullish: (stack, log) => {
          stack.defer(() => {
            log.push('rejecting')
            return Promise.reject(new RangeError('x'))
          })
          stack.use(null)
        },
      }
      for (const setup of Object.values(scenarios)) {
        const log = []
        const stack = new impl.AsyncDisposableStack()
        setup(stack, log)
        const promise = stack.disposeAsync()
        log.push('returned')
        const settled = []
        const settle = (async () => {
          try {
            await promise
            settled.push('resolved')
          } catch {
            settled.push('rejected')
          }
        })()
        results.push(await turns(promise), log.slice(), settled.slice())
        await settle
      }
      return results
    })

    itWithNative('runs a disposer before a trailing nullish resource without waiting', async () => {
      polyfilled()
      for (const {AsyncDisposableStack} of Object.values(implementations())) {
        const log = []
        const stack = new AsyncDisposableStack()
        stack.use({[Symbol.dispose]: () => log.push('sync')})
        stack.use(null)
        stack.use(undefined)
        const promise = stack.disposeAsync()
        expect(log).to.eql(['sync'])
        await promise
      }
    })

    same('iterator [Symbol.dispose]', impl => {
      const results = []
      for (const ret of [
        undefined,
        null,
        1,
        'x',
        {},
        () => 5,
        () => {
          throw new RangeError('boom')
        },
      ]) {
        const calls = []
        const iterator = {
          __proto__: iteratorPrototype,
          return:
            typeof ret === 'function'
              ? function (...args) {
                  calls.push([this === iterator, args.length])
                  return ret()
                }
              : ret,
        }
        results.push(
          outcome(() => impl.dispose.call(iterator), impl),
          calls,
        )
      }
      for (const receiver of [
        undefined,
        null,
        1,
        'str',
        Symbol('s'),
        {},
        {
          get return() {
            throw new RangeError('getter')
          },
        },
      ]) {
        results.push(outcome(() => impl.dispose.call(receiver), impl))
      }
      let cleaned = false
      function* generator() {
        try {
          yield 1
        } finally {
          cleaned = true
        }
      }
      const iterator = generator()
      iterator.next()
      results.push(
        outcome(() => impl.dispose.call(iterator), impl),
        cleaned,
      )
      results.push(
        outcome(() => new impl.dispose(), impl),
        'prototype' in impl.dispose,
      )
      return results
    })

    same('async iterator [Symbol.asyncDispose]', async impl => {
      const results = []
      for (const ret of [
        undefined,
        null,
        1,
        'x',
        {},
        () => 5,
        async () => 5,
        () => Promise.reject(new RangeError('rejected')),
        () => {
          throw new RangeError('boom')
        },
      ]) {
        const calls = []
        const iterator = {
          __proto__: asyncIteratorPrototype,
          return:
            typeof ret === 'function'
              ? function (...args) {
                  calls.push([this === iterator, args.length])
                  return ret()
                }
              : ret,
        }
        results.push(outcome(() => isPromise(impl.asyncDispose.call(iterator)), impl))
        results.push(await outcomeAsync(() => impl.asyncDispose.call(iterator), impl), calls)
        results.push(await turns(impl.asyncDispose.call(iterator)))
      }
      for (const receiver of [
        undefined,
        null,
        1,
        'str',
        Symbol('s'),
        {},
        {
          get return() {
            throw new RangeError('getter')
          },
        },
      ]) {
        results.push(await outcomeAsync(() => impl.asyncDispose.call(receiver), impl))
      }
      let cleaned = false
      async function* generator() {
        try {
          yield 1
        } finally {
          cleaned = true
        }
      }
      const iterator = generator()
      await iterator.next()
      results.push(await outcomeAsync(() => impl.asyncDispose.call(iterator), impl), cleaned)
      results.push(
        outcome(() => new impl.asyncDispose(), impl),
        'prototype' in impl.asyncDispose,
      )
      return results
    })
  })
})
