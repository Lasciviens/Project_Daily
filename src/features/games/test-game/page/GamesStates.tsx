import { LibraryBig, Plus, TriangleAlert } from 'lucide-react'
import { Button, EmptyState } from '../../../../shared/ui'
import { useTestGameStore } from '../testGameStore'
import type { TestGameLibrary } from '../useTestGameLibrary'
import { useTgAddGame } from '../components/tgAddGame'
import { errorText } from './errorText'

// The page's own messages: an empty library, a library that could not be read, a part whose code did not load.

export function LibraryEmpty() {
  const setSection = useTestGameStore(s => s.setSection)
  return (
    <EmptyState icon={<LibraryBig aria-hidden />} title="Your library is empty" description="Add a game by hand, or bring in your Steam and PlayStation libraries."
      action={(
        <span className="flex flex-wrap justify-center gap-2">
          <Button variant="primary" icon={<Plus />} tip="Add a game" onClick={() => useTgAddGame.getState().setOpen(true)}>Add</Button>
          <Button onClick={() => setSection('steam')}>Steam</Button>
          <Button onClick={() => setSection('playstation')}>PlayStation</Button>
        </span>
      )} />
  )
}

export function LibraryFailed({ lib }: { lib: Pick<TestGameLibrary, 'error' | 'refetch'> }) {
  return (
    <EmptyState icon={<TriangleAlert aria-hidden />} title="Couldn't load your library" description={errorText(lib.error)}
      action={<Button variant="primary" onClick={lib.refetch}>Try again</Button>} />
  )
}

/** Steam or PlayStation could not be read while the rest was: the page works, and says why those games are missing. */
export function ProviderFailed({ lib }: { lib: Pick<TestGameLibrary, 'providerError' | 'retryProviders'> }) {
  return (
    <div role="alert" data-tone="danger" className="tone-soft flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-row px-3 py-2 text-body text-fg">
      <TriangleAlert aria-hidden className="tone-text h-4 w-4 shrink-0" />
      <p className="min-w-0 flex-1 basis-[14rem] break-words"><b className="font-semibold">Your Steam or PlayStation games couldn't be loaded.</b> {errorText(lib.providerError)}</p>
      <Button size="sm" onClick={lib.retryProviders}>Try again</Button>
    </div>
  )
}

const reload = () => window.location.reload()

/** A screen's code didn't load (after the one reload lazyWithReload allows). */
export function ChunkFailed() {
  return (
    <EmptyState bordered icon={<TriangleAlert aria-hidden />} title="This part of the page couldn't be loaded"
      description="Check your connection, then reload to get the latest version of the app." action={<Button variant="primary" onClick={reload}>Reload</Button>} />
  )
}

/** The same for a popup's code: it floats, since a card in the page would land below what is on screen and the tap would seem to do nothing. */
export function ChunkFailedDialog() {
  return (
    <div role="alert" className="card fixed inset-x-4 bottom-[calc(var(--app-tabbar-h)+env(safe-area-inset-bottom)+8px)] z-toast mx-auto flex max-w-md flex-wrap items-center gap-3 p-4 shadow-menu md:bottom-[max(1.5rem,env(safe-area-inset-bottom))]">
      <TriangleAlert aria-hidden className="h-5 w-5 shrink-0 text-danger" />
      <p className="min-w-0 flex-1 text-body text-fg">This window couldn't be loaded. Check your connection, then reload to get the latest version.</p>
      <Button variant="primary" onClick={reload}>Reload</Button>
    </div>
  )
}
