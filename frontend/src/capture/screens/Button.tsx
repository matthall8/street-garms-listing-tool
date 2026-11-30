import type { ComponentProps } from "react"

// The full-width action button: solid green for a screen's main action,
// outlined for the second. Its style lives here only (ADR-0008, D10), so
// callers pass behaviour, content and a variant, never a className.
type ButtonProps = Omit<ComponentProps<"button">, "className" | "type"> & {
    type: "button" | "submit"
    variant?: "primary" | "secondary"
    // While its request is in flight: a spinner before the label, and disabled.
    busy?: boolean
}

const VARIANTS = {
    primary: "bg-brand-green",
    secondary: "border-2 border-white",
}

export function Button({ variant = "primary", busy = false, disabled, children, ...props }: ButtonProps) {
    return (
        <button
            {...props}
            disabled={busy || disabled}
            className={
                `w-full rounded-xl py-4 text-lg font-bold uppercase tracking-wide ${VARIANTS[variant]} ` +
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white" +
                // Disabled looks it, but a busy button stays solid beside its spinner.
                (busy ? "" : " disabled:opacity-50")
            }
        >
            {busy ? (
                <span className="flex items-center justify-center gap-3">
                    <span
                        className="size-5 animate-spin rounded-full border-2 border-white/40 border-t-white"
                        aria-hidden="true"
                    />
                    {children}
                </span>
            ) : (
                children
            )}
        </button>
    )
}
