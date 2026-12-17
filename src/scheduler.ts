// https://wicg.github.io/scheduling-apis/
const priorities = ['user-blocking', 'user-visible', 'background']

// `a`: cancelled (skipped when dequeued), `q`: currently sitting in a queue.
type Task = {p: number; c: number; a?: boolean; q?: boolean; t?: ReturnType<typeof setTimeout>; run(): void}
// `t`: callbacks that move queued tasks, `d`: callbacks that propagate to derived `TaskSignal.any` signals.
type SignalState = {
  p: number
  f?: boolean
  h?: unknown
  l?: boolean
  t?: Set<() => void>
  d?: Set<() => void>
}
type Options = {priority?: unknown; delay?: unknown; signal?: unknown}
// Head-index queue: dequeuing and cancelling are O(1) instead of shifting or splicing an array.
type Queue = {items: Task[]; head: number}
type Port = {ref?: () => void; unref?: () => void}

// Each priority has two FIFO queues: continuations (from `yield()`) first, then regular tasks.
const queues: Queue[][] = [0, 1, 2].map(() => [0, 1].map(() => ({items: [], head: 0})))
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

function empty(queue: Queue): boolean {
  while (queue.head < queue.items.length && queue.items[queue.head].a) queue.head++
  if (queue.head < queue.items.length) return false
  queue.items.length = queue.head = 0
  return true
}

function shift(queue: Queue): Task | undefined {
  if (empty(queue)) return
  const task = queue.items[queue.head++]
  task.q = false
  return task
}

// Port ref/unref only exist in Node, where an idle channel would otherwise keep the process alive.
function refPorts(on: boolean) {
  if (!channel) return
  for (const port of [channel.port1, channel.port2] as Port[]) port[on ? 'ref' : 'unref']?.()
}

function topPriority(): number {
  return queues.findIndex(([continuations, regular]) => !(empty(continuations) && empty(regular)))
}

function flush() {
  const viaMessage = pump === 2
  pump = 0
  const top = topPriority()
  // The higher priority work this message was posted for is gone (aborted), so leave background work to its timer.
  if (top >= 0 && !(top === 2 && viaMessage)) {
    const [continuations, regular] = queues[top]
    ;(shift(continuations) || shift(regular))!.run()
  }
  schedule()
}

function schedule() {
  const top = topPriority()
  if (top < 0) return refPorts(false)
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
    refPorts(true)
    channel.port2.postMessage(null)
  } else {
    setTimeout(flush, 0)
  }
}

function enqueue(task: Task) {
  task.q = true
  queues[task.p][task.c].items.push(task)
  schedule()
}

function brand(constructor: {prototype: object}, name: string) {
  Object.defineProperty(constructor, 'name', {value: name, configurable: true})
  Object.defineProperty(constructor.prototype, Symbol.toStringTag, {value: name, configurable: true})
}

function create() {
  const states = new WeakMap<object, SignalState>()
  // The task whose callback is running synchronously, so `yield()` can inherit its priority and signal.
  let activeTask: {p: number; source?: TaskSignal; signal?: AbortSignal} | undefined
  // Sweeps the callback of a collected derived signal even if its source never changes priority. The held value
  // must not reference the derived signal, or it would never be collected.
  const cleanupRegistry =
    typeof FinalizationRegistry === 'function'
      ? new FinalizationRegistry<{source: TaskSignal; onChange: () => void}>(({source, onChange}) => {
          states.get(source)?.d?.delete(onChange)
        })
      : undefined

  function change(signal: TaskSignal, priority: number) {
    const state = states.get(signal)!
    const previousPriority = priorities[state.p]
    if (priority === state.p) return
    state.p = priority
    state.f = true
    try {
      // Queued tasks move before user listeners can post new ones, keeping FIFO order.
      for (const callback of state.t ?? []) callback()
      signal.dispatchEvent(new TaskPriorityChangeEvent('prioritychange', {previousPriority}))
      // Derived signals are updated after the source's own event, like native.
      for (const callback of state.d ?? []) callback()
    } finally {
      state.f = false
    }
  }

  function subscribe(source: TaskSignal, kind: 't' | 'd', callback: () => void) {
    const state = states.get(source)!
    ;(state[kind] ||= new Set()).add(callback)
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
          else states.get(source)!.d!.delete(onChange)
        }
        subscribe(source, 'd', onChange)
        cleanupRegistry?.register(signal, {source, onChange})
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
        // WebIDL [EnforceRange] unsigned long long: fractions truncate toward zero, out-of-range values throw.
        const raw = Number(delay)
        if (!Number.isFinite(raw)) throw new TypeError("The 'delay' option must be a finite number")
        const ms = Math.trunc(raw)
        if (ms < 0 || ms > Number.MAX_SAFE_INTEGER) {
          throw new TypeError("The 'delay' option must be between 0 and Number.MAX_SAFE_INTEGER")
        }
        const fixed = priority === undefined ? -1 : parse(priority)
        if (signal !== undefined && !(signal instanceof AbortSignal)) {
          throw new TypeError("The 'signal' option must be an AbortSignal")
        }
        if (signal?.aborted) throw signal.reason
        // An explicit priority wins over the signal; otherwise a TaskSignal's priority is followed.
        const source = fixed < 0 && signal instanceof TaskSignal ? signal : undefined
        // A private dependent signal, so user abort listeners (e.g. stopImmediatePropagation) can't hide the abort.
        const internalSignal = signal && AbortSignal.any([signal])
        const run = () => {
          if (signal?.aborted) return onAbort()
          cleanup()
          const previous = activeTask
          activeTask = {p: task.p, source, signal}
          try {
            resolve(callback())
          } catch (error) {
            reject(error)
          } finally {
            activeTask = previous
          }
        }
        let task: Task = {p: fixed < 0 ? (source ? states.get(source)!.p : 1) : fixed, c: 1, run}
        const onAbort = () => {
          task.a = true
          clearTimeout(task.t)
          cleanup()
          reject((signal as AbortSignal).reason)
        }
        const onChange = () => {
          const next = states.get(source!)!.p
          if (task.q) {
            // Cancel the queued node and requeue at the new priority; a task still waiting on its delay just updates.
            task.a = true
            task = {p: next, c: 1, run}
            enqueue(task)
          } else {
            task.p = next
          }
        }
        const cleanup = () => {
          internalSignal?.removeEventListener('abort', onAbort)
          if (source) states.get(source)!.t?.delete(onChange)
        }
        internalSignal?.addEventListener('abort', onAbort)
        if (source) subscribe(source, 't', onChange)
        if (ms > 0) {
          // Larger delays would overflow setTimeout and fire immediately.
          task.t = setTimeout(enqueue, Math.min(ms, 2 ** 31 - 1), task)
        } else {
          enqueue(task)
        }
      })
    }
    yield(): Promise<void> {
      // Without AsyncContext this inherits for a synchronous call inside a `postTask` callback and for the
      // continuation of each consecutive `await scheduler.yield()` in a loop, but not after an unrelated `await`.
      const current = activeTask
      const signal = current?.signal
      const source = current?.source
      if (signal?.aborted) return Promise.reject(signal.reason)
      // Read from the source so a `setPriority()` between consecutive yields carries forward.
      const initial = source ? states.get(source)!.p : current ? current.p : 1
      return new Promise((resolve, reject) => {
        // Private dependent signal, so an earlier listener's stopImmediatePropagation() can't hide the abort.
        const internalSignal = signal && AbortSignal.any([signal])
        const onChange = () => {
          task.a = true
          task = {p: states.get(source!)!.p, c: 0, run}
          enqueue(task)
        }
        const cleanup = () => {
          internalSignal?.removeEventListener('abort', onAbort)
          if (source) states.get(source)!.t?.delete(onChange)
        }
        const onAbort = () => {
          task.a = true
          cleanup()
          reject(signal!.reason)
        }
        const run = () => {
          if (signal?.aborted) return onAbort()
          cleanup()
          activeTask = current
          resolve()
          // Reaction jobs from `resolve()` are queued before this microtask, so the immediate continuation
          // inherits `current` while later unrelated awaits or macrotasks do not.
          if (current) {
            queueMicrotask(() => {
              if (activeTask === current) activeTask = undefined
            })
          }
        }
        let task: Task = {p: initial, c: 0, run}
        internalSignal?.addEventListener('abort', onAbort)
        if (source) subscribe(source, 't', onChange)
        enqueue(task)
      })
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
    return this.postTask(() => {}, {priority: 'user-visible'})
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
