import { useEffect, useRef } from "react"

type PhotoProps = {
    file: File
    alt: string
    // full: fills its box's width (preview, reading); thumbnail: a small square.
    size?: "full" | "thumbnail"
}

const SIZES = {
    full: "block h-auto w-full",
    thumbnail: "size-16 shrink-0 rounded-md object-cover",
}

export function Photo({ file, alt, size = "full" }: PhotoProps) {
    const ref = useRef<HTMLImageElement>(null)
    useEffect(() => {
        const url = URL.createObjectURL(file)
        if (ref.current) ref.current.src = url
        return () => URL.revokeObjectURL(url)
    }, [file])
    return <img ref={ref} alt={alt} className={SIZES[size]} />
}
