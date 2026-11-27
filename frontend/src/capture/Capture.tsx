import { useReducer } from "react"
import { PhotoStep } from "./screens/PhotoStep"
import { MessageStep } from "./screens/MessageStep"
import { captureReducer, initialCapture } from "./state"
import { READ_SLOW_MS, UPLOAD_TIMEOUT_MS, uploadPhoto } from "./api/upload"

export function Capture() {
    const [model, dispatch] = useReducer(captureReducer, initialCapture)
    // until ConfirmStep: Post to Sheet
    const startPost = () => {}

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
            return <p>{model.state.status}</p>   // until ConfirmStep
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
