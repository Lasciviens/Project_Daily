import { BookCheck, BookOpen, Clapperboard, Dumbbell, Flag, Footprints, Gamepad2, Moon, Route, Scale, Tv, type LucideIcon } from 'lucide-react'
import type { GoalKind } from './goalRules'

export const GOAL_ICON: Record<GoalKind, LucideIcon> = {
  books: BookCheck, reading: BookOpen, workouts: Dumbbell, films: Clapperboard, episodes: Tv, games: Gamepad2,
  steps: Footprints, sleep: Moon, distance: Route, weight: Scale, own: Flag,
}
