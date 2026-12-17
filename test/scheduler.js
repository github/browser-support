import {expect} from 'chai'
import {apply, isPolyfilled, isSupported} from '../src/scheduler.ts'

const names = ['scheduler', 'Scheduler', 'TaskController', 'TaskSignal', 'TaskPriorityChangeEvent']
const hooks = ['setTimeout', 'MessageChannel']
const nativeDescriptors = Object.fromEntries(
  [...names, ...hooks].map(name => [name, Object.getOwnPropertyDescriptor(globalThis, name)]),
)
const nativeYield = Object.getOwnPropertyDescriptor(globalThis.Scheduler.prototype, 'yield')
const native = Object.fromEntries(names.map(name => [name, globalThis[name]]))
const nativePostTask = native.Scheduler.prototype.postTask
const hasTaskSignalAny = typeof native.TaskSignal.any === 'function'

function restore() {
  for (const [name, descriptor] of Object.entries(nativeDescriptors)) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor)
    else delete globalThis[name]
  }
  Object.defineProperty(native.Scheduler.prototype, 'yield', nativeYield)
}

function uninstall() {
  for (const name of names) delete globalThis[name]
}

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))

async function logAfter(log, label, promise) {
  log.push(`${label} ${await promise}`)
}

async function outcome(promise) {
  try {
    return ['fulfilled', await promise]
  } catch (error) {
    return ['rejected', error]
  }
}

async function rejectionName(promise) {
  const [state, error] = await outcome(promise)
  return state === 'rejected' ? error.name : 'fulfilled'
}

function throwsName(fn) {
  try {
    fn()
  } catch (error) {
    return error.name
  }
  return 'did not throw'
}

const scenarios = {
  'runs tasks by priority, FIFO within a priority': async ({scheduler}) => {
    const log = []
    const run = (name, options) => scheduler.postTask(() => log.push(name), options)
    await Promise.all([
      run('background', {priority: 'background'}),
      run('visible-1'),
      run('blocking-1', {priority: 'user-blocking'}),
      run('visible-2', {priority: 'user-visible'}),
      run('blocking-2', {priority: 'user-blocking'}),
    ])
    return log
  },

  'runs every task in its own macrotask': async ({scheduler}) => {
    const log = []
    await Promise.all([
      scheduler.postTask(() => {
        log.push('first')
        queueMicrotask(() => log.push('microtask'))
      }),
      scheduler.postTask(() => log.push('second')),
    ])
    return log
  },

  'yield resolves in a new macrotask ahead of queued same-priority tasks': async ({scheduler}) => {
    const log = []
    const tasks = [
      scheduler.postTask(() => log.push('visible')),
      scheduler.postTask(() => log.push('blocking'), {priority: 'user-blocking'}),
      logAfter(log, 'yield', scheduler.yield()),
    ]
    queueMicrotask(() => log.push('microtask'))
    log.push('sync')
    await Promise.all(tasks)
    return log
  },

  'yield inside a task continues before the next queued task': async ({scheduler}) => {
    const log = []
    await Promise.all([
      scheduler.postTask(async () => {
        log.push('a1')
        await scheduler.yield()
        log.push('a2')
      }),
      scheduler.postTask(() => log.push('b')),
    ])
    return log
  },

  'yield inside a task inherits its priority': async ({scheduler}) => {
    const log = []
    await Promise.all([
      scheduler.postTask(
        async () => {
          log.push('blocking-1')
          await scheduler.yield()
          log.push('blocking-1 resumed')
        },
        {priority: 'user-blocking'},
      ),
      scheduler.postTask(() => log.push('visible')),
      scheduler.postTask(() => log.push('blocking-2'), {priority: 'user-blocking'}),
      scheduler.postTask(() => log.push('background'), {priority: 'background'}),
    ])
    return log
  },

  'yield inside a task inherits its abort signal': async ({scheduler, TaskController}) => {
    const reason = new Error('why')
    const results = []
    for (const controller of [new AbortController(), new TaskController()]) {
      let yielded
      await scheduler.postTask(
        () => {
          yielded = scheduler.yield()
        },
        {signal: controller.signal},
      )
      controller.abort(reason)
      const [state, error] = await outcome(yielded)
      results.push(state, error === reason)
    }
    return results
  },

  'second await scheduler.yield() aborts when the TaskController aborts after the first yield': async ({
    scheduler,
    TaskController,
  }) => {
    const log = []
    const tc = new TaskController()
    await scheduler.postTask(
      async () => {
        try {
          log.push('1')
          await scheduler.yield()
          log.push('2')
          tc.abort('stop-2')
          await scheduler.yield()
          log.push('3')
        } catch (error) {
          log.push(`caught:${error}`)
        }
      },
      {signal: tc.signal},
    )
    return log
  },

  'second await scheduler.yield() in a background task yields to a newly posted user-visible task': async ({
    scheduler,
  }) => {
    const log = []
    let visible
    await scheduler.postTask(
      async () => {
        log.push('bg-1')
        await scheduler.yield()
        log.push('bg-2')
        visible = scheduler.postTask(() => log.push('visible'), {priority: 'user-visible'})
        await scheduler.yield()
        log.push('bg-3')
      },
      {priority: 'background'},
    )
    await visible
    return log
  },

  'setPriority() between the first and second yield carries into the second yield': async ({
    scheduler,
    TaskController,
  }) => {
    const log = []
    const tc = new TaskController({priority: 'background'})
    let visible
    await scheduler.postTask(
      async () => {
        log.push('t-1')
        await scheduler.yield()
        log.push('t-2')
        tc.setPriority('user-blocking')
        visible = scheduler.postTask(() => log.push('visible'), {priority: 'user-visible'})
        await scheduler.yield()
        log.push('t-3')
      },
      {signal: tc.signal},
    )
    await visible
    return log
  },

  'resolves with the callback result': async ({scheduler}) => {
    const error = new Error('boom')
    const results = []
    results.push(await scheduler.postTask(() => 42))
    results.push(await scheduler.postTask(() => {}))
    results.push(await scheduler.postTask(() => Promise.resolve('adopted')))
    results.push(await scheduler.postTask(async () => 'async'))
    results.push(await scheduler.postTask(() => ({then: resolve => resolve('thenable')})))
    const [thrown, thrownError] = await outcome(
      scheduler.postTask(() => {
        throw error
      }),
    )
    results.push(thrown, thrownError === error)
    const [rejected, rejectedError] = await outcome(scheduler.postTask(() => Promise.reject(error)))
    results.push(rejected, rejectedError === error)
    return results
  },

  'runs delayed tasks after the delay and after immediate tasks': async ({scheduler}) => {
    const log = []
    const start = performance.now()
    await Promise.all([
      scheduler.postTask(() => log.push('delayed'), {delay: 50}),
      scheduler.postTask(() => log.push('background'), {priority: 'background'}),
      scheduler.postTask(() => log.push('immediate')),
    ])
    return [log, performance.now() - start >= 45]
  },

  'rejects invalid delays with TypeError': async ({scheduler}) => {
    const results = []
    for (const delay of [-1, NaN, Infinity, 'x']) {
      results.push(await rejectionName(scheduler.postTask(() => {}, {delay})))
    }
    results.push(await scheduler.postTask(() => 'ok', {delay: '5'}))
    return results
  },

  'coerces delay like [EnforceRange] unsigned long long': async ({scheduler}) => {
    const results = []
    const reason = new Error('aborted')
    for (const delay of [-0.5, 0.5, -1, 1e20, 2 ** 53, -Infinity]) {
      results.push(await rejectionName(scheduler.postTask(() => {}, {delay})))
    }
    // An aborted signal ends the largest valid delay immediately; it only matters that the delay was accepted.
    const controller = new AbortController()
    controller.abort(reason)
    const [state, error] = await outcome(
      scheduler.postTask(() => {}, {delay: Number.MAX_SAFE_INTEGER, signal: controller.signal}),
    )
    results.push(state, error === reason)
    return results
  },

  'rejects invalid priority, signal and callback with TypeError': async ({scheduler}) => {
    const results = []
    for (const options of [{priority: 'bogus'}, {signal: {}}, {signal: null}, {signal: 'abort'}]) {
      let promise
      const sync = throwsName(() => {
        promise = scheduler.postTask(() => {}, options)
      })
      results.push([sync, await rejectionName(promise)])
    }
    results.push(await rejectionName(scheduler.postTask('not a function')))
    results.push(await rejectionName(scheduler.postTask()))
    results.push(await scheduler.postTask(() => 'null options', null))
    return results
  },

  'does not run a task with an already aborted signal': async ({scheduler, TaskController}) => {
    const reason = new Error('why')
    const results = []
    for (const controller of [new AbortController(), new TaskController()]) {
      let ran = false
      controller.abort(reason)
      const [state, error] = await outcome(
        scheduler.postTask(
          () => {
            ran = true
          },
          {signal: controller.signal},
        ),
      )
      results.push(state, error === reason, ran)
    }
    const controller = new AbortController()
    controller.abort()
    const [, error] = await outcome(scheduler.postTask(() => {}, {signal: controller.signal}))
    results.push(error.name, error === controller.signal.reason)
    return results
  },

  'aborts a queued task': async ({scheduler, TaskController}) => {
    const reason = new Error('why')
    const results = []
    for (const controller of [new AbortController(), new TaskController()]) {
      const ran = []
      const promise = scheduler.postTask(() => ran.push('aborted'), {signal: controller.signal})
      const other = scheduler.postTask(() => ran.push('other'))
      controller.abort(reason)
      const [state, error] = await outcome(promise)
      await other
      await sleep(10)
      results.push(state, error === reason, ran)
    }
    return results
  },

  'aborts a queued task even if an earlier abort listener stops propagation': async ({scheduler}) => {
    const controller = new AbortController()
    const ran = []
    controller.signal.addEventListener('abort', event => event.stopImmediatePropagation())
    const promise = scheduler.postTask(() => ran.push('aborted'), {signal: controller.signal})
    controller.abort('stop')
    const [state, reason] = await outcome(promise)
    await sleep(10)
    return [state, reason, ran]
  },

  'aborts a task waiting on its delay': async ({scheduler}) => {
    const controller = new AbortController()
    let ran = false
    const start = performance.now()
    const promise = scheduler.postTask(
      () => {
        ran = true
      },
      {delay: 40, signal: controller.signal},
    )
    await sleep(5)
    controller.abort()
    const [state, error] = await outcome(promise)
    const elapsed = performance.now() - start
    await sleep(80)
    return [state, error.name, ran, elapsed < 35]
  },

  'ignores an abort after the task ran': async ({scheduler}) => {
    const controller = new AbortController()
    const value = await scheduler.postTask(() => 'done', {signal: controller.signal})
    controller.abort()
    return value
  },

  'uses the priority of a TaskController': async ({scheduler, TaskController}) => {
    const log = []
    const background = new TaskController({priority: 'background'})
    const blocking = new TaskController({priority: 'user-blocking'})
    await Promise.all([
      scheduler.postTask(() => log.push('background'), {signal: background.signal}),
      scheduler.postTask(() => log.push('visible')),
      scheduler.postTask(() => log.push('blocking'), {signal: blocking.signal}),
    ])
    return log
  },

  'setPriority reorders queued tasks and fires prioritychange': async ({
    scheduler,
    TaskController,
    TaskPriorityChangeEvent,
  }) => {
    const log = []
    const events = []
    const controller = new TaskController({priority: 'background'})
    const {signal} = controller
    signal.onprioritychange = event => {
      events.push(['handler', event.type, event.previousPriority, event.target === signal, signal.priority])
    }
    signal.addEventListener('prioritychange', event => {
      events.push([
        'listener',
        event instanceof TaskPriorityChangeEvent,
        event.bubbles,
        event.cancelable,
        event.previousPriority,
      ])
    })
    const moved = scheduler.postTask(() => log.push('moved'), {signal})
    const visible = scheduler.postTask(() => log.push('visible'))
    controller.setPriority('user-blocking')
    controller.setPriority('user-blocking')
    events.push(['after', signal.priority])
    await Promise.all([moved, visible])
    return [log, events]
  },

  'setPriority applies to tasks waiting on a delay': async ({scheduler, TaskController}) => {
    const log = []
    const controller = new TaskController({priority: 'background'})
    const delayed = scheduler.postTask(() => log.push('delayed'), {signal: controller.signal, delay: 20})
    controller.setPriority('user-blocking')
    await sleep(40)
    const visible = scheduler.postTask(() => log.push('visible'))
    const late = scheduler.postTask(() => log.push('late'), {signal: controller.signal})
    await Promise.all([delayed, visible, late])
    return log
  },

  'ignores signal priority when postTask has an explicit priority': async ({scheduler, TaskController}) => {
    const log = []
    const controller = new TaskController({priority: 'user-blocking'})
    const fixed = scheduler.postTask(() => log.push('fixed background'), {
      signal: controller.signal,
      priority: 'background',
    })
    const visible = scheduler.postTask(() => log.push('visible'))
    controller.setPriority('user-blocking')
    controller.setPriority('background')
    controller.setPriority('user-blocking')
    await Promise.all([fixed, visible])
    return log
  },

  'moves queued tasks before prioritychange listeners post new tasks': async ({scheduler, TaskController}) => {
    const log = []
    const controller = new TaskController({priority: 'background'})
    const tasks = []
    controller.signal.addEventListener('prioritychange', () => {
      tasks.push(scheduler.postTask(() => log.push('posted'), {signal: controller.signal}))
    })
    tasks.push(scheduler.postTask(() => log.push('queued'), {signal: controller.signal}))
    controller.setPriority('user-blocking')
    await Promise.all(tasks)
    return log
  },

  'follows a plain AbortSignal at user-visible priority': async ({scheduler}) => {
    const log = []
    const controller = new AbortController()
    await Promise.all([
      scheduler.postTask(() => log.push('background'), {priority: 'background'}),
      scheduler.postTask(() => log.push('abort signal'), {signal: controller.signal}),
    ])
    return log
  },

  'does not treat a plain AbortSignal with a priority getter on its prototype as a TaskSignal': async ({scheduler}) => {
    const log = []
    let reads = 0
    const controller = new AbortController()
    Object.setPrototypeOf(
      controller.signal,
      Object.create(AbortSignal.prototype, {
        priority: {
          get() {
            reads++
            return 'background'
          },
        },
      }),
    )
    await Promise.all([
      scheduler.postTask(() => log.push('background'), {priority: 'background'}),
      scheduler.postTask(() => log.push('abort signal'), {signal: controller.signal}),
    ])
    return [log, reads]
  },

  'setPriority validates and rejects re-entrant calls': async ({TaskController}) => {
    const controller = new TaskController()
    const results = []
    results.push(throwsName(() => controller.setPriority('bogus')))
    results.push(throwsName(() => controller.setPriority()))
    controller.signal.addEventListener('prioritychange', () => {
      for (const priority of ['background', 'user-blocking', 'bogus']) {
        try {
          controller.setPriority(priority)
          results.push('no error')
        } catch (error) {
          results.push([error.name, error instanceof DOMException])
        }
      }
    })
    controller.setPriority('user-blocking')
    results.push(controller.signal.priority)
    controller.setPriority('background')
    results.push(controller.signal.priority)
    return results
  },

  'TaskController and TaskSignal shape': async ({TaskController, TaskSignal, TaskPriorityChangeEvent, Scheduler}) => {
    const controller = new TaskController()
    const {signal} = controller
    const tag = value => Object.prototype.toString.call(value)
    return [
      signal instanceof TaskSignal,
      signal instanceof AbortSignal,
      controller instanceof AbortController,
      controller.signal === controller.signal,
      signal.priority,
      signal.onprioritychange,
      new TaskController({priority: 'background'}).signal.priority,
      new TaskController({priority: undefined}).signal.priority,
      new TaskController(null).signal.priority,
      Object.getPrototypeOf(TaskSignal) === AbortSignal,
      Object.getPrototypeOf(TaskController) === AbortController,
      Object.getPrototypeOf(TaskPriorityChangeEvent) === Event,
      [Scheduler, TaskController, TaskSignal, TaskPriorityChangeEvent].map(constructor => constructor.name),
      [Scheduler.prototype, controller, signal].map(tag),
      tag(new TaskPriorityChangeEvent('x', {previousPriority: 'background'})),
      Object.getOwnPropertyNames(TaskController.prototype).sort(),
      Object.getOwnPropertyNames(TaskSignal.prototype).sort(),
      Object.getOwnPropertyNames(Scheduler.prototype).sort(),
    ]
  },

  'priority is read-only and onprioritychange ignores non-functions': async ({TaskController}) => {
    const {signal} = new TaskController()
    const assigned = throwsName(() => {
      signal.priority = 'background'
    })
    signal.onprioritychange = 'text'
    return [assigned, signal.priority, signal.onprioritychange]
  },

  'constructors validate their arguments': async ({
    Scheduler,
    TaskController,
    TaskSignal,
    TaskPriorityChangeEvent,
    scheduler,
  }) => {
    const event = new TaskPriorityChangeEvent('x', {previousPriority: 'user-blocking', bubbles: true})
    return [
      throwsName(() => new Scheduler()),
      throwsName(() => new TaskSignal()),
      throwsName(() => new TaskController({priority: 'bogus'})),
      throwsName(() => new TaskPriorityChangeEvent('x')),
      throwsName(() => new TaskPriorityChangeEvent('x', {})),
      throwsName(() => new TaskPriorityChangeEvent('x', {previousPriority: 'bogus'})),
      [event.type, event.previousPriority, event.bubbles, event instanceof Event],
      scheduler instanceof Scheduler,
    ]
  },
}

const anyScenarios = {
  'TaskSignal.any follows and fixes priorities': async ({TaskController, TaskSignal}) => {
    const source = new AbortController()
    const controller = new TaskController({priority: 'background'})
    const events = []
    const fixed = TaskSignal.any([source.signal], {priority: 'user-blocking'})
    const plain = TaskSignal.any([source.signal])
    const following = TaskSignal.any([source.signal], {priority: controller.signal})
    following.addEventListener('prioritychange', event => events.push([event.previousPriority, following.priority]))
    const initial = following.priority
    controller.setPriority('user-blocking')
    source.abort()
    return [
      fixed.priority,
      plain.priority,
      initial,
      following.priority,
      events,
      fixed.aborted,
      fixed instanceof TaskSignal,
      fixed instanceof AbortSignal,
      throwsName(() => TaskSignal.any([source.signal], {priority: 'bogus'})),
    ]
  },
  'TaskSignal.any keeps following its source after aborting': async ({TaskController, TaskSignal}) => {
    const source = new AbortController()
    const controller = new TaskController({priority: 'background'})
    const events = []
    const derived = TaskSignal.any([source.signal], {priority: controller.signal})
    derived.addEventListener('prioritychange', event => events.push([event.previousPriority, derived.priority]))
    source.abort()
    controller.setPriority('user-blocking')
    const late = TaskSignal.any([source.signal], {priority: controller.signal})
    controller.setPriority('user-visible')
    return [derived.aborted, derived.priority, events, late.aborted, late.priority]
  },
  'TaskSignal.any dispatches prioritychange on the source before the derived signal': async ({
    TaskController,
    TaskSignal,
  }) => {
    const controller = new TaskController()
    const derived = TaskSignal.any([], {priority: controller.signal})
    const order = []
    derived.addEventListener('prioritychange', () => order.push('derived'))
    controller.signal.addEventListener('prioritychange', () => order.push('source'))
    controller.setPriority('background')
    return order
  },
  'TaskSignal.any converts priority like a DOMString': async ({TaskSignal}) => {
    const hostile = {
      toString() {
        throw new RangeError('coerced')
      },
    }
    return [
      throwsName(() => TaskSignal.any([], {priority: Symbol('s')})),
      throwsName(() => TaskSignal.any([], {priority: hostile})),
      throwsName(() => TaskSignal.any([], {priority: {toString: () => 'user-visible'}})),
    ]
  },
}

// A same-origin iframe; when polyfilled, its module script drops the native API and applies the polyfill
// before the iframe's load event fires.
async function withFrame(polyfilled, fn) {
  const iframe = document.createElement('iframe')
  try {
    const loaded = new Promise(resolve => iframe.addEventListener('load', resolve, {once: true}))
    if (polyfilled) {
      const url = JSON.stringify(new URL('../src/scheduler.ts', import.meta.url).href)
      // eslint-disable-next-line github/unescaped-html-literal
      iframe.srcdoc = `<script type="module">
        import {apply} from ${url}
        for (const name of ${JSON.stringify(names)}) delete globalThis[name]
        apply()
      </script>`
    }
    document.body.append(iframe)
    await loaded
    if (polyfilled) expect(iframe.contentWindow.TaskController.toString()).to.not.include('[native code]')
    return await fn(iframe.contentWindow)
  } finally {
    iframe.remove()
  }
}

function sharedTests(getApi, allScenarios) {
  for (const [name, scenario] of Object.entries(allScenarios)) {
    it(name, async () => {
      const expected = await scenario(native)
      const actual = await scenario(getApi())
      expect(actual).to.eql(expected)
    })
  }
}

describe('scheduler', () => {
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
    apply()
    expect(isPolyfilled()).to.equal(false)
    for (const name of names) expect(globalThis[name]).to.equal(native[name])
    expect(native.Scheduler.prototype.postTask).to.equal(nativePostTask)
    expect(Object.getOwnPropertyDescriptor(native.Scheduler.prototype, 'yield')).to.eql(nativeYield)
  })

  describe('full polyfill', () => {
    let api

    beforeEach(() => {
      uninstall()
      expect(isSupported()).to.equal(false)
      expect(isPolyfilled()).to.equal(false)
      apply()
      api = Object.fromEntries(names.map(name => [name, globalThis[name]]))
    })

    it('installs the whole API', () => {
      expect(isSupported()).to.equal(true)
      expect(isPolyfilled()).to.equal(true)
      for (const name of names) expect(api[name]).to.not.equal(undefined)
      expect(api.scheduler).to.be.instanceOf(api.Scheduler)
      expect(api.scheduler.postTask).to.be.a('function')
      expect(api.scheduler.yield).to.be.a('function')
      expect(api.Scheduler.prototype.postTask).to.not.equal(nativePostTask)
    })

    it('is not polyfilled once the native API is back', () => {
      restore()
      expect(isPolyfilled()).to.equal(false)
    })

    sharedTests(() => api, scenarios)
    if (hasTaskSignalAny) sharedTests(() => api, anyScenarios)

    // Posting order decides ties after a priority change, so the expected order is hard-coded for both.
    it('keeps FIFO order when older and newer tasks share a priority after a change', async () => {
      for (const [impl, {scheduler, TaskController}] of Object.entries({native, polyfill: api})) {
        const log = []
        const older = new TaskController({priority: 'background'})
        const post = (name, signal) => scheduler.postTask(() => log.push(name), {signal})
        const tasks = [post('A1', older.signal), post('B1'), post('A2', older.signal), post('B2')]
        older.setPriority('user-visible')
        await Promise.all(tasks)
        expect(log, impl).to.eql(['A1', 'B1', 'A2', 'B2'])
      }
    })

    it('rejects a task aborted through an AbortController from another realm', async () => {
      await withFrame(false, async win => {
        const reason = new Error('why')
        const controller = new win.AbortController()
        const log = []
        const aborted = api.scheduler.postTask(() => log.push('aborted'), {signal: controller.signal})
        const later = api.scheduler.postTask(() => log.push('later'))
        controller.abort(reason)
        expect(await outcome(aborted)).to.eql(['rejected', reason])
        await later
        expect(log).to.eql(['later'])
      })
    })

    for (const kind of ['native', 'polyfilled']) {
      it(`follows priority changes from a ${kind} iframe TaskController in postTask and TaskSignal.any`, async () => {
        await withFrame(kind === 'polyfilled', async win => {
          const log = []
          const controller = new win.TaskController({priority: 'background'})
          const derived = api.TaskSignal.any([], {priority: controller.signal})
          const post = (name, signal) => api.scheduler.postTask(() => log.push(name), {signal})
          const tasks = [post('visible'), post('direct', controller.signal), post('derived', derived)]
          controller.setPriority('user-blocking')
          expect(derived.priority).to.equal('user-blocking')
          await Promise.all(tasks)
          expect(log).to.eql(['direct', 'derived', 'visible'])
        })
      })
    }

    // Runs even where the browser has no native TaskSignal.any to compare against.
    it('implements TaskSignal.any without a native counterpart', async () => {
      const keepsFollowing = anyScenarios['TaskSignal.any keeps following its source after aborting']
      const conversion = anyScenarios['TaskSignal.any converts priority like a DOMString']
      expect(await keepsFollowing(api)).to.eql([
        true,
        'user-visible',
        [
          ['background', 'user-blocking'],
          ['user-blocking', 'user-visible'],
        ],
        true,
        'user-visible',
      ])
      expect(await conversion(api)).to.eql(['TypeError', 'RangeError', 'did not throw'])
      const order = anyScenarios['TaskSignal.any dispatches prioritychange on the source before the derived signal']
      expect(await order(api)).to.eql(['source', 'derived'])
    })

    // Native Chrome has AsyncContext across setTimeout, so this is not compared against it.
    it('does not leak the task context past an unrelated macrotask await', async () => {
      const log = []
      const tc = new api.TaskController()
      await api.scheduler.postTask(
        async () => {
          await new Promise(resolve => setTimeout(resolve, 0))
          tc.abort('after-timeout')
          try {
            await api.scheduler.yield()
            log.push('ran')
          } catch (error) {
            log.push(`caught:${error}`)
          }
        },
        {signal: tc.signal},
      )
      expect(log).to.eql(['ran'])
    })

    it('does not leak the task context past an unrelated microtask await after a yield', async () => {
      const log = []
      const tc = new api.TaskController()
      await api.scheduler.postTask(
        async () => {
          await api.scheduler.yield()
          await Promise.resolve()
          tc.abort('after-microtask')
          try {
            await api.scheduler.yield()
            log.push('ran')
          } catch (error) {
            log.push(`caught:${error}`)
          }
        },
        {signal: tc.signal},
      )
      expect(log).to.eql(['ran'])
    })

    it('does not use setTimeout for nested yields', async () => {
      const original = globalThis.setTimeout
      let calls = 0
      globalThis.setTimeout = (...args) => {
        calls++
        return original(...args)
      }
      try {
        for (let i = 0; i < 20; i++) await api.scheduler.yield()
        await api.scheduler.postTask(() => {}, {priority: 'user-blocking'})
      } finally {
        globalThis.setTimeout = original
      }
      expect(calls).to.equal(0)
    })

    it('uses setTimeout only for positive delays', async () => {
      const original = globalThis.setTimeout
      const delays = []
      globalThis.setTimeout = (fn, delay, ...args) => {
        delays.push(delay)
        return original(fn, delay, ...args)
      }
      try {
        await api.scheduler.postTask(() => {}, {delay: 10})
      } finally {
        globalThis.setTimeout = original
      }
      expect(delays).to.eql([10])
    })

    it('does not use setTimeout for fractional delays that truncate to zero', async () => {
      const original = globalThis.setTimeout
      let calls = 0
      globalThis.setTimeout = (...args) => {
        calls++
        return original(...args)
      }
      try {
        await api.scheduler.postTask(() => {}, {delay: 0.5})
        await api.scheduler.postTask(() => {}, {delay: -0.5})
      } finally {
        globalThis.setTimeout = original
      }
      expect(calls).to.equal(0)
    })

    it('falls back to setTimeout without MessageChannel', async () => {
      const original = globalThis.setTimeout
      const delays = []
      globalThis.setTimeout = (fn, delay, ...args) => {
        delays.push(delay)
        return original(fn, delay, ...args)
      }
      globalThis.MessageChannel = undefined
      try {
        await api.scheduler.yield()
      } finally {
        globalThis.setTimeout = original
      }
      expect(delays).to.eql([0])
    })

    it('runs background tasks from setTimeout(0)', async () => {
      const original = globalThis.setTimeout
      const delays = []
      globalThis.setTimeout = (fn, delay, ...args) => {
        delays.push(delay)
        return original(fn, delay, ...args)
      }
      try {
        await api.scheduler.postTask(() => {}, {priority: 'background'})
      } finally {
        globalThis.setTimeout = original
      }
      expect(delays).to.eql([0])
    })

    it('runs a background task from setTimeout(0) when the higher priority task was aborted', async () => {
      const original = globalThis.setTimeout
      const delays = []
      globalThis.setTimeout = (fn, delay, ...args) => {
        delays.push(delay)
        return original(fn, delay, ...args)
      }
      const log = []
      try {
        const controller = new AbortController()
        const aborted = outcome(api.scheduler.postTask(() => log.push('aborted'), {signal: controller.signal}))
        controller.abort()
        const background = api.scheduler.postTask(() => log.push('background'), {priority: 'background'})
        await Promise.all([aborted, background])
      } finally {
        globalThis.setTimeout = original
      }
      expect(log).to.eql(['background'])
      expect(delays).to.eql([0])
    })

    it('replaces a pending background timer when a higher priority task arrives', async () => {
      const originalSet = globalThis.setTimeout
      const originalClear = globalThis.clearTimeout
      const ids = []
      const cancelled = []
      globalThis.setTimeout = (...args) => {
        const id = originalSet(...args)
        ids.push(id)
        return id
      }
      globalThis.clearTimeout = id => {
        cancelled.push(id)
        originalClear(id)
      }
      const log = []
      try {
        const background = api.scheduler.postTask(() => log.push('background'), {priority: 'background'})
        const visible = api.scheduler.postTask(() => log.push('visible'))
        await Promise.all([background, visible])
      } finally {
        globalThis.setTimeout = originalSet
        globalThis.clearTimeout = originalClear
      }
      expect(log).to.eql(['visible', 'background'])
      expect(cancelled).to.eql([ids[0]])
    })

    it('keeps running queued tasks when one throws', async () => {
      const log = []
      const failing = api.scheduler.postTask(() => {
        throw new Error('boom')
      })
      const next = api.scheduler.postTask(() => log.push('next'))
      expect((await outcome(failing))[0]).to.equal('rejected')
      await next
      expect(log).to.eql(['next'])
    })
  })

  describe('partial native support (no scheduler.yield)', () => {
    beforeEach(() => {
      delete native.Scheduler.prototype.yield
      expect(isSupported()).to.equal(false)
      expect(isPolyfilled()).to.equal(false)
      apply()
    })

    it('only adds yield and leaves the native API alone', () => {
      expect(isSupported()).to.equal(true)
      expect(isPolyfilled()).to.equal(true)
      for (const name of names) expect(globalThis[name]).to.equal(native[name])
      expect(native.Scheduler.prototype.postTask).to.equal(nativePostTask)
      expect(Object.getOwnPropertyDescriptor(native.Scheduler.prototype, 'yield')).to.include({
        enumerable: true,
        writable: true,
        configurable: true,
      })
    })

    it('is not polyfilled once the native yield is back', () => {
      restore()
      expect(isPolyfilled()).to.equal(false)
    })

    it('yield resolves with undefined in a new macrotask', async () => {
      const log = []
      const promise = logAfter(log, 'yield', globalThis.scheduler.yield())
      queueMicrotask(() => log.push('microtask'))
      log.push('sync')
      await promise
      expect(log).to.eql(['sync', 'microtask', 'yield undefined'])
    })

    it('yield delegates to the native postTask at user-visible priority', async () => {
      const original = native.Scheduler.prototype.postTask
      const calls = []
      native.Scheduler.prototype.postTask = function (...args) {
        calls.push(args[1])
        return original.apply(this, args)
      }
      try {
        await globalThis.scheduler.yield()
      } finally {
        native.Scheduler.prototype.postTask = original
      }
      expect(calls).to.eql([{priority: 'user-visible'}])
    })

    it('yield runs in order with user-visible tasks and behind user-blocking tasks', async () => {
      const log = []
      await Promise.all([
        globalThis.scheduler.postTask(() => log.push('task')),
        logAfter(log, 'yield', globalThis.scheduler.yield()),
        globalThis.scheduler.postTask(() => log.push('blocking'), {priority: 'user-blocking'}),
        globalThis.scheduler.postTask(() => log.push('background'), {priority: 'background'}),
      ])
      expect(log).to.eql(['blocking', 'task', 'yield undefined', 'background'])
    })
  })
})
