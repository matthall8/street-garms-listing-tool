import type { ComponentProps } from "react"

// The full-width action button: solid green for a screen's main action,
// outlined for the second. Its style lives here only (ADR-0008, D10), so
// callers pass behaviour, content and a variant, never a className.
type ButtonProps = Omit<ComponentProps<"button">, "className" | "type"> & {
    type: "button" | "submit"
    variant?: "primary" | "secondary"
}

const VARIANTS = {
    primary: "bg-brand-green",
    secondary: "border-2 border-white",
}

export function Button({ variant = "primary", ...props }: ButtonProps) {
    return (
        <button
            {...props}
            className={
                `w-full rounded-xl py-4 text-lg font-bold uppercase tracking-wide ${VARIANTS[variant]} ` +
                "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
            }
        />
    )
}
