import { adminPageActionFloat } from './ui'

/**
 * Page chrome: title/description on the left, CTA cluster on the far right in
 * normal flow, then sticky below the admin header for the full page height.
 */
export function AdminPageLayout({ heading, actions = null, children }) {
  if (!actions) {
    return (
      <div className="space-y-6">
        <div>{heading}</div>
        {children}
      </div>
    )
  }

  return (
    <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-x-3 gap-y-6">
      <div className="min-w-0">{heading}</div>
      <div className={`${adminPageActionFloat} row-span-full`}>{actions}</div>
      <div className="col-start-1 min-w-0 space-y-6">{children}</div>
    </div>
  )
}
