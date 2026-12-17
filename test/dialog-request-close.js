import {expect} from 'chai'
import {apply, isPolyfilled, isSupported} from '../src/dialog-request-close.ts'

const proto = HTMLDialogElement.prototype
const nativeDescriptor = Object.getOwnPropertyDescriptor(proto, 'requestClose')
const nativeDialog = globalThis.HTMLDialogElement

function restore() {
  globalThis.HTMLDialogElement = nativeDialog
  Object.defineProperty(proto, 'requestClose', nativeDescriptor)
}

function install() {
  delete proto.requestClose
  apply()
}

const openers = {
  show: dialog => dialog.show(),
  showModal: dialog => dialog.showModal(),
  'showModal closedby=none': dialog => {
    dialog.setAttribute('closedby', 'none')
    dialog.showModal()
  },
  'showModal closedby=any': dialog => {
    dialog.setAttribute('closedby', 'any')
    dialog.showModal()
  },
  'show closedby=closerequest': dialog => {
    dialog.setAttribute('closedby', 'closerequest')
    dialog.show()
  },
}

function run(open, {args = [], cancel, returnValue = 'initial', beforeRequest} = {}) {
  const dialog = document.createElement('dialog')
  document.body.append(dialog)
  try {
    if (open) open(dialog)
    dialog.returnValue = returnValue
    const log = []
    dialog.addEventListener('cancel', event => {
      log.push(`cancel cancelable=${event.cancelable} bubbles=${event.bubbles} open=${dialog.open}`)
      if (cancel) cancel(event, dialog)
    })
    if (beforeRequest) beforeRequest(dialog)
    const result = dialog.requestClose(...args)
    log.push(`sync result=${result} open=${dialog.open} rv=${dialog.returnValue}`)
    return log
  } finally {
    dialog.remove()
  }
}

const scenarios = {}
for (const [name, open] of Object.entries(openers)) {
  scenarios[`${name}: closes after cancel`] = () => run(open)
  scenarios[`${name}: keeps returnValue when omitted`] = () => run(open, {returnValue: 'kept'})
  scenarios[`${name}: sets returnValue`] = () => run(open, {args: ['done']})
  scenarios[`${name}: treats an explicit undefined as omitted`] = () => run(open, {args: [undefined]})
  scenarios[`${name}: converts returnValue to a string`] = () => run(open, {args: [42]})
  scenarios[`${name}: stays open when cancel is prevented`] = () =>
    run(open, {args: ['done'], cancel: event => event.preventDefault()})
  scenarios[`${name}: tolerates close() inside cancel`] = () =>
    run(open, {args: ['outer'], cancel: (event, dialog) => dialog.close('inner')})
}
scenarios['does nothing when the dialog is not open'] = () => run(null, {args: ['x']})
scenarios['does nothing when a closed dialog is requested twice'] = () =>
  run(openers.showModal, {
    args: ['first'],
    beforeRequest: dialog => dialog.requestClose('first'),
  })
scenarios['does nothing when an open dialog is disconnected'] = () => {
  const dialog = document.createElement('dialog')
  dialog.setAttribute('open', '')
  dialog.returnValue = 'init'
  const log = []
  dialog.addEventListener('cancel', () => log.push('cancel'))
  dialog.requestClose('x')
  log.push(`open=${dialog.open} connected=${dialog.isConnected} rv=${dialog.returnValue}`)
  return log
}
for (const name of ['show', 'showModal']) {
  scenarios[`${name}: does not close a dialog removed inside cancel`] = () => {
    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    try {
      openers[name](dialog)
      dialog.returnValue = 'initial'
      const log = []
      dialog.addEventListener('cancel', () => {
        log.push('cancel')
        dialog.remove()
      })
      dialog.requestClose('x')
      log.push(`open=${dialog.open} connected=${dialog.isConnected} rv=${dialog.returnValue}`)
      return log
    } finally {
      dialog.remove()
    }
  }
}
scenarios['fires cancel once when called twice'] = () => {
  const dialog = document.createElement('dialog')
  document.body.append(dialog)
  dialog.showModal()
  const log = []
  dialog.addEventListener('cancel', () => log.push('cancel'))
  dialog.requestClose('a')
  dialog.requestClose('b')
  dialog.remove()
  return [...log, dialog.open, dialog.returnValue]
}
// A cancel handler that calls requestClose() again. Synchronous state only: the close event isn't delivered
// reliably while the page is hidden.
function reentrant(open, {inner, prevent}) {
  const dialog = document.createElement('dialog')
  document.body.append(dialog)
  try {
    open(dialog)
    dialog.returnValue = 'initial'
    const log = []
    dialog.addEventListener('cancel', () => log.push('cancel'))
    dialog.addEventListener('cancel', event => {
      if (log.length === 1) {
        log.push(`inner result=${inner(dialog)} open=${dialog.open} rv=${dialog.returnValue}`)
      }
      if (prevent) event.preventDefault()
    })
    dialog.requestClose('outer')
    log.push(`final open=${dialog.open} rv=${dialog.returnValue}`)
    return log
  } finally {
    dialog.remove()
  }
}
const inners = {
  'with a value': dialog => dialog.requestClose('inner'),
  'without a value': dialog => dialog.requestClose(),
}
for (const [innerName, inner] of Object.entries(inners)) {
  scenarios[`re-entrant requestClose ${innerName} keeps a prevented modal dialog open`] = async () =>
    reentrant(openers.showModal, {inner, prevent: true})
  scenarios[`re-entrant requestClose ${innerName} keeps a prevented non-modal dialog open`] = async () =>
    reentrant(openers.show, {inner, prevent: true})
  scenarios[`re-entrant requestClose ${innerName} closes a modal dialog once`] = async () =>
    reentrant(openers.showModal, {inner, prevent: false})
}
scenarios['re-entrant requestClose can request again once the dialog is idle'] = async () => {
  const dialog = document.createElement('dialog')
  document.body.append(dialog)
  dialog.showModal()
  const log = []
  dialog.addEventListener('cancel', event => {
    log.push('cancel')
    if (log.length === 1) {
      dialog.requestClose('inner')
      event.preventDefault()
    }
  })
  dialog.requestClose('first')
  log.push(`after first open=${dialog.open} rv=${dialog.returnValue}`)
  dialog.requestClose('second')
  log.push(`after second open=${dialog.open} rv=${dialog.returnValue}`)
  dialog.remove()
  return log
}

const badArguments = {
  symbol: () => Symbol('x'),
  'a throwing toString': () => ({
    toString() {
      throw new RangeError('no string')
    },
  }),
}
const states = {
  'a closed dialog': () => null,
  'an open dialog': dialog => dialog.showModal(),
  'an open dialog with cancel prevented': dialog => {
    dialog.showModal()
    dialog.addEventListener('cancel', event => event.preventDefault())
  },
}
for (const [argName, makeArg] of Object.entries(badArguments)) {
  for (const [stateName, setup] of Object.entries(states)) {
    scenarios[`converts ${argName} before looking at ${stateName}`] = async () => {
      const dialog = document.createElement('dialog')
      document.body.append(dialog)
      try {
        dialog.returnValue = 'initial'
        setup(dialog)
        let cancels = 0
        dialog.addEventListener('cancel', () => cancels++)
        let error
        try {
          dialog.requestClose(makeArg())
        } catch (e) {
          error = e.constructor.name
        }
        return [error, cancels, dialog.open, dialog.returnValue]
      } finally {
        dialog.remove()
      }
    }
  }
}
// The argument is converted before the dialog's state is read, so a toString() with side effects decides the outcome.
for (const [name, open, convert] of [
  ['opens a closed dialog', null, dialog => dialog.showModal()],
  ['closes an open dialog', dialog => dialog.showModal(), dialog => dialog.close('from toString')],
]) {
  scenarios[`a toString that ${name} is seen by requestClose`] = async () => {
    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    try {
      if (open) open(dialog)
      dialog.returnValue = 'initial'
      const log = []
      dialog.addEventListener('cancel', () => log.push('cancel'))
      dialog.requestClose({
        toString() {
          convert(dialog)
          return 'converted'
        },
      })
      log.push(`open=${dialog.open} rv=${dialog.returnValue}`)
      return log
    } finally {
      dialog.remove()
    }
  }
}
scenarios['converts the argument once, before cancel'] = async () => {
  const dialog = document.createElement('dialog')
  document.body.append(dialog)
  dialog.showModal()
  const log = []
  dialog.addEventListener('cancel', () => log.push('cancel'))
  dialog.requestClose({
    toString() {
      log.push('toString')
      return 'converted'
    },
  })
  log.push(`open=${dialog.open} rv=${dialog.returnValue}`)
  dialog.remove()
  return log
}
scenarios['converts null to a string'] = async () => {
  const dialog = document.createElement('dialog')
  document.body.append(dialog)
  dialog.showModal()
  dialog.requestClose(null)
  const state = [dialog.open, dialog.returnValue]
  dialog.remove()
  return state
}
scenarios['throws a TypeError for another receiver'] = async () => {
  const names = []
  for (const receiver of [{}, document.createElement('div'), undefined]) {
    try {
      proto.requestClose.call(receiver)
    } catch (error) {
      names.push(error.constructor.name)
    }
  }
  return names
}

scenarios['throws a TypeError for another receiver before converting the argument'] = async () => {
  const names = []
  for (const receiver of [{}, document.createElement('div')]) {
    try {
      proto.requestClose.call(receiver, {
        toString() {
          throw new RangeError('no string')
        },
      })
    } catch (error) {
      names.push(error.constructor.name)
    }
  }
  return names
}
scenarios['closes a dialog from another realm'] = async () => {
  const iframe = document.createElement('iframe')
  document.body.append(iframe)
  try {
    const dialog = iframe.contentDocument.createElement('dialog')
    iframe.contentDocument.body.append(dialog)
    dialog.show()
    const log = []
    dialog.addEventListener('cancel', event => log.push(`cancel cancelable=${event.cancelable}`))
    const result = proto.requestClose.call(dialog, 'x')
    log.push(`result=${result} open=${dialog.open} rv=${dialog.returnValue}`)
    return log
  } finally {
    iframe.remove()
  }
}
scenarios['ignores overridden dispatchEvent and close on the instance'] = async () => {
  const log = []
  for (const override of ['close', 'dispatchEvent', 'both', 'close inside cancel']) {
    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    try {
      dialog.showModal()
      dialog.addEventListener('cancel', () => {
        log.push(`${override}: cancel`)
        if (override === 'close inside cancel') dialog.close = () => {}
      })
      if (override === 'close' || override === 'both') dialog.close = () => {}
      if (override === 'dispatchEvent' || override === 'both') dialog.dispatchEvent = () => false
      dialog.requestClose('x')
      log.push(`${override}: open=${dialog.open} rv=${dialog.returnValue}`)
    } finally {
      dialog.remove()
    }
  }
  return log
}

describe('HTMLDialogElement.prototype.requestClose', () => {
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
    expect(proto.requestClose === nativeDescriptor.value).to.equal(true)
  })

  it('installs when missing', () => {
    delete proto.requestClose
    expect(isSupported()).to.equal(false)
    expect(isPolyfilled()).to.equal(false)
    apply()
    expect(isSupported()).to.equal(true)
    expect(isPolyfilled()).to.equal(true)
    expect(proto.requestClose === nativeDescriptor.value).to.equal(false)
  })

  it('does nothing when HTMLDialogElement is absent', () => {
    delete globalThis.HTMLDialogElement
    expect(isSupported()).to.equal(false)
    expect(isPolyfilled()).to.equal(false)
    expect(() => apply()).to.not.throw()
    expect('HTMLDialogElement' in globalThis).to.equal(false)
  })

  it('installs with the same descriptor, name and length as native', () => {
    install()
    const {value, ...flags} = Object.getOwnPropertyDescriptor(proto, 'requestClose')
    const {value: nativeValue, ...nativeFlags} = nativeDescriptor
    expect(flags).to.eql(nativeFlags)
    expect(value.name).to.equal(nativeValue.name)
    expect(value.length).to.equal(nativeValue.length)
    expect(() => new value()).to.throw(TypeError)
  })

  it('closes a modal dialog with the return value', () => {
    install()
    const dialog = document.createElement('dialog')
    document.body.append(dialog)
    dialog.showModal()
    const events = []
    let cancelable
    dialog.addEventListener('cancel', event => {
      events.push(event.type)
      cancelable = event.cancelable
    })
    dialog.requestClose('result')
    dialog.remove()
    expect(events).to.eql(['cancel'])
    expect(cancelable).to.equal(true)
    expect(dialog.open).to.equal(false)
    expect(dialog.returnValue).to.equal('result')
  })

  for (const [name, scenario] of Object.entries(scenarios)) {
    it(`matches native: ${name}`, async () => {
      const expected = await scenario()
      install()
      const actual = await scenario()
      expect(actual).to.eql(expected)
    })
  }
})
