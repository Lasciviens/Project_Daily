import { cx } from '../../../shared/ui'

/**
 * One muted line that says where a screen's data comes from and under which licence. The open-data licences ask for
 * both, and for a link to the licence (MET Norway: CC BY 4.0; Entur: NLOD).
 */
export function DataCredit({ credit, className }: { credit: { what: string; source: string; licence: string; href: string }; className?: string }) {
  return (
    <p className={cx('text-micro text-fg-faint', className)}>
      {credit.what}: {credit.source} · <a href={credit.href} target="_blank" rel="noopener noreferrer" className="underline">{credit.licence}</a>
    </p>
  )
}
