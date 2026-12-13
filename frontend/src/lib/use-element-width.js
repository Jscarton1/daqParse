import { useEffect, useRef, useState } from "react"

// The current width (in pixels) of an element, kept up to date as the window
// resizes. Charts use it to draw at their real size so text never stretches.
//
//   const [ref, width] = useElementWidth()
//   <div ref={ref}>{width > 0 && <svg width={width} … />}</div>
export function useElementWidth() {
  const ref = useRef(null)
  const [width, setWidth] = useState(0)

  useEffect(() => {
    const element = ref.current
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.floor(entry.contentRect.width)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  return [ref, width]
}
