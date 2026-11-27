import type { ReactNode } from "react"
import { Button } from "./Button"

// A button on a message screen. `busy` (main button only) shows a spinner and
// disables it while its request is in flight; `disabled` greys out the other.
export type MessageAction = {
    label: string
    onClick: () => void
    busy?: boolean
    disabled?: boolean
}

type MessageScreenProps = {
    // Red for failures, amber for "needs a look", green for saved.
    tone: "error" | "warning" | "success"
    badge: string
    icon: ReactNode
    heading: string
    body: ReactNode
    // Optional extra under the body: the "Your photo is kept" card.
    children?: ReactNode
    primaryAction: MessageAction
    secondaryAction?: MessageAction
}

// Each tone's colours: the badge, and the icon circle's ring and icon.
const TONES = {
    error: { badge: "bg-red-400 text-black", circle: "border-red-400 text-red-400" },
    warning: { badge: "bg-amber-400 text-black", circle: "border-amber-400 text-amber-400" },
    success: { badge: "bg-brand-green text-white", circle: "border-brand-green text-brand-green" },
}

export function MessageScreen({ tone, badge, icon, heading, body, children, primaryAction, secondaryAction }: MessageScreenProps) {
    return (
        <div className="flex flex-col gap-5">
            <p className={`self-start rounded-md px-3 py-1 text-sm font-bold uppercase tracking-wide ${TONES[tone].badge}`}>
                {badge}
            </p>
            <span
                className={`flex size-24 items-center justify-center rounded-full border-2 bg-neutral-900 ${TONES[tone].circle}`}
                aria-hidden="true"
            >
                {icon}
            </span>
            <h2 className="font-display text-5xl font-semibold uppercase leading-[0.85]">{heading}</h2>
            <div className="flex flex-col gap-3">{body}</div>
            {children}
            <div className="mt-auto flex gap-3">
                {secondaryAction && (
                    <div className="w-1/3">
                        <Button
                            type="button"
                            variant="secondary"
                            onClick={secondaryAction.onClick}
                            disabled={secondaryAction.disabled}
                        >
                            {secondaryAction.label}
                        </Button>
                    </div>
                )}
                <div className="flex-1">
                    <Button
                        type="button"
                        onClick={primaryAction.onClick}
                        disabled={primaryAction.busy || primaryAction.disabled}
                    >
                        {primaryAction.busy ? (
                            <span className="flex items-center justify-center gap-3">
                                <span
                                    className="size-5 animate-spin rounded-full border-2 border-white/40 border-t-white"
                                    aria-hidden="true"
                                />
                                {primaryAction.label}
                            </span>
                        ) : (
                            primaryAction.label
                        )}
                    </Button>
                </div>
            </div>
        </div>
    )
}