import type { ChangeEvent } from "react"
import { CameraIcon, ClockIcon, TagIcon, UprightIcon } from "./icons"
import type { CaptureState } from "../state"
import { Photo } from "./Photo"
import { Button } from "./Button"

type PhotoStepProps = {
    state: Extract<CaptureState, { status: "idle" | "preview" | "uploading" }>
    onPhotoAttached: (photo: File) => void
    onRetake: () => void
    onRead: () => void
}

export function PhotoStep({ state, onPhotoAttached, onRetake, onRead }: PhotoStepProps) {
    const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
        const file = event.currentTarget.files?.[0]
        // A cancelled picker can give an empty File: stay on idle.
        if (file && file.size > 0) {
            onPhotoAttached(file)
        }
    }

    return (
        <div className="flex flex-col gap-5">
            <h2 className="font-display text-5xl font-semibold uppercase leading-[0.85]">Photograph the label</h2>
            <p className="flex gap-3">
                <TagIcon className="mt-0.5 size-5 shrink-0 text-brand-green" />
                <span>
                    Find the small tag with <strong>“Art.”</strong> on it, where there is one.
                </span>
            </p>
            <p className="flex gap-3">
                <UprightIcon className="mt-0.5 size-5 shrink-0 text-brand-green" />
                <span>Keep the photo upright, with the label filling the frame.</span>
            </p>
            {state.status === "idle" && (
                // The whole box is the input's label, so a tap anywhere opens the camera.
                <label className="flex min-h-96 cursor-pointer flex-col items-center justify-center gap-4 rounded-2xl border-2 border-dashed border-brand-green bg-neutral-900 p-6 text-center focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-white">
                    <span className="flex size-28 items-center justify-center rounded-full bg-brand-green">
                        <CameraIcon className="size-12" />
                    </span>
                    <span className="text-xl font-bold uppercase tracking-wide">Open camera</span>
                    <span className="text-sm text-neutral-400">Tap anywhere in this box</span>
                    <input name="productImage" type="file" accept="image/*" className="sr-only" onChange={handleChange} />
                </label>
            )}
            {state.status === "preview" && (
                <>
                    <div className="relative overflow-hidden rounded-2xl bg-neutral-900">
                        <Photo file={state.photo} alt="Attached photo of the label" />
                        <button
                            type="button"
                            onClick={onRetake}
                            className="absolute bottom-3 left-3 flex items-center gap-2 rounded-full bg-black/80 px-4 py-2 font-bold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                        >
                            <CameraIcon className="size-4" />
                            Retake
                        </button>
                    </div>
                    <p>Check the label is upright, then read it.</p>
                    <Button type="button" onClick={onRead}>Read label</Button>
                </>
            )}
            {state.status === "uploading" && (
                <>
                    <div className="relative overflow-hidden rounded-2xl bg-neutral-900">
                        <Photo file={state.photo} alt="Attached photo of the label" />
                        <div className="absolute inset-0 bg-black/40" aria-hidden="true" />
                        <div className="absolute inset-x-3 top-3 h-1 animate-pulse rounded-full bg-brand-green" aria-hidden="true" />
                    </div>
                    <p role="status" className="flex gap-3">
                        {state.slow ? (
                            <>
                                <ClockIcon className="mt-0.5 size-5 shrink-0 text-amber-400" />
                                <span>Still reading, this one's taking longer</span>
                            </>
                        ) : (
                            "Reading the ART number…"
                        )}
                    </p>
                    <Button type="button" disabled>
                        <span className="flex items-center justify-center gap-3">
                            <span className="size-5 animate-spin rounded-full border-2 border-white/40 border-t-white" aria-hidden="true" />
                            Reading…
                        </span>
                    </Button>
                </>
            )}
        </div>
    )
}
