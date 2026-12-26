import { Suspense } from 'react'
import { HashRouter, Routes, Route, Navigate } from 'react-router-dom'
import { SessionGuard } from '../security/sessionGuard'
import { ErrorBoundary } from '../shared/components/ErrorBoundary'
import { AppShell } from './shell/AppShell'
import { LoginPage } from '../features/auth/pages/LoginPage'
import { ResetPasswordPage } from '../features/auth/pages/ResetPasswordPage'
import {
  HomePage, DailyPage, ShopPage, RecipesPage, MediaPage, FootballPage, WorkPage, TrainingPage, HealthPage,
  ProjectsPage, ProjectPage, WishesPage, DatesPage, GoalsPage, BooksPage, DeveloperPage, SettingsPage, NotificationsPage,
} from './pages'
import { DevRequestComposerHost } from '../features/devRequests/composer/DevRequestComposerHost'
import { lazyWithReload } from '../shared/utils/lazyWithReload'

// ── Games, loaded on demand ─────────────────────────────────────────────────
// Its JS and its own stylesheet stay out of every other route's first
// download. lazyWithReload survives a chunk that disappeared in a deploy (see
// src/shared/utils/lazyWithReload.ts).

const TestGamePage = lazyWithReload('games-page', () =>
  import('../features/games/test-game/TestGamePage').then(m => m.TestGamePage))

export function Router() {
  return (
    <HashRouter>
      <Routes>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/reset-password" element={<ResetPasswordPage />} />

        {/* The old Games addresses (/games-legacy, the two demo pages,
            /test-game from its time under test) redirect to /games. */}
        <Route path="/test-game" element={<Navigate to="/games" replace />} />
        <Route path="/games-legacy" element={<Navigate to="/games" replace />} />
        <Route path="/games-demo" element={<Navigate to="/games" replace />} />
        <Route path="/games-cover-demo" element={<Navigate to="/games" replace />} />

        <Route
          element={
            <SessionGuard>
              <AppShell />
            </SessionGuard>
          }
        >
          <Route index element={<Navigate to="/home" replace />} />
          <Route path="/home"  element={<HomePage />} />

          <Route path="/daily"    element={<DailyPage />} />
          <Route path="/shop"     element={<ShopPage />} />
          <Route path="/recipes"  element={<RecipesPage />} />

          <Route path="/media" element={<MediaPage />} />
          <Route path="/football" element={<FootballPage />} />
          <Route path="/work"     element={<WorkPage />} />
          <Route path="/training"  element={<TrainingPage />} />
          <Route path="/health"    element={<HealthPage />} />
          <Route path="/projects"  element={<ProjectsPage />} />
          <Route path="/projects/:projectId" element={<ProjectPage />} />
          <Route path="/wishes"    element={<WishesPage />} />
          <Route path="/dates"     element={<DatesPage />} />
          <Route path="/goals"     element={<GoalsPage />} />
          <Route path="/books"     element={<BooksPage />} />
          {/* Games renders free-form provider and scraped records: a
              render-time throw shows a Try-again card, not a blank page. */}
          <Route
            path="/games"
            element={
              <ErrorBoundary label="Games" action="games_page">
                <Suspense fallback={<div aria-busy="true" className="h-full" />}>
                  <TestGamePage />
                </Suspense>
              </ErrorBoundary>
            }
          />
          <Route path="/developer" element={<DeveloperPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/notifications" element={<NotificationsPage />} />
        </Route>

        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      {/* The request composer lives beside the routes so it survives every navigation. */}
      <DevRequestComposerHost />
    </HashRouter>
  )
}
