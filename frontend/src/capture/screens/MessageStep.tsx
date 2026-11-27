import type { CaptureState } from "../state"
import { AlertIcon, NoNumberIcon, SavedIcon, SheetIcon, SignInIcon, UnsupportedIcon } from "./icons"
import { MessageScreen } from "./MessageScreen"
import { Photo } from "./Photo"

type MessageStepProps = {
    state: Extract<
        CaptureState,
        {
            status:
                | "failed"
                | "timedOut"
                | "unsupported"
                | "empty"
                | "downtime"
                | "saved"
                | "checkSheet"
                | "posting"
                | "signedOut"
        }
    >
    // Retake, Take a new photo and Next label: all back to idle.
    onReset: () => void
    onTryAgain: () => void
    onPost: () => void
    onReload: () => void
}

const ICON = "size-10"
const AGAIN = "Try again with the same photo, or retake it."

// Failed and timed out keep the photo, so Try again needs no new one.
function PhotoKept({ photo }: { photo: File }) {
    return (
        <div className="flex items-center gap-4 rounded-xl border border-neutral-700 bg-neutral-900 p-3">
            <Photo file={photo} alt="The photo that will be sent again" size="thumbnail" />
            <p className="text-sm">Your photo is kept. Trying again doesn’t need a new one.</p>
        </div>
    )
}

export function MessageStep({ state, onReset, onTryAgain, onPost, onReload }: MessageStepProps) {
    switch (state.status) {
        case "failed":
        case "timedOut":
            return (
                <MessageScreen
                    tone="error"
                    badge="Read failed"
                    icon={<AlertIcon className={ICON} />}
                    heading="Couldn’t read it"
                    body={
                        state.status === "timedOut"
                            ? `The read took too long. ${AGAIN}`
                            : `Something went wrong while reading the label. ${AGAIN}`
                    }
                    primaryAction={{ label: "Try again", onClick: onTryAgain }}
                    secondaryAction={{ label: "Retake", onClick: onReset }}
                >
                    <PhotoKept photo={state.photo} />
                </MessageScreen>
            )
        case "unsupported":
            return (
                <MessageScreen
                    tone="error"
                    badge="Unsupported photo"
                    icon={<UnsupportedIcon className={ICON} />}
                    heading="Can’t use this photo"
                    body={state.errorMessage}
                    primaryAction={{ label: "Take a new photo", onClick: onReset }}
                />
            )
        case "empty":
            // Must not say no number exists: offer a retake (ADR-0007, Scope and storage).
            return (
                <MessageScreen
                    tone="warning"
                    badge="No number read"
                    icon={<NoNumberIcon className={ICON} />}
                    heading="No number from this photo"
                    body={
                        "The reader didn’t get an ART number from this photo. Retake it upright, with the " +
                        "label filling the frame. If the label shows an ART number, you can type it into " +
                        "the Sheet instead and add it to the hand log."
                    }
                    primaryAction={{ label: "Take a new photo", onClick: onReset }}
                />
            )
        case "downtime":
            // No Try again: once typed into the Sheet, a later read and confirm would add a duplicate row.
            return (
                <MessageScreen
                    tone="error"
                    badge="Read failed again"
                    icon={<AlertIcon className={ICON} />}
                    heading="Type this one in"
                    body={
                        <>
                            <p>
                                The reader has failed twice in a row. Type this ART number into the Sheet and
                                note it in the downtime log, not the hand log. Then carry on with the next label.
                            </p>
                            {state.errorMessage !== null && <p>{state.errorMessage}</p>}
                        </>
                    }
                    primaryAction={{ label: "Next label", onClick: onReset }}
                />
            )
        case "saved":
            return (
                <MessageScreen
                    tone="success"
                    badge="Saved"
                    icon={<SavedIcon className={ICON} />}
                    heading="In the Sheet"
                    body={
                        <p>
                            <strong>{state.final_value}</strong> was added to the Sheet.
                        </p>
                    }
                    primaryAction={{ label: "Next label", onClick: onReset }}
                />
            )
        case "checkSheet":
        case "posting": {
            const posting = state.status === "posting"
            return (
                <MessageScreen
                    tone="warning"
                    badge="Check the Sheet"
                    icon={<SheetIcon className={ICON} />}
                    heading="Check the Sheet"
                    body={
                        <>
                            <p>
                                Saved, but we couldn’t confirm it reached the Sheet. Check the Sheet. If it
                                isn’t there, tap Post to Sheet.
                            </p>
                            <p>
                                Look for <strong>{state.final_value}</strong>.
                            </p>
                            {state.status === "checkSheet" && state.errorMessage !== null && (
                                <p>{state.errorMessage}</p>
                            )}
                        </>
                    }
                    primaryAction={
                        posting
                            ? { label: "Posting…", onClick: onPost, busy: true }
                            : { label: "Post to Sheet", onClick: onPost }
                    }
                    secondaryAction={{ label: "Next label", onClick: onReset, disabled: posting }}
                />
            )
        }
        case "signedOut":
            return (
                <MessageScreen
                    tone="warning"
                    badge="Signed out"
                    icon={<SignInIcon className={ICON} />}
                    heading="Sign in again"
                    body={
                        "Your sign-in has expired. Reload the page to sign in again. Anything not yet " +
                        "confirmed needs a new photo."
                    }
                    primaryAction={{ label: "Reload", onClick: onReload }}
                />
            )
        default: {
            const unhandled: never = state
            throw new Error(`Unhandled state: ${JSON.stringify(unhandled)}`)
        }
    }
}
