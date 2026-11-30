import type { components } from "../api-schema";

export type ItemCreated = components['schemas']["ItemCreated"]
export type SheetOutcome = components['schemas']["SheetOutcome"]["sheet"]

// The check-the-Sheet screen's added line after a Post to Sheet that came back
// `failed`.
export const POST_NOT_CONFIRMED = "Post to Sheet couldn't confirm it either."

type ItemId = ItemCreated["id"]
type ValueShown = NonNullable<ItemCreated["value_shown"]>

export type ConfirmError = { errorMessage: string; then: "stay" | "nextLabel" | "retake" }

export type CaptureState =
  | { status: "idle" }
  | { status: "preview"; photo: File }
  | { status: "uploading"; photo: File; slow: boolean }
  | { status: "read"; id: ItemId; value_shown: ValueShown; photo: File; error: ConfirmError | null }
  | { status: "editing"; id: ItemId; value_shown: ValueShown; photo: File; draft: string; error: ConfirmError | null }
  | { status: "confirming"; id: ItemId; value_shown: ValueShown; photo: File; draft: string | null }
  | { status: "empty" }
  | { status: "timedOut"; photo: File }
  | { status: "failed"; photo: File }
  | { status: "unsupported"; errorMessage: string }
  | { status: "downtime"; errorMessage: string | null }
  | { status: "saved"; final_value: string }
  | { status: "checkSheet"; id: ItemId; final_value: string; errorMessage: string | null }
  | { status: "posting"; id: ItemId; final_value: string }
  | { status: "signedOut" }

export type CaptureAction =
  | { type: "submitted" }
  | { type: "photoAttached"; photo: File }
  | { type: "slowTimerFired" }
  | { type: "successfulResponse"; id: ItemCreated["id"]; value_shown: ItemCreated["value_shown"] }
  | { type: "failedResponse" }
  | { type: "uploadRejected"; errorMessage: string }
  | { type: "timeout" }
  | { type: "tryAgain" }
  | { type: "editTapped" }
  | { type: "draftChanged"; draft: string }
  | { type: "draftReset" }
  | { type: "confirmTapped" }
  | { type: "confirmAnswered"; sheet: SheetOutcome }
  | { type: "confirmFailed"; error: ConfirmError }
  | { type: "postTapped" }
  | { type: "postAnswered"; sheet: SheetOutcome }
  | { type: "postFailed"; errorMessage: string }
  | { type: "signedOut" }
  | { type: "reset" }

export type CaptureModel = {
    state: CaptureState
    failureCount: number 
}

export const initialCapture: CaptureModel = {
    state: { status:"idle" },
    failureCount: 0 
}

export function captureReducer(model: CaptureModel, action: CaptureAction): CaptureModel {
  switch (action.type) {
    case 'photoAttached':
        if(model.state.status !== "idle") {
            return model
        }
        return { state: {status: "preview", photo: action.photo}, failureCount: model.failureCount}
    case 'submitted':
        if(model.state.status !== "preview") {
            return model
        }
        return {...model, state: {status: "uploading", photo: model.state.photo, slow: false }}
    case 'slowTimerFired':
        if(model.state.status !== "uploading") {
            return model
        }
        return { ...model, state: { ...model.state, slow: true } }
    case 'successfulResponse':
        if(model.state.status !== 'uploading') {
            return model
        }
        if(action.value_shown === null) {
            return { state: { status: "empty" }, failureCount: 0 }
        }
        return {
                state: { status: "read", id: action.id, value_shown: action.value_shown, photo:model.state.photo, error:null },
                failureCount: 0,
        }
    case 'failedResponse': {
        if(model.state.status !== "uploading") {
            return model
        }
        const updatedFailureCount = model.failureCount + 1
        if(updatedFailureCount >= 2) {
            return {
                state: {status: "downtime", errorMessage: null}, failureCount: updatedFailureCount
            }
        }
        return {
            state: {status: "failed", photo: model.state.photo },
            failureCount: updatedFailureCount
        }
    }
    case 'uploadRejected': {
        if(model.state.status !== "uploading") {
            return model
        }
        const updatedFailureCount = model.failureCount + 1
        if(updatedFailureCount >= 2) {
            return {
                state: {status: "downtime", errorMessage: action.errorMessage}, failureCount: updatedFailureCount
            }
        }
        return {
            state: {status: "unsupported", errorMessage: action.errorMessage},
            failureCount: updatedFailureCount
        }
    }
    case 'timeout': {
        if(model.state.status !== "uploading") {
            return model
        }
        const updatedFailureCount = model.failureCount + 1
        if(updatedFailureCount >= 2) {
            return {
                state: {status: "downtime", errorMessage: null}, failureCount: updatedFailureCount
            }
        }
        return {
            state: {status: "timedOut", photo: model.state.photo },
            failureCount: updatedFailureCount
        }
    }
    case 'tryAgain': 
        if(model.state.status !== "failed" && model.state.status !== "timedOut") {
            return model
        }
        return {...model, state: {status: "uploading", photo: model.state.photo, slow: false }}

    case 'editTapped':
        // A 409 or 404 leaves only Next label or Retake: nothing left to edit.
        if(model.state.status !== "read" || (model.state.error !== null && model.state.error.then !== "stay")) {
            return model
        }
        // The input starts as the value shown; the error stays visible while editing.
        return {...model, state: {...model.state, status: "editing", draft: model.state.value_shown }}
    case 'draftChanged':
        if(model.state.status !== "editing") {
            return model
        }
        // Kept exactly as typed: no trimming or uppercasing.
        return {...model, state: {...model.state, draft: action.draft }}
    case 'draftReset':
        if(model.state.status !== "editing") {
            return model
        }
        return {...model, state: {...model.state, draft: model.state.value_shown }}
    case 'confirmTapped': {
        if(model.state.status !== "read" && model.state.status !== "editing") {
            return model
        }
        if(model.state.error !== null && model.state.error.then !== "stay") {
            return model
        }
        const { id, value_shown, photo } = model.state
        // draft is null from read: the final value is then the value shown.
        const draft = model.state.status === "editing" ? model.state.draft : null
        return {...model, state: {status: "confirming", id, value_shown, photo, draft }}
    }
    case 'confirmAnswered': {
        if(model.state.status !== "confirming") {
            return model
        }
        const { id, value_shown, draft } = model.state
        const final_value = draft ?? value_shown
        if(action.sheet === "sent") {
            return {...model, state: {status: "saved", final_value }}
        }
        // `failed` or `unknown`: saved, but not known to be in the Sheet (D7 step 3).
        return {...model, state: {status: "checkSheet", id, final_value, errorMessage: null }}
    }
    case 'confirmFailed': {
        if(model.state.status !== "confirming") {
            return model
        }
        // Back to the screen the confirm came from, the draft intact, with the message inline.
        const { id, value_shown, photo, draft } = model.state
        if(draft === null) {
            return {...model, state: {status: "read", id, value_shown, photo, error: action.error }}
        }
        return {...model, state: {status: "editing", id, value_shown, photo, draft, error: action.error }}
    }
    case 'postTapped':
        if(model.state.status !== "checkSheet") {
            return model
        }
        return {...model, state: {status: "posting", id: model.state.id, final_value: model.state.final_value }}
    case 'postAnswered': {
        if(model.state.status !== "posting") {
            return model
        }
        const { id, final_value } = model.state
        if(action.sheet === "sent") {
            return {...model, state: {status: "saved", final_value }}
        }
        return {...model, state: {status: "checkSheet", id, final_value, errorMessage: POST_NOT_CONFIRMED }}
    }
    case 'postFailed':
        // 404, 409, 502, a network error or the 30 s limit: the server's detail or the fallback.
        if(model.state.status !== "posting") {
            return model
        }
        return {...model, state: {status: "checkSheet", id: model.state.id, final_value: model.state.final_value, errorMessage: action.errorMessage }}
    case 'signedOut':
        return {...model, state: {status: "signedOut" }}
    case 'reset': {
        const deniedStatuses = ['signedOut', "confirming", "posting", "uploading"]
        if(deniedStatuses.includes(model.state.status)) {
            return model
        }
        return {
            state: {status: "idle" },
            failureCount: model.failureCount
        }
        }
    default: {
        const unhandled: never = action
        throw new Error(`Unhandled action: ${JSON.stringify(unhandled)}`)
    }
  }
}