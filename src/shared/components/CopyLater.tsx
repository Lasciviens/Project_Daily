import { Suspense, type ComponentProps } from 'react'
import { lazyPart } from '../utils/lazyPage'

const Part = lazyPart('copy-button', () => import('./CopyButton').then(m => m.CopyButton))

/** `CopyButton` for what is part of a page's first download (a failure's notice, a folded card): its code comes when it is
 *  drawn, not with every page that could show one. Its room is kept until then. */
export function CopyLater(props: ComponentProps<typeof Part>) {
  return <Suspense fallback={<span aria-hidden className={props.label ? 'inline-block h-11 w-11' : 'inline-block h-9 w-20'} />}><Part {...props} /></Suspense>
}
