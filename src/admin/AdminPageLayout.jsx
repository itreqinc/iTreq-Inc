import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { adminPageActionFloat } from './ui'

/** Matches AdminLayout sticky header clearance (`top-20`). */
const STICKY_TOP_CLASS = 'fixed top-20 right-4 z-30 flex flex-wrap items-center justify-end gap-2 sm:right-5'

/**
 * Page chrome: title/description with CTAs on the far right in normal flow.
 * After the header scrolls away, the same CTAs pin below the admin header.
 */
export function AdminPageLayout({ heading, actions = null, children }) {
  const slotRef = useRef(null)
  const clusterRef = useRef(null)
  const [stuck, setStuck] = useState(false)
  const [slotSize, setSlotSize] = useState({ width: 0, height: 0 })

  useLayoutEffect(() => {
    if (!actions || stuck) return
    const el = clusterRef.current
    if (!el) return
    setSlotSize({ width: el.offsetWidth, height: el.offsetHeight })
  }, [actions, stuck])

  useEffect(() => {
    if (!actions) return
    const el = slotRef.current
    if (!el) return

    const io = new IntersectionObserver(
      ([entry]) => {
        setStuck(!entry.isIntersecting)
      },
      {
        // Treat as left once the slot crosses under the sticky admin header.
        rootMargin: '-80px 0px 0px 0px',
        threshold: 0,
      },
    )
    io.observe(el)
    return () => io.disconnect()
  }, [actions])

  if (!actions) {
    return (
      <div className="space-y-6">
        <div>{heading}</div>
        {children}
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">{heading}</div>
        <div
          ref={slotRef}
          className="shrink-0"
          style={
            stuck
              ? { width: slotSize.width || undefined, height: slotSize.height || undefined }
              : undefined
          }
        >
          <div
            ref={clusterRef}
            className={stuck ? STICKY_TOP_CLASS : adminPageActionFloat}
          >
            {actions}
          </div>
        </div>
      </div>
      {children}
    </div>
  )
}
