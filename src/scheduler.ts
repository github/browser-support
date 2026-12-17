// https://wicg.github.io/scheduling-apis/
const priorities = ['user-blocking', 'user-visible', 'background']

type Task = {p: number; c: number; t?: ReturnType<typeof setTimeout>; run(): void}
type SignalState = {p: number; f?: boolean; h?: unknown; l?: boolean; s?: Set<() => void>}
type Options = {priority?: unknown; delay?: unknown; signal?: unknown}

// Each priority has two FIFO queues: continuations (from `yield()`) first, then regular tasks.
const queues: Task[][][] = [
  [[], []],
  [[], []],
  [[], []],
]
// What is currently scheduled to call `flush`: nothing, a background timer, or a message/timer.
let pump = 0
let bgTimer: ReturnType<typeof setTimeout> | undefined
let channel: MessageChannel | undefined
let installedYield: unknown

function parse(priority: unknown): number {
  // String() rethrows from a user toString, like WebIDL DOMString conversion, but the message must not coerce twice.
  const name = String(priority)
  const index = priorities.indexOf(name)
  if (index < 0) throw new TypeError(`The provided value '${name}' is not a valid enum value`)
  return index
}

function unqueue(task: Task): boolean {
  const queue = queues[task.p][task.c]
  const index = queue.indexOf(task)
  if (index >= 0) queue.splice(index, 1)
  return index >= 0
}

function flush() {
  pump = 0
  for (const [continuations, regular] of queues) {
    const task = continuations.shift() || regular.shift()
    if (task) {
      task.run()
      break
    }
  }
  schedule()
}

function schedule() {
  const top = queues.findIndex(([continuations, regular]) => continuations.length || regular.length)
  if (top < 0) return
  if (top === 2) {
    if (!pump) {
      pump = 1
      // Not requestIdleCallback: browsers throttle it to ~10s in hidden tabs, even with a timeout.
      bgTimer = setTimeout(flush, 0)
    }
    return
  }
  if (pump === 2) return
  // A higher priority task replaces a pending background timer.
  if (pump === 1) clearTimeout(bgTimer)
  pump = 2
  // MessageChannel is not subject to the ~4ms clamp that nested setTimeout calls get.
  if (typeof MessageChannel === 'function') {
    if (!channel) {
      channel = new MessageChannel()
      channel.port1.onmessage = flush
    }
    channel.port2.postMessage(null)
  } else {
    setTimeout(flush, 0)
  }
}

function enqueue(task: Task) {
  queues[task.p][task.c].push(task)
  schedule()
}

function brand(constructor: {prototype: object}, name: string) {
  Object.defineProperty(constructor, 'name', {value: name, configurable: true})
  Object.defineProperty(constructor.prototype, Symbol.toStringTag, {value: name, configurable: true})
}

function create() {
  const states = new WeakMap<object, SignalState>()

  function change(signal: TaskSignal, priority: number) {
    const state = states.get(signal)!
    const previousPriority = priorities[state.p]
    if (priority === state.p) return
    state.p = priority
    state.f = true
    try {
      // Internal subscribers move queued tasks before user listeners can post new ones, keeping FIFO order.
      for (const callback of state.s ?? []) callback()
      signal.dispatchEvent(new TaskPriorityChangeEvent('prioritychange', {previousPriority}))
    } finally {
      state.f = false
    }
  }

  function subscribe(source: TaskSignal, callback: () => void) {
    const state = states.get(source)!
    ;(state.s ||= new Set()).add(callback)
  }

  class TaskPriorityChangeEvent extends Event {
    #previousPriority: string
    constructor(type: string, init: EventInit & {previousPriority: string}) {
      super(type, init)
      this.#previousPriority = priorities[parse(init?.previousPriority)]
    }
    get previousPriority(): string {
      return this.#previousPriority
    }
  }

  class TaskSignal extends AbortSignal {
    static any(signals: AbortSignal[], init?: {priority?: unknown}): TaskSignal {
      const source = init?.priority instanceof TaskSignal ? init.priority : undefined
      const priority = source ? states.get(source)!.p : init?.priority === undefined ? 1 : parse(init.priority)
      const signal = Object.setPrototypeOf(AbortSignal.any(signals), TaskSignal.prototype) as TaskSignal
      states.set(signal, {p: priority})
      if (source) {
        // Native keeps following the source even after the derived signal aborts, so the subscription is
        // weak instead: an unreachable derived signal is collected and its callback drops itself.
        const ref = new WeakRef(signal)
        const onChange = () => {
          const derived = ref.deref()
          if (derived) change(derived, states.get(source)!.p)
          else states.get(source)!.s!.delete(onChange)
        }
        subscribe(source, onChange)
      }
      return signal
    }
    get priority(): string {
      return priorities[states.get(this)!.p]
    }
    get onprioritychange(): unknown {
      return states.get(this)!.h ?? null
    }
    set onprioritychange(handler: unknown) {
      const state = states.get(this)!
      if (!state.l) {
        state.l = true
        this.addEventListener('prioritychange', event => {
          if (typeof state.h === 'function') state.h.call(this, event)
        })
      }
      state.h = typeof handler === 'function' ? handler : null
    }
  }

  class TaskController extends AbortController {
    constructor(init?: {priority?: unknown}) {
      super()
      const priority = init?.priority === undefined ? 1 : parse(init.priority)
      states.set(Object.setPrototypeOf(this.signal, TaskSignal.prototype) as object, {p: priority})
    }
    setPriority(priority: unknown): void {
      const index = parse(priority)
      if (states.get(this.signal)!.f) throw new DOMException('Priority change already in progress', 'NotAllowedError')
      change(this.signal as TaskSignal, index)
    }
  }

  class Scheduler {
    constructor() {
      throw new TypeError('Illegal constructor')
    }
    postTask(callback: () => unknown, options?: Options): Promise<unknown> {
      return new Promise((resolve, reject) => {
        if (typeof callback !== 'function') throw new TypeError('The callback provided is not a function')
        const {delay = 0, priority, signal} = options ?? {}
        const ms = Number(delay)
        if (!(ms >= 0 && ms !== Infinity)) throw new TypeError("The 'delay' option must be a non-negative number")
        const fixed = priority === undefined ? -1 : parse(priority)
        if (signal !== undefined && !(signal instanceof AbortSignal)) {
          throw new TypeError("The 'signal' option must be an AbortSignal")
        }
        if (signal?.aborted) throw signal.reason
        // An explicit priority wins over the signal; otherwise a TaskSignal's priority is followed.
        const source = fixed < 0 && signal instanceof TaskSignal ? signal : undefined
        // A private dependent signal, so user abort listeners (e.g. stopImmediatePropagation) can't hide the abort.
        const internalSignal = signal && AbortSignal.any([signal])
        const task: Task = {
          p: fixed < 0 ? (source ? states.get(source)!.p : 1) : fixed,
          c: 1,
          run() {
            if (signal?.aborted) return onAbort()
            cleanup()
            try {
              resolve(callback())
            } catch (error) {
              reject(error)
            }
          },
        }
        const onAbort = () => {
          unqueue(task)
          clearTimeout(task.t)
          cleanup()
          reject((signal as AbortSignal).reason)
        }
        const onChange = () => {
          const queued = unqueue(task)
          task.p = states.get(source!)!.p
          if (queued) enqueue(task)
        }
        const cleanup = () => {
          internalSignal?.removeEventListener('abort', onAbort)
          if (source) states.get(source)!.s?.delete(onChange)
        }
        internalSignal?.addEventListener('abort', onAbort)
        if (source) subscribe(source, onChange)
        if (ms > 0) {
          // Larger delays would overflow setTimeout and fire immediately.
          task.t = setTimeout(enqueue, Math.min(ms, 2 ** 31 - 1), task)
        } else {
          enqueue(task)
        }
      })
    }
    yield(): Promise<void> {
      return new Promise(resolve => enqueue({p: 1, c: 0, run: () => resolve()}))
    }
  }

  const polyfill = {
    Scheduler,
    scheduler: Object.create(Scheduler.prototype) as object,
    TaskController,
    TaskSignal,
    TaskPriorityChangeEvent,
  }
  // Explicit names, since minifiers rename the classes.
  brand(Scheduler, 'Scheduler')
  brand(TaskController, 'TaskController')
  brand(TaskSignal, 'TaskSignal')
  brand(TaskPriorityChangeEvent, 'TaskPriorityChangeEvent')
  return polyfill
}

// Chrome 94-128 shipped postTask without yield, so only the missing method is added.
const methods = /*#__PURE__*/ {
  yield(this: Scheduler): Promise<void> {
    return this.postTask(() => {}, {priority: 'user-blocking'})
  },
}

/*#__PURE__*/
function hasPostTask(): boolean {
  return (
    typeof globalThis.scheduler?.postTask === 'function' &&
    typeof globalThis.TaskController === 'function' &&
    typeof globalThis.TaskSignal === 'function' &&
    typeof globalThis.TaskPriorityChangeEvent === 'function'
  )
}

/*#__PURE__*/
export function isSupported(): boolean {
  return hasPostTask() && typeof globalThis.scheduler.yield === 'function'
}

/*#__PURE__*/
export function isPolyfilled(): boolean {
  return installedYield !== undefined && globalThis.scheduler?.yield === installedYield
}

export function apply(): void {
  if (isSupported()) return
  if (hasPostTask()) {
    installedYield = methods.yield
    Object.defineProperty(Object.getPrototypeOf(globalThis.scheduler), 'yield', {
      value: methods.yield,
      writable: true,
      enumerable: true,
      configurable: true,
    })
    return
  }
  const polyfill = create()
  installedYield = polyfill.Scheduler.prototype.yield
  for (const [name, value] of Object.entries(polyfill)) {
    Object.defineProperty(globalThis, name, {value, writable: true, configurable: true})
  }
}
