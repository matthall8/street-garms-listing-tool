import { useEffect, useRef } from "react"

type PhotoProps = { file: File; alt: string }

export function Photo({ file, alt }: PhotoProps) {
    const ref = useRef<HTMLImageElement>(null)
    useEffect(() => {
        const url = URL.createObjectURL(file)
        if (ref.current) ref.current.src = url
        return () => URL.revokeObjectURL(url)
    }, [file])
    return <img ref={ref} alt={alt} />
}
