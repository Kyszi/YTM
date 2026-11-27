import { useLayoutEffect, useRef, useState } from 'react'

/**
 * One line of text. At rest it is clipped with a proper ellipsis (and scales with the window);
 * hovering or focusing it scrolls the full text sideways when it did not fit.
 */
export function Ticker({ text, className = '' }: { text: string; className?: string }): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const inner = useRef<HTMLSpanElement>(null)
  const [overflowing, setOverflowing] = useState(false)
  const [hover, setHover] = useState(false)
  const [shift, setShift] = useState(0)

  useLayoutEffect(() => {
    const el = box.current
    const span = inner.current
    if (!el || !span) return
    const measure = (): void => {
      // Measured on the single-copy span (the duplicate only exists while scrolling).
      const full = hover ? span.scrollWidth / 2 : span.scrollWidth
      setOverflowing(full > el.clientWidth + 2)
      setShift(full)
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [text, hover])

  const scrolling = hover && overflowing
  const seconds = Math.max(10, Math.round(text.length * 0.35))
  return (
    <div
      ref={box}
      className={`ticker ${scrolling ? 'scrolling' : 'resting'} ${className}`}
      title={text}
      onMouseEnter={() => setHover(true)}
      onMouseLeave={() => setHover(false)}
      style={{ ['--ticker-duration' as string]: `${seconds}s`, ['--ticker-shift' as string]: `-${shift}px` }}
    >
      <span ref={inner} className="ticker-inner">
        {text}
        {scrolling && <span aria-hidden="true">{` • ${text}`}</span>}
      </span>
    </div>
  )
}
