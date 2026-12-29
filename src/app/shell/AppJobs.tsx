import { useAppBootstrap } from './useAppBootstrap'

/** The app's opening jobs as a part of their own (AppBootstrap mounts it once). */
export function AppJobs() {
  useAppBootstrap()
  return null
}
