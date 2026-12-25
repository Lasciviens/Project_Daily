import { useMutationState } from '@tanstack/react-query'

/**
 * Whether the last tap on this one thing is still not stored: with `.is-unsaved` its mark goes a shade lighter, but only
 * when it takes long (a train, no connection), never on a normal save (THEME §7).
 */
export function useUnsaved<V>(actions: readonly string[], mine: (variables: V) => boolean): boolean {
  return useMutationState({
    filters: { status: 'pending', predicate: m => actions.includes(String(m.options.mutationKey?.[0])) && mine(m.state.variables as V) },
    select: () => true,
  }).length > 0
}
