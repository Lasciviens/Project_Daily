import { ModalShell, useDirty, useFormProblem, useGuardedClose } from '../../../../shared/modals'
import { Button, FormFooter } from '../../../../shared/ui'
import { RecordBody } from './RecordBody'
import { usePurchaseEdit } from './usePurchaseEdit'
import { useShopRecord } from './useShopRecord'
import type { ReceiptFill, ReceiptRead } from '../../../ai/claude/featureRules'
import type { ShopItem } from '../../types'

/**
 * Just bought — the one body in mode bought: the thing's Purchase editor, opened (where and how it was bought, Arrived, the
 * return and complaint days with their reasons, an extra warranty, the receipt), and Find picture. This frame is the popup and
 * its Later / Save; Save writes what Just bought always wrote (`purchaseWrite` → `savePurchase`, "Purchase saved · Undo").
 */
export function JustBought({ item, live, bought, receipt, onClose }: { item: ShopItem; /** The row as it is now (the form is seeded once from `item`). */ live: ShopItem; bought: boolean; receipt?: { fill: ReceiptFill; read: ReceiptRead }; onClose: () => void }) {
  const r = useShopRecord(live, undefined, onClose)
  const p = usePurchaseEdit(item, receipt)
  const gone = !bought
  // What a handed-over receipt filled in was not typed here: only the owner's own changes are asked about.
  const close = useGuardedClose(useDirty(p.form) && !gone && !p.saving, onClose)
  const problem = useFormProblem(p.problem)
  const save = () => { if (!gone && problem.check()) p.submit(onClose) }
  return (
    <ModalShell onClose={close} onSubmit={save} title="Just bought" subtitle={item.title} size="md" compact dismissible={!p.saving}
      footer={
        <FormFooter small onCancel={close} cancelLabel={gone ? 'Close' : 'Later'} busy={p.saving} problem={problem.shown}>
          {!gone && <Button variant="primary" size="sm" onClick={save} loading={p.saving}>Save</Button>}
        </FormFooter>
      }>
      <RecordBody mode="bought" r={r} p={p} bought={bought} fromReceipt={!!receipt} />
    </ModalShell>
  )
}
