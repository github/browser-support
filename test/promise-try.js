import {expect} from 'chai'
import {apply, isPolyfilled, isSupported, promiseTry as unboundPromiseTry} from '../src/promise-try.ts'

// Promise.try needs its receiver to be a constructor, so bind it as `Promise.try(...)` would.
const promiseTry = unboundPromiseTry.bind(Promise)

describe('Promise.try', () => {
  it('has standard isSupported, isPolyfilled, apply API', () => {
    expect(isSupported).to.be.a('function')
    expect(isPolyfilled).to.be.a('function')
    expect(apply).to.be.a('function')
    expect(isSupported()).to.be.a('boolean')
    expect(isPolyfilled()).to.equal(false)
  })

  it('resolves with the return value of a successful function', async () => {
    const result = await promiseTry(() => 42)
    expect(result).to.equal(42)
  })

  it('resolves with the resolved value of a returned promise', async () => {
    const result = await promiseTry(() => Promise.resolve(42))
    expect(result).to.equal(42)
  })

  it('rejects with the error thrown by the function', async () => {
    const error = new Error('rejected')
    try {
      await promiseTry(() => {
        throw error
      })
      expect.fail('should fail')
    } catch (e) {
      expect(e).to.equal(error)
    }
  })

  it('rejects with the rejected value of a returned promise', async () => {
    const error = new Error('rejected')
    try {
      await promiseTry(() => Promise.reject(error))
      expect.fail('should fail')
    } catch (e) {
      expect(e).to.equal(error)
    }
  })

  it('handles synchronous values', async () => {
    const result = await promiseTry(() => 'sync')
    expect(result).to.equal('sync')
  })

  it('forwards variadic arguments to the callback', async () => {
    const result = await promiseTry((a, b) => a + b, 1, 2)
    expect(result).to.equal(3)
  })

  it('calls the callback synchronously', () => {
    let called = false
    promiseTry(() => {
      called = true
    })
    expect(called).to.equal(true)
  })

  it('turns a synchronous throw into a rejection', async () => {
    const error = new Error('boom')
    let promise
    expect(() => {
      promise = promiseTry(() => {
        throw error
      })
    }).to.not.throw()
    try {
      await promise
      expect.fail('should fail')
    } catch (e) {
      expect(e).to.equal(error)
    }
  })

  it('honors the receiver constructor', async () => {
    class Sub extends Promise {}
    const result = unboundPromiseTry.call(Sub, () => 1)
    // Compare a boolean: chai hangs the runner when serializing a Promise in a failure diff.
    expect(result instanceof Sub).to.equal(true)
    expect(await result).to.equal(1)
  })
})
