// Labels are selected locally. Never keep the upstream exception, its cause,
// message, stack, output or arbitrary properties on the public error.
const labels = {
  manifestRead: 'Manifest evidence read failed',
  manifestInput: 'Invalid manifest input',
  response: 'Invalid reviewer response',
  parse: 'Malformed reviewer JSON',
  duplicate: 'Duplicate reviewer field',
  process: 'Reviewer process failed',
  outputLimit: 'Reviewer output exceeded byte limit',
  configuration: 'Incomplete independent review configuration',
  withheld: 'Reviewer unavailable. External disclosure is disabled.',
  pull: 'Reviewer image preparation failed',
  probe: 'Reviewer version probe failed',
  executorTimeout: 'Reviewer preparation timed out',
  review: 'Reviewer execution failed',
  reviewTimeout: 'Reviewer execution timed out',
  checkpoint: 'Review checkpoint failed',
  logging: 'Gate logging failed',
  logTimeout: 'Gate logging timed out',
}
const kinds = new WeakMap()

export function failure(kind) {
  const known = typeof kind === 'string' && Object.hasOwn(labels, kind)
  const error = new Error(known ? labels[kind] : 'Gate operation failed')
  if (known) kinds.set(error, kind)
  return error
}

export function category(error) {
  return kinds.get(error)
}

export function description(error) {
  return labels[category(error)]
}

// Promise.race observes a late rejection even when the deadline wins.
// A timeout blocks further work. It cannot cancel a third-party callback.
export async function invoke(callback, kind) {
  const logging = kind === 'logging'
  const reviewing = kind === 'review'
  const timeout = logging ? 5000 : reviewing ? 480000 : 90000
  const expired = Symbol()
  let timer
  try {
    const deadline = new Promise(resolve => {
      timer = setTimeout(() => resolve(expired), timeout)
    })
    let result
    try {
      result = await Promise.race([callback(), deadline])
    } catch {
      throw failure(kind)
    }
    if (result === expired) throw failure(logging ? 'logTimeout' : reviewing ? 'reviewTimeout' : 'executorTimeout')
    if (result !== true) throw failure(kind)
  } finally {
    clearTimeout(timer)
  }
}

export async function writeLog(write) {
  await invoke(async () => {
    const result = await write()
    // Console returns void, array-backed sinks often return a count.
    return result === undefined || result === true || (Number.isSafeInteger(result) && result >= 0)
  }, 'logging')
}
