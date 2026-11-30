import { describe, expect, it } from 'vitest'
import {
  captureReducer,
  initialCapture,
  POST_NOT_CONFIRMED,
  type CaptureAction,
  type CaptureModel,
  type CaptureState,
  type ConfirmError,
} from './state'

const ID = crypto.randomUUID()
const VALUE = 'NOT-A-REAL-VALUE'
const DRAFT = 'NOT-A-REAL-DRAFT'
const DETAIL = 'A server message.'
const PHOTO = new File(['not a real photo'], 'label.jpg', { type: 'image/jpeg' })

const STAY: ConfirmError = { errorMessage: 'Try again.', then: 'stay' }
const NEXT_LABEL: ConfirmError = { errorMessage: 'Already confirmed.', then: 'nextLabel' }
const RETAKE: ConfirmError = { errorMessage: 'Not found.', then: 'retake' }

// One of each state, as the reducer would build it.
const idle: CaptureState = { status: 'idle' }
const preview: CaptureState = { status: 'preview', photo: PHOTO }
const uploading: CaptureState = { status: 'uploading', photo: PHOTO, slow: false }
const read = (error: ConfirmError | null = null): CaptureState =>
  ({ status: 'read', id: ID, value_shown: VALUE, photo: PHOTO, error })
const editing = (draft = DRAFT, error: ConfirmError | null = null): CaptureState =>
  ({ status: 'editing', id: ID, value_shown: VALUE, photo: PHOTO, draft, error })
const confirming = (draft: string | null = null): CaptureState =>
  ({ status: 'confirming', id: ID, value_shown: VALUE, photo: PHOTO, draft })
const empty: CaptureState = { status: 'empty' }
const timedOut: CaptureState = { status: 'timedOut', photo: PHOTO }
const failed: CaptureState = { status: 'failed', photo: PHOTO }
const unsupported: CaptureState = { status: 'unsupported', errorMessage: DETAIL }
const downtime: CaptureState = { status: 'downtime', errorMessage: null }
const saved: CaptureState = { status: 'saved', final_value: VALUE }
const checkSheet = (errorMessage: string | null = null): CaptureState =>
  ({ status: 'checkSheet', id: ID, final_value: VALUE, errorMessage })
const posting: CaptureState = { status: 'posting', id: ID, final_value: VALUE }
const signedOut: CaptureState = { status: 'signedOut' }

const EVERY_STATE: CaptureState[] = [
  idle, preview, uploading, read(), editing(), confirming(), empty, timedOut, failed,
  unsupported, downtime, saved, checkSheet(), posting, signedOut,
]

// Every state but the ones named: the states an action must ignore.
const allBut = (...statuses: CaptureState['status'][]): CaptureState[] =>
  EVERY_STATE.filter((state) => !statuses.includes(state.status))

const model = (state: CaptureState, failureCount = 0): CaptureModel => ({ state, failureCount })

const run = (start: CaptureModel, ...actions: CaptureAction[]): CaptureModel =>
  actions.reduce(captureReducer, start)

// Asserts the action leaves each given state's model untouched: the same object back.
const ignoredIn = (states: CaptureState[], action: CaptureAction) => {
  for (const state of states) {
    const start = model(state, 1)
    expect(captureReducer(start, action), state.status).toBe(start)
  }
}

it('starts idle with no failures', () => {
  expect(initialCapture).toEqual(model(idle, 0))
})

describe('photoAttached', () => {
  it('moves idle to preview holding the same File and keeps the failure count', () => {
    const next = captureReducer(model(idle, 1), { type: 'photoAttached', photo: PHOTO })
    expect(next).toEqual(model(preview, 1))
    // The same object, not a copy: Try again re-sends this File.
    expect(next.state.status === 'preview' && next.state.photo).toBe(PHOTO)
  })

  it('outside idle, changes nothing', () => {
    ignoredIn(allBut('idle'), { type: 'photoAttached', photo: PHOTO })
  })
})

describe('submitted', () => {
  it('moves preview to uploading with the same File, not yet slow, keeping the count', () => {
    const next = captureReducer(model(preview, 1), { type: 'submitted' })
    expect(next).toEqual(model(uploading, 1))
    expect(next.state.status === 'uploading' && next.state.photo).toBe(PHOTO)
  })

  it('outside preview, changes nothing, so a double tap starts one read', () => {
    ignoredIn(allBut('preview'), { type: 'submitted' })
  })
})

describe('slowTimerFired', () => {
  it('marks the read slow, keeping the File and the count', () => {
    const next = captureReducer(model(uploading, 1), { type: 'slowTimerFired' })
    expect(next).toEqual(model({ status: 'uploading', photo: PHOTO, slow: true }, 1))
  })

  it('after the read has come back, changes nothing', () => {
    ignoredIn(allBut('uploading'), { type: 'slowTimerFired' })
  })
})

describe('successfulResponse', () => {
  it('with a value, moves to read with the id, value and same File, and no error', () => {
    const next = captureReducer(model(uploading), { type: 'successfulResponse', id: ID, value_shown: VALUE })
    expect(next.state).toEqual(read())
    expect(next.state.status === 'read' && next.state.photo).toBe(PHOTO)
  })

  it('with a null value, moves to empty, which holds no id', () => {
    const next = captureReducer(model(uploading), { type: 'successfulResponse', id: ID, value_shown: null })
    expect(next.state).toEqual(empty)
  })

  it.each([VALUE, null])('resets the failure count, an empty read included (value %s)', (value_shown) => {
    const next = captureReducer(model(uploading, 1), { type: 'successfulResponse', id: ID, value_shown })
    expect(next.failureCount).toBe(0)
  })

  it('outside uploading, changes nothing', () => {
    ignoredIn(allBut('uploading'), { type: 'successfulResponse', id: ID, value_shown: VALUE })
  })
})

describe('read failures: the first in a row', () => {
  it('a failed response moves to failed, keeping the File, and counts one', () => {
    const next = captureReducer(model(uploading, 0), { type: 'failedResponse' })
    expect(next).toEqual(model(failed, 1))
    expect(next.state.status === 'failed' && next.state.photo).toBe(PHOTO)
  })

  it('a timeout moves to timed out, keeping the File, and counts one', () => {
    const next = captureReducer(model(uploading, 0), { type: 'timeout' })
    expect(next).toEqual(model(timedOut, 1))
    expect(next.state.status === 'timedOut' && next.state.photo).toBe(PHOTO)
  })

  it("a rejected upload moves to unsupported with the server's detail and counts one", () => {
    const next = captureReducer(model(uploading, 0), { type: 'uploadRejected', errorMessage: DETAIL })
    expect(next).toEqual(model(unsupported, 1))
  })

  it.each<CaptureAction>([
    { type: 'failedResponse' },
    { type: 'timeout' },
    { type: 'uploadRejected', errorMessage: DETAIL },
  ])('outside uploading, $type changes nothing', (action) => {
    ignoredIn(allBut('uploading'), action)
  })
})

describe('read failures: the second in a row', () => {
  it.each([1, 2])('at a count of %i, a failed response or timeout moves to downtime with no extra line', (count) => {
    for (const action of [{ type: 'failedResponse' }, { type: 'timeout' }] as const) {
      expect(captureReducer(model(uploading, count), action)).toEqual(
        model({ status: 'downtime', errorMessage: null }, count + 1),
      )
    }
  })

  it("at a count of 1, a rejected upload moves to downtime with the server's detail as the extra line", () => {
    const next = captureReducer(model(uploading, 1), { type: 'uploadRejected', errorMessage: DETAIL })
    expect(next).toEqual(model({ status: 'downtime', errorMessage: DETAIL }, 2))
  })

  it('Try again after a failure, failing again, reaches downtime', () => {
    const end = run(model(uploading), { type: 'failedResponse' }, { type: 'tryAgain' }, { type: 'timeout' })
    expect(end).toEqual(model(downtime, 2))
  })

  it('the count outlives a retake: fail, Retake, a new photo, fail again reaches downtime', () => {
    const end = run(
      model(uploading),
      { type: 'failedResponse' },
      { type: 'reset' },
      { type: 'photoAttached', photo: PHOTO },
      { type: 'submitted' },
      { type: 'failedResponse' },
    )
    expect(end).toEqual(model(downtime, 2))
  })

  it('downtime offers no Try again: it holds no File', () => {
    ignoredIn([downtime], { type: 'tryAgain' })
  })
})

describe('tryAgain', () => {
  it.each([failed, timedOut])('from $status, starts a new read with the same File, keeping the count', (state) => {
    const next = captureReducer(model(state, 1), { type: 'tryAgain' })
    expect(next).toEqual(model(uploading, 1))
    expect(next.state.status === 'uploading' && next.state.photo).toBe(PHOTO)
  })

  it('anywhere else, changes nothing', () => {
    ignoredIn(allBut('failed', 'timedOut'), { type: 'tryAgain' })
  })
})

describe('editTapped', () => {
  it('moves read to editing with the input starting as the value shown', () => {
    expect(captureReducer(model(read()), { type: 'editTapped' }).state).toEqual(editing(VALUE))
  })

  it('keeps an inline error visible while editing', () => {
    expect(captureReducer(model(read(STAY)), { type: 'editTapped' }).state).toEqual(editing(VALUE, STAY))
  })

  it('after a 409 or a 404, changes nothing: only Next label or Retake is offered', () => {
    ignoredIn([read(NEXT_LABEL), read(RETAKE)], { type: 'editTapped' })
  })

  it('outside read, changes nothing', () => {
    ignoredIn(allBut('read'), { type: 'editTapped' })
  })
})

describe('draftChanged', () => {
  it('keeps the draft exactly as typed: no trimming or uppercasing', () => {
    const typed = '  not-a-real-draft '
    expect(captureReducer(model(editing()), { type: 'draftChanged', draft: typed }).state).toEqual(editing(typed))
  })

  it('keeps an empty draft: the server refuses it, not the frontend', () => {
    expect(captureReducer(model(editing()), { type: 'draftChanged', draft: '' }).state).toEqual(editing(''))
  })

  it('outside editing, changes nothing: a stray keystroke on read is no edit', () => {
    ignoredIn(allBut('editing'), { type: 'draftChanged', draft: DRAFT })
  })
})

describe('draftReset', () => {
  it('restores the value shown and stays in editing', () => {
    expect(captureReducer(model(editing(DRAFT, STAY)), { type: 'draftReset' }).state).toEqual(editing(VALUE, STAY))
  })

  it('outside editing, changes nothing', () => {
    ignoredIn(allBut('editing'), { type: 'draftReset' })
  })
})

describe('confirmTapped', () => {
  it('from read, moves to confirming with no draft: the value shown is the final value', () => {
    expect(captureReducer(model(read()), { type: 'confirmTapped' }).state).toEqual(confirming(null))
  })

  it('from editing, moves to confirming with the draft', () => {
    expect(captureReducer(model(editing()), { type: 'confirmTapped' }).state).toEqual(confirming(DRAFT))
  })

  it.each([read(STAY), editing(DRAFT, STAY)])('from $status after a refusal that stays, confirms again', (state) => {
    expect(captureReducer(model(state), { type: 'confirmTapped' }).state.status).toBe('confirming')
  })

  it('after a 409 or a 404, changes nothing', () => {
    ignoredIn([read(NEXT_LABEL), read(RETAKE)], { type: 'confirmTapped' })
  })

  it('outside read and editing, changes nothing', () => {
    ignoredIn(allBut('read', 'editing'), { type: 'confirmTapped' })
  })
})

describe('while confirming, its buttons are disabled', () => {
  it.each<CaptureAction>([
    { type: 'confirmTapped' },
    { type: 'editTapped' },
    { type: 'draftReset' },
    { type: 'draftChanged', draft: DRAFT },
    { type: 'reset' },
  ])('$type changes nothing', (action) => {
    ignoredIn([confirming(null), confirming(DRAFT)], action)
  })
})

describe('confirmAnswered', () => {
  it('sent from read moves to saved, quoting the value shown', () => {
    expect(captureReducer(model(confirming(null)), { type: 'confirmAnswered', sheet: 'sent' }).state).toEqual(saved)
  })

  it('sent from editing moves to saved, quoting the draft', () => {
    expect(captureReducer(model(confirming(DRAFT)), { type: 'confirmAnswered', sheet: 'sent' }).state).toEqual({
      status: 'saved',
      final_value: DRAFT,
    })
  })

  it.each(['failed', 'unknown'] as const)('%s moves to check the Sheet with the id, the final value and no line', (sheet) => {
    expect(captureReducer(model(confirming(DRAFT)), { type: 'confirmAnswered', sheet }).state).toEqual({
      status: 'checkSheet',
      id: ID,
      final_value: DRAFT,
      errorMessage: null,
    })
  })

  it('keeps the failure count', () => {
    expect(captureReducer(model(confirming(), 1), { type: 'confirmAnswered', sheet: 'sent' }).failureCount).toBe(1)
  })

  it('outside confirming, changes nothing', () => {
    ignoredIn(allBut('confirming'), { type: 'confirmAnswered', sheet: 'sent' })
  })
})

describe('confirmFailed', () => {
  it.each([STAY, NEXT_LABEL, RETAKE])('from read, returns to read with the error ($then) inline', (error) => {
    const next = captureReducer(model(confirming(null)), { type: 'confirmFailed', error })
    expect(next.state).toEqual(read(error))
    expect(next.state.status === 'read' && next.state.photo).toBe(PHOTO)
  })

  it('from editing, returns to editing with the draft intact and the error inline', () => {
    const next = captureReducer(model(confirming(DRAFT)), { type: 'confirmFailed', error: STAY })
    expect(next.state).toEqual(editing(DRAFT, STAY))
  })

  it('after a 409, Next label (reset) goes to idle', () => {
    expect(run(model(confirming()), { type: 'confirmFailed', error: NEXT_LABEL }, { type: 'reset' }).state).toEqual(idle)
  })

  it('outside confirming, changes nothing', () => {
    ignoredIn(allBut('confirming'), { type: 'confirmFailed', error: STAY })
  })
})

describe('postTapped', () => {
  it('moves check the Sheet to posting', () => {
    expect(captureReducer(model(checkSheet(DETAIL)), { type: 'postTapped' }).state).toEqual(posting)
  })

  it('outside check the Sheet, changes nothing', () => {
    ignoredIn(allBut('checkSheet'), { type: 'postTapped' })
  })
})

describe('while posting, its buttons are disabled', () => {
  it.each<CaptureAction>([{ type: 'postTapped' }, { type: 'reset' }])('$type changes nothing', (action) => {
    ignoredIn([posting], action)
  })
})

describe('postAnswered', () => {
  it('sent moves to saved', () => {
    expect(captureReducer(model(posting), { type: 'postAnswered', sheet: 'sent' }).state).toEqual(saved)
  })

  it.each(['failed', 'unknown'] as const)("%s returns to check the Sheet with the “couldn't confirm it either” line", (sheet) => {
    expect(captureReducer(model(posting), { type: 'postAnswered', sheet }).state).toEqual(checkSheet(POST_NOT_CONFIRMED))
  })

  it('outside posting, changes nothing', () => {
    ignoredIn(allBut('posting'), { type: 'postAnswered', sheet: 'sent' })
  })
})

describe('postFailed', () => {
  it('returns to check the Sheet with the message as the line', () => {
    expect(captureReducer(model(posting), { type: 'postFailed', errorMessage: DETAIL }).state).toEqual(checkSheet(DETAIL))
  })

  it('outside posting, changes nothing', () => {
    ignoredIn(allBut('posting'), { type: 'postFailed', errorMessage: DETAIL })
  })
})

describe('signedOut', () => {
  it.each(EVERY_STATE)('from $status, moves to signed out and keeps the count', (state) => {
    expect(captureReducer(model(state, 1), { type: 'signedOut' })).toEqual(model(signedOut, 1))
  })

  it('takes precedence over downtime and does not count as a failure', () => {
    expect(captureReducer(model(downtime, 2), { type: 'signedOut' })).toEqual(model(signedOut, 2))
  })
})

describe('reset (Retake, Next label, Take a new photo)', () => {
  it.each(allBut('signedOut', 'confirming', 'posting', 'uploading'))('from $status, moves to idle keeping the count', (state) => {
    expect(captureReducer(model(state, 2), { type: 'reset' })).toEqual(model(idle, 2))
  })

  it('while signed out or a request is in flight, changes nothing', () => {
    ignoredIn([signedOut, confirming(), posting, uploading], { type: 'reset' })
  })
})

it('never changes the model it is given', () => {
  const actions: CaptureAction[] = [
    { type: 'photoAttached', photo: PHOTO },
    { type: 'submitted' },
    { type: 'slowTimerFired' },
    { type: 'successfulResponse', id: ID, value_shown: VALUE },
    { type: 'successfulResponse', id: ID, value_shown: null },
    { type: 'failedResponse' },
    { type: 'uploadRejected', errorMessage: DETAIL },
    { type: 'timeout' },
    { type: 'tryAgain' },
    { type: 'editTapped' },
    { type: 'draftChanged', draft: DRAFT },
    { type: 'draftReset' },
    { type: 'confirmTapped' },
    { type: 'confirmAnswered', sheet: 'sent' },
    { type: 'confirmAnswered', sheet: 'failed' },
    { type: 'confirmFailed', error: STAY },
    { type: 'postTapped' },
    { type: 'postAnswered', sheet: 'sent' },
    { type: 'postAnswered', sheet: 'failed' },
    { type: 'postFailed', errorMessage: DETAIL },
    { type: 'signedOut' },
    { type: 'reset' },
  ]
  const states = [...EVERY_STATE, read(STAY), editing(DRAFT, STAY)]
  for (const state of states) {
    const copy = structuredClone({ ...state, photo: undefined })
    const start = Object.freeze(model(Object.freeze({ ...state }), 1))
    for (const action of actions) {
      // Frozen: an assignment to the model or its state throws in strict mode.
      expect(() => captureReducer(start, action), `${state.status} / ${action.type}`).not.toThrow()
    }
    expect({ ...start.state, photo: undefined }).toEqual(copy)
    expect(start.failureCount).toBe(1)
  }
})
