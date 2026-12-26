import { useState } from 'react'
import { Gift } from 'lucide-react'
import { Button } from '../../../shared/ui'
import { ownEnter } from '../../../shared/modals/ownEnter'
import { useHoldUnsaved } from '../../../shared/modals/unsavedRows'
import { useCreateShopItem } from '../../shop/hooks/useShop'
import { giftPrefix } from '../dateDraft'

const TITLE_MAX = 200

/**
 * A gift idea for the person or the day, sent to Shop's wishlist in one tap through the wishlist's own add ("Gift for Ola
 * Nordmann: a book added to the wishlist · Undo"). The two are tied by the wish's title only.
 */
export function GiftIdea({ name }: { name: string }) {
  const prefix = giftPrefix(name)
  const [title, setTitle] = useState(prefix)
  const add = useCreateShopItem()
  const idea = title.trim()
  const typed = idea !== '' && idea !== prefix.trim()
  useHoldUnsaved(typed)

  function send() {
    if (!typed || add.isPending) return
    add.mutate({ input: { title: idea, list: 'wishlist' } }, { onSuccess: () => setTitle(prefix) })
  }

  return (
    <div {...ownEnter(send)} className="flex flex-col gap-1">
      <label htmlFor="gift-idea" className="field-label">Gift idea</label>
      <div className="flex items-center gap-2">
        <input id="gift-idea" value={title} onChange={e => setTitle(e.target.value)} maxLength={TITLE_MAX} className="input min-w-0 flex-1" />
        <Button variant="secondary" icon={<Gift />} disabled={!typed} loading={add.isPending} onClick={send} tip="Wishlist — add it to Shop's wishlist">Wishlist</Button>
      </div>
    </div>
  )
}
