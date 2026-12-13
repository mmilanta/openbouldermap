// Area-level statistics for the sidebar:
// - Grade histogram (number of problems per canonical grade bin)
// - Ascent-weighted grade histogram (sum of Vertical Life ascents per bin)
// - Most popular boulders (top problems in the area ranked by VL ascents)

import { GRADE_COLORS, HUECO_GRADE_COLORS, UNKNOWN_GRADE_COLOR } from './grades'
import type { Area, Hierarchy, Problem, Sector } from './hierarchy'
import { getVlProblem, type VlProblem } from './vl'

export interface AreaProblemContext {
  problem: Problem
  sector: Sector
  /** Sub-area / boulder path relative to the inspected area. */
  location: string
  vl?: VlProblem
}

export interface GradeBin {
  label: string
  color: string
  problems: number
  ascents: number
}

export interface AreaGradeHistogram {
  scale: 'font' | 'hueco'
  bins: GradeBin[]
  totalProblems: number
  ungradedProblems: number
  totalAscents: number
  maxProblems: number
  maxAscents: number
}

export interface AreaStats {
  totalProblems: number
  matchedProblems: number
  totalAscents: number
  histogram: AreaGradeHistogram | null
  popular: AreaProblemContext[]
}

const FONT_BINS: Array<{ label: string; color: string }> = [
  { label: '≤4+', color: GRADE_COLORS['4'] },
  { label: '5', color: GRADE_COLORS['5'] },
  { label: '6A', color: GRADE_COLORS['6A'] },
  { label: '6A+', color: GRADE_COLORS['6A+'] },
  { label: '6B', color: GRADE_COLORS['6B'] },
  { label: '6B+', color: GRADE_COLORS['6B+'] },
  { label: '6C', color: GRADE_COLORS['6C'] },
  { label: '6C+', color: GRADE_COLORS['6C+'] },
  { label: '7A', color: GRADE_COLORS['7A'] },
  { label: '7A+', color: GRADE_COLORS['7A+'] },
  { label: '7B', color: GRADE_COLORS['7B'] },
  { label: '7B+', color: GRADE_COLORS['7B+'] },
  { label: '7C', color: GRADE_COLORS['7C'] },
  { label: '7C+', color: GRADE_COLORS['7C+'] },
  { label: '8A', color: GRADE_COLORS['8A'] },
  { label: '8A+', color: GRADE_COLORS['8A+'] },
  { label: '8B', color: GRADE_COLORS['8B'] },
  { label: '8B+', color: GRADE_COLORS['8B+'] },
  { label: '8C', color: GRADE_COLORS['8C'] },
  { label: '8C+', color: GRADE_COLORS['8C+'] },
  { label: '9A', color: GRADE_COLORS['9A'] }
]

const FONT_BIN_INDEX = new Map(FONT_BINS.map((b, i) => [b.label, i]))

const HUECO_BINS: Array<{ label: string; color: string }> = [
  'VB', 'V0', 'V1', 'V2', 'V3', 'V4', 'V5', 'V6', 'V7', 'V8',
  'V9', 'V10', 'V11', 'V12', 'V13', 'V14', 'V15', 'V16', 'V17'
].map(label => ({ label, color: HUECO_GRADE_COLORS[label] ?? UNKNOWN_GRADE_COLOR }))

const HUECO_BIN_INDEX = new Map(HUECO_BINS.map((b, i) => [b.label, i]))

/** Map a raw Font grade (including slash grades & low-grade variants) to a canonical bin index. */
export function fontBinIndex(raw?: string | null): number {
  if (!raw) return -1
  const first = raw.split('/')[0].trim().toUpperCase()
  if (!first) return -1
  const exact = FONT_BIN_INDEX.get(first)
  if (exact !== undefined) return exact
  if (/^[1-4][ABC]?[+-]?$/.test(first)) return 0 // ≤4+
  if (/^5[ABC]?[+-]?$/.test(first)) return 1     // 5
  return -1
}

/** Map a raw Hueco/V grade (including V0-/V0+/V3/V4) to a canonical bin index. */
export function huecoBinIndex(raw?: string | null): number {
  if (!raw) return -1
  const first = raw.split('/')[0].trim().toUpperCase()
  if (!first) return -1
  if (first.startsWith('VB')) return 0
  const m = first.match(/^V(\d+)/)
  if (!m) return -1
  const key = `V${m[1]}`
  return HUECO_BIN_INDEX.get(key) ?? -1
}

/** Recursively collect every problem inside an area (cycle-safe, deduplicated by problem id). */
export function collectAreaProblems(
  hierarchy: Hierarchy,
  rootArea: Area,
  lookupVl: (osmId: number) => VlProblem | undefined = getVlProblem
): AreaProblemContext[] {
  const result: AreaProblemContext[] = []
  const seenAreas = new Set<number>()
  const seenProblems = new Set<number>()

  const walk = (area: Area, trail: string[]) => {
    if (seenAreas.has(area.id)) return
    seenAreas.add(area.id)

    for (const sectorId of area.sectors) {
      const sector = hierarchy.sectorById.get(sectorId)
      if (!sector) continue
      const locParts = [...trail]
      if (sector.name && !/^\d+$/.test(sector.name.trim())) locParts.push(sector.name)
      const location = locParts.join(' › ')
      for (const index of sector.problems) {
        const problem = hierarchy.problems[index]
        if (!problem || seenProblems.has(problem.id)) continue
        seenProblems.add(problem.id)
        result.push({ problem, sector, location, vl: lookupVl(problem.id) })
      }
    }

    for (const childId of area.areas) {
      const child = hierarchy.areaById.get(childId)
      if (!child) continue
      walk(child, child.name ? [...trail, child.name] : trail)
    }
  }

  walk(rootArea, [])
  return result
}

/** Compute grade histograms (problem count + VL ascent-weighted) and top popular boulders for an area. */
export function computeAreaStats(
  hierarchy: Hierarchy,
  area: Area,
  lookupVl: (osmId: number) => VlProblem | undefined = getVlProblem
): AreaStats {
  const items = collectAreaProblems(hierarchy, area, lookupVl)

  let fontHits = 0
  let huecoHits = 0
  let matchedProblems = 0
  let totalAscents = 0

  for (const item of items) {
    if (item.vl) {
      matchedProblems++
      totalAscents += item.vl.ascents
    }
    const fontCandidate = item.problem.font || item.vl?.grade || ''
    if (fontBinIndex(fontCandidate) >= 0) fontHits++
    if (huecoBinIndex(item.problem.hueco) >= 0) huecoHits++
  }

  const scale: 'font' | 'hueco' = huecoHits > fontHits ? 'hueco' : 'font'
  const palette = scale === 'hueco' ? HUECO_BINS : FONT_BINS
  const bins: GradeBin[] = palette.map(b => ({ label: b.label, color: b.color, problems: 0, ascents: 0 }))

  let gradedProblems = 0
  let ungradedProblems = 0
  let histogramAscents = 0

  for (const item of items) {
    const idx = scale === 'hueco'
      ? huecoBinIndex(item.problem.hueco)
      : fontBinIndex(item.problem.font || item.vl?.grade || '')
    if (idx < 0) {
      ungradedProblems++
      continue
    }
    gradedProblems++
    bins[idx].problems += 1
    const asc = item.vl?.ascents ?? 0
    if (asc > 0) {
      bins[idx].ascents += asc
      histogramAscents += asc
    }
  }

  const first = bins.findIndex(b => b.problems > 0 || b.ascents > 0)
  let last = -1
  for (let i = bins.length - 1; i >= 0; i--) {
    if (bins[i].problems > 0 || bins[i].ascents > 0) { last = i; break }
  }

  let histogram: AreaGradeHistogram | null = null
  if (first >= 0 && last >= first) {
    const trimmed = bins.slice(first, last + 1)
    histogram = {
      scale,
      bins: trimmed,
      totalProblems: gradedProblems,
      ungradedProblems,
      totalAscents: histogramAscents,
      maxProblems: Math.max(...trimmed.map(b => b.problems), 0),
      maxAscents: Math.max(...trimmed.map(b => b.ascents), 0)
    }
  }

  const popular = items
    .filter(item => (item.vl?.ascents ?? 0) > 0)
    .sort((a, b) =>
      (b.vl!.ascents - a.vl!.ascents) ||
      ((b.vl!.rating ?? 0) - (a.vl!.rating ?? 0)) ||
      a.problem.name.localeCompare(b.problem.name)
    )

  return {
    totalProblems: items.length,
    matchedProblems,
    totalAscents,
    histogram,
    popular
  }
}
