// "Your path" — one headline and a few concrete steps from the pace, the fat
// vs muscle split and protein, read through the chosen phase. Pure
// (scripts/verify-body-goal.cjs). Never a diagnosis: each line says what the
// numbers show and the usual fix.

import { kcalForPace, PHASE_TARGET, type CompositionResult, type CompositionVerdict, type Phase, type RateVerdict, type Tone } from './bodyGoal'
import type { EnergyReport } from './energyBalance'
import type { GoalDecision } from './cutDecision'
import { num } from '../../../shared/utils/number'

export type StepKey = 'calories' | 'protein' | 'training' | 'data' | 'early' | 'keep'
export interface PathStep { key: StepKey; text: string }
export interface GoalPath { title: string; tone: Tone; summary: string[]; steps: PathStep[] }

export interface PathInputs {
  phase: Phase
  rate: RateVerdict | null
  comp: CompositionResult
  energy: EnergyReport
  /** Current trend weight, for protein grams. */
  weightKg: number | null
}

const n0 = (v: number) => num(Math.round(v))
const trim = (v: number) => String(Number(Math.abs(v).toFixed(2)))
const pctAbs = (v: number) => `${trim(v)}%`
const fmtKg = (v: number) => `${trim(v)} kg`
const LEAN_LOSS: CompositionVerdict[] = ['losing_lean', 'fat_loss_some_lean', 'fat_gain_lean_loss']

export const PHASE_RANGE_LABEL: Record<Phase, string> = {
  cut: '0.5–1% of bodyweight a week',
  maintain: '±0.25% a week',
  gain: '0.25–0.5% of bodyweight a week',
}

export const COMPOSITION_SENTENCE: Record<CompositionVerdict, string> = {
  recomp: 'Fat is going down and lean mass is going up — recomposition.',
  fat_loss_lean_kept: 'Fat is going down and lean mass is holding — the change you want from a cut.',
  fat_loss_some_lean: 'Fat is going down, but some lean mass (mostly muscle and water) is going with it.',
  losing_lean: 'Lean mass is dropping faster than fat — muscle is at risk.',
  lean_gain: 'Lean mass is going up while fat holds — the change you want from a gain.',
  lean_gain_some_fat: 'Mostly lean mass is going up, with some fat — normal for a gain.',
  mostly_fat_gain: 'Most of the change is fat.',
  fat_gain_lean_loss: 'Fat is going up while lean mass goes down.',
  stable: 'Neither fat nor lean mass moved more than the scale\'s noise.',
  not_enough_data: 'Not enough smart-scale readings yet to tell fat from muscle.',
}

function headline(phase: Phase, rate: RateVerdict | null, v: CompositionVerdict): { title: string; tone: Tone } {
  const r = rate?.status ?? null
  const keeping = v === 'fat_loss_lean_kept' || v === 'recomp'
  if (phase === 'cut') {
    if (v === 'losing_lean') return { title: 'Losing muscle faster than fat', tone: 'danger' }
    if (v === 'fat_gain_lean_loss') return { title: 'Gaining fat and losing muscle', tone: 'danger' }
    if (r === 'way_too_fast') return { title: 'Too fast — muscle is at risk', tone: 'danger' }
    if (r === 'too_fast') return keeping ? { title: 'Fast, but muscle is holding so far', tone: 'warn' } : { title: 'A bit fast — slow down to protect muscle', tone: 'warn' }
    if (v === 'fat_loss_some_lean') return { title: 'Losing fat and some muscle', tone: 'warn' }
    if (r === 'wrong_way') return { title: 'Weight is going up, not down', tone: 'warn' }
    if (v === 'mostly_fat_gain' || v === 'lean_gain_some_fat') return { title: 'Fat is going up, not down', tone: 'warn' }
    if (v === 'recomp') return { title: 'Recomposition: fat down, muscle up', tone: 'success' }
    if (r === 'on_track') return v === 'fat_loss_lean_kept' ? { title: 'On track: losing fat, keeping muscle', tone: 'success' } : { title: 'Right pace for a cut', tone: 'success' }
    if (r === 'too_slow') return v === 'fat_loss_lean_kept' ? { title: 'Losing fat slowly, keeping muscle', tone: 'neutral' } : { title: 'Losing slowly', tone: 'neutral' }
  } else if (phase === 'gain') {
    if (v === 'fat_gain_lean_loss') return { title: 'Gaining fat and losing muscle', tone: 'danger' }
    if (v === 'mostly_fat_gain') return { title: 'Gaining mostly fat', tone: 'warn' }
    if (r === 'way_too_fast') return { title: 'Too fast — most of the extra is fat', tone: 'warn' }
    if (r === 'too_fast') return { title: 'A bit fast — more of the gain will be fat', tone: 'warn' }
    if (r === 'wrong_way') return { title: 'Weight is going down, not up', tone: 'warn' }
    if (v === 'losing_lean') return { title: 'Losing muscle', tone: 'warn' }
    if (v === 'recomp') return { title: 'Recomposition: fat down, muscle up', tone: 'success' }
    if (r === 'on_track') return v === 'lean_gain' || v === 'lean_gain_some_fat' ? { title: 'On track: gaining lean mass', tone: 'success' } : { title: 'Right pace for a lean gain', tone: 'success' }
    if (r === 'too_slow') return v === 'lean_gain' ? { title: 'Gaining lean mass — room to go a bit faster', tone: 'info' } : { title: 'Slow — you can add a little', tone: 'info' }
  } else {
    if (v === 'fat_gain_lean_loss') return { title: 'Gaining fat and losing muscle', tone: 'danger' }
    if (v === 'losing_lean') return { title: 'Losing muscle', tone: 'warn' }
    if (v === 'mostly_fat_gain') return { title: 'Fat is creeping up', tone: 'warn' }
    if (v === 'recomp') return { title: 'Recomposition at maintenance: fat down, muscle up', tone: 'success' }
    if (r === 'drifting_down') return { title: 'Drifting down', tone: 'info' }
    if (r === 'drifting_up') return { title: 'Drifting up', tone: 'info' }
    if (r === 'stable') return { title: 'Holding steady', tone: 'success' }
  }
  if (v !== 'not_enough_data') return { title: COMPOSITION_TITLE[v], tone: 'neutral' }
  return { title: 'Not enough data for a verdict yet', tone: 'neutral' }
}

const COMPOSITION_TITLE: Record<CompositionVerdict, string> = {
  recomp: 'Fat down, muscle up', fat_loss_lean_kept: 'Losing fat, keeping muscle', fat_loss_some_lean: 'Losing fat and some muscle',
  losing_lean: 'Losing muscle', lean_gain: 'Gaining lean mass', lean_gain_some_fat: 'Gaining lean mass and some fat',
  mostly_fat_gain: 'Gaining mostly fat', fat_gain_lean_loss: 'Gaining fat, losing muscle', stable: 'Body composition steady',
  not_enough_data: 'Not enough data',
}

/** "Losing 0.62 kg a week (0.74 % of bodyweight) — inside the 0.5–1 % range." */
export function paceSentence(phase: Phase, rate: RateVerdict): string {
  const move = rate.kgPerWeek < 0 ? `Losing ${fmtKg(rate.kgPerWeek)} a week` : rate.kgPerWeek > 0 ? `Gaining ${fmtKg(rate.kgPerWeek)} a week` : 'No change in weight'
  const where = rate.status === 'on_track' || rate.status === 'stable' ? 'inside'
    : rate.status === 'too_slow' ? 'slower than' : rate.status === 'wrong_way' ? 'the opposite way to' : rate.status === 'drifting_down' ? 'below'
    : rate.status === 'drifting_up' ? 'above' : 'faster than'
  const lean = phase === 'cut' && (rate.status === 'on_track' || rate.status === 'too_fast') ? ' The leaner you are, the closer to 0.5% you should stay.' : ''
  return `${move} (${pctAbs(rate.pctPerWeek)} of bodyweight) — ${where} the ${PHASE_RANGE_LABEL[phase]} range.${lean}`
}

const LEAD: Partial<Record<RateVerdict['status'], Record<Phase, string>>> = {
  too_slow: { cut: 'To speed up', gain: 'To gain a bit faster', maintain: '' },
  too_fast: { cut: 'To slow down and protect muscle', gain: 'To keep the gain lean', maintain: '' },
  way_too_fast: { cut: 'To slow down and protect muscle', gain: 'To keep the gain lean', maintain: '' },
  wrong_way: { cut: 'To start losing', gain: 'To start gaining', maintain: '' },
  drifting_down: { cut: '', gain: '', maintain: 'To hold steady' },
  drifting_up: { cut: '', gain: '', maintain: 'To hold steady' },
}

function calorieStep(phase: Phase, rate: RateVerdict): PathStep | null {
  const a = rate.adjust
  if (!a) return null
  const lead = LEAD[rate.status]?.[phase] || 'To reach the range'
  const dirWord = (k: number) => (k > 0 ? 'more' : 'less')
  const intake = rate.suggestedIntake != null ? ` (around ${n0(rate.suggestedIntake)} kcal logged a day)` : ''
  const aim = phase === 'maintain' ? '' : ` to reach ${pctAbs(a.pct)} a week (${fmtKg(a.kgPerWeek)})`
  const mid = rate.adjustMid && rate.adjustMid.kcal !== a.kcal
    ? `; about ${n0(Math.abs(rate.adjustMid.kcal))} ${dirWord(rate.adjustMid.kcal)} aims at the middle of the range, ${pctAbs(rate.adjustMid.pct)}` : ''
  return { key: 'calories', text: `${lead}: eat about ${n0(Math.abs(a.kcal))} kcal a day ${dirWord(a.kcal)}${intake}${aim}${mid}.` }
}

const PACE_DATA_STEP = 'Weigh in at least 4 times over a week to see your pace.'

export function buildPath({ phase, rate, comp, energy, weightKg }: PathInputs): GoalPath {
  const { title, tone } = headline(phase, rate, comp.verdict)
  const summary: string[] = []
  if (rate) summary.push(paceSentence(phase, rate))
  if (comp.verdict !== 'not_enough_data') summary.push(COMPOSITION_SENTENCE[comp.verdict])

  const steps: PathStep[] = []
  const cal = rate ? calorieStep(phase, rate) : null
  if (cal) steps.push(cal)
  else if (phase === 'gain' && comp.verdict === 'mostly_fat_gain') {
    steps.push({ key: 'calories', text: 'Trim the surplus by about 100–200 kcal a day and aim for the low end of the range (0.25% a week).' })
  }

  const leanLoss = LEAN_LOSS.includes(comp.verdict)
  // Muscle going with the fat at a pace that is "in range": slow to the gentle end.
  const slowEdge = PHASE_TARGET.cut.hi
  if (phase === 'cut' && leanLoss && !cal && rate && weightKg && rate.pctPerWeek < slowEdge) {
    const k = kcalForPace(rate.pctPerWeek, slowEdge, weightKg)
    steps.push({ key: 'calories', text: `To protect muscle, slow down: eat about ${n0(k)} kcal a day more to lose about ${pctAbs(slowEdge)} a week (${fmtKg((slowEdge / 100) * weightKg)}).` })
  }
  const p = energy.protein
  if (weightKg && p.gPerKg != null && p.band === 'below_floor') {
    const upper = phase === 'cut' || leanLoss ? `, up to ${n0(weightKg * 2.2)} g` : ''
    steps.push({ key: 'protein', text: `Raise protein to at least ${n0(weightKg * 1.6)} g a day (1.6 g per kg)${upper} — you average ${n0(energy.intake.meanProteinG ?? 0)} g (${p.gPerKg.toFixed(1)} g/kg).` })
  } else if (weightKg && p.gPerKg != null && leanLoss && p.gPerKg < 2.2) {
    steps.push({ key: 'protein', text: `Push protein toward 2.2 g per kg (about ${n0(weightKg * 2.2)} g a day) — you average ${p.gPerKg.toFixed(1)} g/kg.` })
  } else if (p.gPerKg == null && (phase !== 'maintain' || leanLoss)) {
    steps.push({ key: 'protein', text: 'Log your food to check protein — aim for 1.6–2.2 g per kg of bodyweight a day.' })
  }

  if (phase === 'cut' || leanLoss) {
    steps.push({ key: 'training', text: leanLoss || rate?.status === 'too_fast' || rate?.status === 'way_too_fast'
      ? 'Keep lifting heavy — hard training is what tells your body to hold on to muscle in a deficit.'
      : 'Keep your training heavy while you cut — it is what keeps the muscle.' })
  } else if (phase === 'gain') {
    steps.push({ key: 'training', text: 'Keep adding load or reps over time — a surplus only builds muscle when training asks for it.' })
  }

  if (energy.earlyPhase) {
    steps.push({ key: 'early', text: phase === 'gain'
      ? 'This window includes the start of your gain: part of the rise is glycogen and water, so the pace looks faster than the tissue you are adding.'
      : 'This window includes the start of your cut: part of the drop is glycogen and water, so the pace looks faster than the fat you are losing.' })
  }
  if (!rate) steps.push({ key: 'data', text: PACE_DATA_STEP })
  if (comp.verdict === 'not_enough_data') {
    steps.push({ key: 'data', text: `${comp.missing ?? ''} Weigh in on the smart scale most mornings — same time, after the toilet, before food or drink — so it can separate fat from muscle.`.trim() })
  }
  if (tone === 'success' && !steps.some(s => s.key === 'calories' || s.key === 'protein')) {
    const both = comp.verdict !== 'not_enough_data' && comp.verdict !== 'stable'
    steps.unshift({ key: 'keep', text: `Keep doing what you are doing — this is the pace${both ? ' and the change' : ''} to aim for.` })
  }
  return { title, tone, summary, steps }
}

/** The path with THE coach decision (cutDecision.ts) as its headline and
 *  calorie/protein steps, so Goal progress says exactly what the goal editor
 *  and Food's coach say. The path keeps its facts (pace sentence, fat vs
 *  muscle) and its training / data / early-phase steps. */
export function applyDecision(path: GoalPath, d: GoalDecision, meanProteinG: number | null): GoalPath {
  const hadProtein = path.steps.some(s => s.key === 'protein')
  const kept = path.steps.filter(s => s.key !== 'calories' && s.key !== 'protein' && (s.key !== 'keep' || d.gate === 'on_track'))
  const lead: PathStep[] = d.lines.map(text => ({ key: d.gate === 'no_data' ? 'data' as const : 'calories' as const, text }))
  const p = d.protein
  const protein: PathStep[] = p && (hadProtein || !p.inRange)
    ? [{ key: 'protein', text: `Aim for ~${p.targetG} g protein a day (${p.lowG}–${p.highG} g)${meanProteinG != null ? `; you average ${n0(meanProteinG)} g` : ''}.` }]
    : []
  // The decision's own headline already says what the pace needs.
  const rest = kept.filter(s => s.text !== PACE_DATA_STEP)
  return { ...path, title: d.headline, tone: d.tone, steps: [...lead, ...protein, ...rest] }
}
