import {expect} from 'chai'
import {apply, isPolyfilled, isSupported, requestIdleCallback} from '../src/requestidlecallback.ts'

describe('requestIdleCallback', () => {
  it('has standard isSupported, isPolyfilled, apply API', () => {
    expect(isSupported).to.be.a('function')
    expect(isPolyfilled).to.be.a('function')
    expect(apply).to.be.a('function')
    expect(isSupported()).to.be.a('boolean')
    expect(isPolyfilled()).to.equal(false)
  })

  it('resolves to first resolving value', async () => {
    const arg = await new Promise(resolve => requestIdleCallback(resolve))
    expect(Object.keys(arg)).to.eql(['didTimeout', 'timeRemaining'])
    expect(arg).to.have.property('didTimeout').to.be.a('boolean')
    expect(arg).to.have.property('timeRemaining').to.be.a('function')
    expect(arg.timeRemaining()).to.be.a('number').lessThanOrEqual(50).greaterThanOrEqual(0)
  })

  it('does not time out when no timeout was requested', async () => {
    const didTimeout = await new Promise(resolve => {
      requestIdleCallback(deadline => {
        setTimeout(() => resolve(deadline.didTimeout), 5)
      })
    })
    expect(didTimeout === false).to.equal(true)
  })

  it('fixes didTimeout when the callback is dispatched', async () => {
    const [first, second] = await new Promise(resolve => {
      requestIdleCallback(
        deadline => {
          const before = deadline.didTimeout
          setTimeout(() => resolve([before, deadline.didTimeout]), 40)
        },
        {timeout: 20},
      )
    })
    expect(first === second).to.equal(true)
  })

  it('measures timeRemaining from dispatch, not from the request', async () => {
    const remaining = await new Promise(resolve => {
      requestIdleCallback(deadline => resolve(deadline.timeRemaining()))
      const until = Date.now() + 60
      while (Date.now() < until) {
        // busy-wait to delay the setTimeout dispatch
      }
    })
    expect(remaining > 0).to.equal(true)
  })
})
