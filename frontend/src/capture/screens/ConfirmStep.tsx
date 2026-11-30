import { useState } from "react"
import type { CaptureState } from "../state"
import { Button } from "./Button"
import { CameraIcon, ZoomIcon } from "./icons"
import { Photo } from "./Photo"

type ConfirmStepProps = {
    state: Extract<CaptureState, { status: "read" | "editing" | "confirming" }>
    onEdit: () => void
    onConfirm: () => void
    onDraftChange: (draft: string) => void
    onDraftReset: () => void
    onReset: () => void
}

const FOCUS_RING = "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
// Shared by the read-only value and the edit input, so tapping Edit changes
// nothing but whether the text can be typed in.
const VALUE_BOX =
    "w-full break-all rounded-xl border-2 border-neutral-700 bg-neutral-900 px-4 py-3 font-mono text-3xl tracking-[0.3em]"
const LABEL_ID = "art-number-label"

export function ConfirmStep({ state, onEdit, onConfirm, onDraftChange, onDraftReset, onReset }: ConfirmStepProps) {
    const confirming = state.status === "confirming"
    const [zoomed, setZoomed] = useState(false)
    const error = confirming ? null : state.error
    // A 409 (Next label) or a 404 (Retake) leaves one way out, and it's the only button.
    const oneWayOut = error !== null && error.then !== "stay"
    // Typing is possible only while editing and a confirm can still be sent.
    const typing = state.status === "editing" && !oneWayOut
    // What the value box shows when it isn't being typed in: the value being
    // sent or last sent (the draft, or the value shown when there's none).
    const shown = state.status === "read" ? state.value_shown : (state.draft ?? state.value_shown)
    const fromEditing = state.status === "editing" || (state.status === "confirming" && state.draft !== null)

    return (
        <div className="flex flex-col gap-5">
            {!oneWayOut && (
                <button
                    type="button"
                    onClick={onReset}
                    disabled={confirming}
                    className={`flex items-center gap-2 self-end font-bold underline underline-offset-4 disabled:opacity-50 ${FOCUS_RING}`}
                >
                    <CameraIcon className="size-4" />
                    Retake
                </button>
            )}
            <button
                type="button"
                onClick={() => setZoomed(true)}
                className={`relative overflow-hidden rounded-2xl ${FOCUS_RING}`}
            >
                <Photo file={state.photo} alt="Attached photo of the label" size="strip" />
                <span className="absolute bottom-3 right-3 flex items-center gap-2 rounded-full bg-black/80 px-3 py-1.5 text-sm font-bold">
                    <ZoomIcon className="size-4" />
                    Tap to zoom
                </span>
            </button>
            {/* Beside the strip, not inside it: a tap here must not reach the strip's button. */}
            {zoomed && (
                <button
                    type="button"
                    onClick={() => setZoomed(false)}
                    className="fixed inset-0 z-10 flex items-center justify-center bg-black"
                >
                    <Photo file={state.photo} alt="Attached photo of the label, zoomed" />
                </button>
            )}
            <div className="flex flex-col gap-2">
                <p id={LABEL_ID} className="text-sm font-bold uppercase tracking-widest text-neutral-400">
                    ART number
                </p>
                {!typing && (
                    <p className={VALUE_BOX}>
                        {shown}
                    </p>
                )}
                {typing && (
                    // Sent exactly as typed: nothing on the phone may change it either.
                    <input
                        value={state.draft}
                        onChange={(event) => onDraftChange(event.currentTarget.value)}
                        autoFocus
                        autoComplete="off"
                        autoCorrect="off"
                        autoCapitalize="off"
                        spellCheck={false}
                        aria-labelledby={LABEL_ID}
                        className={`${VALUE_BOX} ${FOCUS_RING}`}
                    />
                )}
                {typing && (
                    <p className="text-sm text-neutral-400">Type it exactly as printed after “Art.”</p>
                )}
            </div>
            {error !== null && (
                <p role="alert" className="text-red-400">
                    {error.errorMessage}
                </p>
            )}
            {oneWayOut ? (
                <Button type="button" onClick={onReset}>
                    {error.then === "nextLabel" ? "Next label" : "Retake"}
                </Button>
            ) : (
                <div className="flex gap-3">
                    <div className="w-1/3">
                        <Button
                            type="button"
                            variant="secondary"
                            onClick={fromEditing ? onDraftReset : onEdit}
                            disabled={confirming}
                        >
                            {fromEditing ? "Reset" : "Edit"}
                        </Button>
                    </div>
                    <div className="flex-1">
                        <Button type="button" onClick={onConfirm} busy={confirming}>
                            {confirming ? "Saving…" : "Confirm"}
                        </Button>
                    </div>
                </div>
            )}
        </div>
    )
}
