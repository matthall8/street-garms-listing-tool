import { useReducer } from "react"
import { CONFIRM_TIMEOUT_MS, confirmItem, postToSheet } from "./api/confirm"
import { READ_SLOW_MS, UPLOAD_TIMEOUT_MS, uploadPhoto } from "./api/upload"
import { ConfirmStep } from "./screens/ConfirmStep"
import { MessageStep } from "./screens/MessageStep"
import { PhotoStep } from "./screens/PhotoStep"
import { captureReducer, initialCapture } from "./state"

export function Capture() {
    const [model, dispatch] = useReducer(captureReducer, initialCapture)

    // Post to Sheet (from check the Sheet).
    const startPost = async () => {
        const action = { type: "postTapped" } as const
        // Ask the reducer first: if it refuses (not on check the Sheet, or already posting), send nothing.
        const next = captureReducer(model, action)
        if (next === model || next.state.status !== "posting") {
            return
        }
        // No body: the server appends the final value it stored at the confirm.
        const { id } = next.state
        dispatch(action)
        const controller = new AbortController()
        const abortTimer = setTimeout(() => controller.abort(), CONFIRM_TIMEOUT_MS)
        try {
            dispatch(await postToSheet(id, controller.signal))
        } finally {
            clearTimeout(abortTimer)
        }
    }

    // Read label (from preview) and Try again (from failed or timed out).
    const startRead = async (action: { type: "submitted" } | { type: "tryAgain" }) => {
        // Ask the reducer first: if it refuses, send nothing.
        const next = captureReducer(model, action)
        if (next === model || next.state.status !== "uploading") {
            return
        }
        // The photo is the one the reducer kept: Try again re-sends the same File.
        const photo = next.state.photo
        dispatch(action)
        const controller = new AbortController()
        const abortTimer = setTimeout(() => controller.abort(), UPLOAD_TIMEOUT_MS)
        const slowTimer = setTimeout(() => dispatch({ type: "slowTimerFired" }), READ_SLOW_MS)
        try {
            dispatch(await uploadPhoto(photo, controller.signal))
        } finally {
            clearTimeout(abortTimer)
            clearTimeout(slowTimer)
        }
    }

    // Confirm (from read or editing).
    const startConfirm = async () => {
        const action = { type: "confirmTapped" } as const
        // Ask the reducer first: if it refuses (a 409 or 404 shown), send nothing.
        const next = captureReducer(model, action)
        if (next === model || next.state.status !== "confirming") {
            return
        }
        // The value as entered, or the value shown when Edit wasn't used.
        const { id, draft, value_shown } = next.state
        const finalValue = draft ?? value_shown
        dispatch(action)
        const controller = new AbortController()
        const abortTimer = setTimeout(() => controller.abort(), CONFIRM_TIMEOUT_MS)
        try {
            dispatch(await confirmItem(id, finalValue, controller.signal))
        } finally {
            clearTimeout(abortTimer)
        }
    }

    switch (model.state.status) {
        case "idle":
        case "preview":
        case "uploading":
            return (
                <PhotoStep
                    state={model.state}
                    onPhotoAttached={(photo) => dispatch({ type: "photoAttached", photo })}
                    onRetake={() => dispatch({ type: "reset" })}
                    onRead={() => startRead({ type: "submitted" })}
                />
            )
        case "read":
        case "editing":
        case "confirming":
            return (
                <ConfirmStep
                    state={model.state}
                    onEdit={() => dispatch({ type: "editTapped" })}
                    onDraftChange={(draft) => dispatch({ type: "draftChanged", draft })}
                    onDraftReset={() => dispatch({ type: "draftReset" })}
                    onReset={() => dispatch({ type: "reset" })}
                    onConfirm={startConfirm}
                />
            )
        case "empty":
        case "timedOut":
        case "failed":
        case "unsupported":
        case "downtime":
        case "saved":
        case "checkSheet":
        case "posting":
        case "signedOut":
            return (
                <MessageStep
                    state={model.state}
                    onReset={() => dispatch({ type: "reset" })}
                    onTryAgain={() => startRead({ type: "tryAgain" })}
                    onPost={startPost}
                    onReload={() => window.location.reload()}
                />
            )
        default: {
            const unhandled: never = model.state
            throw new Error(`Unhandled state: ${JSON.stringify(unhandled)}`)
        }
    }
}
