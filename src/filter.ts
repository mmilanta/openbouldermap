// Live map filters for bouldering routes:
//   1. Grade range (Font / Hueco canonical rank, including slash grades)
//   2. Minimum Vertical Life ascents
//   3. Minimum Vertical Life average star rating

import type { Map as LibreMap } from 'maplibre-gl'
import { FILTER_GRADES, filterGradeRank, routeGradeRankExpression } from './grades'
import { onVlDataLoaded, type VlDataset } from './vl'

export interface RouteFilterState {
  /** Inclusive minimum index into FILTER_GRADES, or null for no lower bound. */
  minGrade: number | null
  /** Inclusive maximum index into FILTER_GRADES, or null for no upper bound. */
  maxGrade: number | null
  /** Minimum VL ascents (0 = no filter). */
  minAscents: number
  /** Minimum VL average star rating 0..5 (0 = no filter). */
  minRating: number
}

export const DEFAULT_FILTER: RouteFilterState = {
  minGrade: null,
  maxGrade: null,
  minAscents: 0,
  minRating: 0
}

export const BASE_FILTERED_LAYERS = ['route-topo-base', 'route-hit', 'route-label-base'] as const
export const VL_FILTERED_LAYERS = ['route-topo-vl', 'route-hit-vl', 'route-label-vl'] as const

export function activeFilterCount(state: RouteFilterState): number {
  let count = 0
  if (state.minGrade !== null || state.maxGrade !== null) count++
  if (state.minAscents > 0) count++
  if (state.minRating > 0) count++
  return count
}

export function hasActiveFilter(state: RouteFilterState): boolean {
  return activeFilterCount(state) > 0
}

function gradeClauses(state: RouteFilterState): any[] {
  if (state.minGrade === null && state.maxGrade === null) return []
  const rank = routeGradeRankExpression()
  const clauses: any[] = [['>=', rank, 0]]
  if (state.minGrade !== null) clauses.push(['>=', rank, state.minGrade])
  if (state.maxGrade !== null) clauses.push(['<=', rank, state.maxGrade])
  return clauses
}

/** MapLibre filter for unmatched OSM routes on the base vector layer. */
export function buildBaseRouteFilter(state: RouteFilterState): any[] | null {
  // Unmatched routes have no VL ascents or star ratings; hide them when a VL threshold is set.
  if (state.minAscents > 0 || state.minRating > 0) return ['==', ['literal', 1], 0]
  const clauses = gradeClauses(state)
  if (!clauses.length) return null
  return clauses.length === 1 ? clauses[0] : ['all', ...clauses]
}

/** MapLibre filter for VL-enriched routes on the `vl-routes` GeoJSON layer. */
export function buildVlRouteFilter(state: RouteFilterState): any[] | null {
  const clauses: any[] = [...gradeClauses(state)]
  if (state.minAscents > 0) {
    clauses.push(['>=', ['coalesce', ['get', 'ascents'], 0], state.minAscents])
  }
  if (state.minRating > 0) {
    clauses.push(['>=', ['coalesce', ['get', 'rating'], 0], state.minRating])
  }
  if (!clauses.length) return null
  return clauses.length === 1 ? clauses[0] : ['all', ...clauses]
}

/** Count how many VL-matched problems pass the given filter state. */
export function countMatchingVlProblems(dataset: VlDataset, state: RouteFilterState): number {
  let count = 0
  for (const entry of Object.values(dataset.problems)) {
    if (state.minAscents > 0 && entry.ascents < state.minAscents) continue
    if (state.minRating > 0 && (entry.rating ?? 0) < state.minRating) continue
    if (state.minGrade !== null || state.maxGrade !== null) {
      const rank = filterGradeRank(entry.font || entry.grade, entry.hueco)
      if (rank < 0) continue
      if (state.minGrade !== null && rank < state.minGrade) continue
      if (state.maxGrade !== null && rank > state.maxGrade) continue
    }
    count++
  }
  return count
}

export function applyRouteFilter(map: LibreMap, state: RouteFilterState): void {
  const baseFilter = buildBaseRouteFilter(state) as any
  const vlFilter = buildVlRouteFilter(state) as any
  for (const id of BASE_FILTERED_LAYERS) {
    if (map.getLayer(id)) map.setFilter(id, baseFilter)
  }
  for (const id of VL_FILTERED_LAYERS) {
    if (map.getLayer(id)) map.setFilter(id, vlFilter)
  }
}

/** Top filter button + popover right beside the search bar. */
export function initFilterControl(map: LibreMap): void {
  const state: RouteFilterState = { ...DEFAULT_FILTER }
  let vlDataset: VlDataset | undefined
  let open = false

  const root = document.createElement('div')
  root.className = 'filter-control'

  const triggerRow = document.createElement('div')
  triggerRow.className = 'filter-trigger-row'

  const trigger = document.createElement('button')
  trigger.type = 'button'
  trigger.className = 'filter-trigger'
  trigger.setAttribute('aria-expanded', 'false')
  trigger.setAttribute('aria-haspopup', 'dialog')

  const triggerLabel = document.createElement('span')
  triggerLabel.textContent = 'Filters'
  const badge = document.createElement('span')
  badge.className = 'filter-count'
  badge.hidden = true
  trigger.append(triggerLabel, badge)

  const quickClear = document.createElement('button')
  quickClear.type = 'button'
  quickClear.className = 'filter-clear-inline'
  quickClear.textContent = '×'
  quickClear.title = 'Clear all filters'
  quickClear.setAttribute('aria-label', 'Clear all filters')
  quickClear.hidden = true

  triggerRow.append(trigger, quickClear)

  const popover = document.createElement('div')
  popover.className = 'filter-popover'
  popover.setAttribute('role', 'dialog')
  popover.setAttribute('aria-label', 'Route filters')
  popover.hidden = true

  // ---- 1. Grade range ----
  const gradeGroup = document.createElement('div')
  gradeGroup.className = 'filter-group'
  const gradeLabel = document.createElement('div')
  gradeLabel.className = 'filter-label'
  gradeLabel.textContent = 'Grade range'

  const gradeRow = document.createElement('div')
  gradeRow.className = 'filter-range-row'

  const makeGradeSelect = (ariaLabel: string) => {
    const sel = document.createElement('select')
    sel.className = 'filter-select'
    sel.setAttribute('aria-label', ariaLabel)
    const anyOpt = document.createElement('option')
    anyOpt.value = ''
    anyOpt.textContent = 'Any'
    sel.appendChild(anyOpt)
    FILTER_GRADES.forEach((g, idx) => {
      const opt = document.createElement('option')
      opt.value = String(idx)
      opt.textContent = g
      sel.appendChild(opt)
    })
    return sel
  }

  const minGradeSel = makeGradeSelect('Minimum grade')
  const dash = document.createElement('span')
  dash.className = 'filter-dash'
  dash.textContent = '–'
  const maxGradeSel = makeGradeSelect('Maximum grade')
  gradeRow.append(minGradeSel, dash, maxGradeSel)
  gradeGroup.append(gradeLabel, gradeRow)

  // ---- 2. Min VL ascents ----
  const ascGroup = document.createElement('div')
  ascGroup.className = 'filter-group'
  const ascHeader = document.createElement('div')
  ascHeader.className = 'filter-label-row'
  const ascLabel = document.createElement('label')
  ascLabel.className = 'filter-label'
  ascLabel.textContent = 'VL ascents (min)'
  const ascInput = document.createElement('input')
  ascInput.type = 'number'
  ascInput.min = '0'
  ascInput.step = '10'
  ascInput.value = '0'
  ascInput.className = 'filter-number'
  ascInput.setAttribute('aria-label', 'Minimum VL ascents')
  ascHeader.append(ascLabel, ascInput)

  const ascPresets = document.createElement('div')
  ascPresets.className = 'filter-presets'
  const ascPresetBtns: Array<{ value: number; btn: HTMLButtonElement }> = []
  for (const val of [0, 10, 50, 100, 250]) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'filter-chip'
    btn.textContent = val === 0 ? 'Any' : `${val}+`
    btn.addEventListener('click', () => {
      state.minAscents = val
      syncUiAndApply()
    })
    ascPresetBtns.push({ value: val, btn })
    ascPresets.appendChild(btn)
  }
  ascGroup.append(ascHeader, ascPresets)

  // ---- 3. Min VL average stars ----
  const starGroup = document.createElement('div')
  starGroup.className = 'filter-group'
  const starHeader = document.createElement('div')
  starHeader.className = 'filter-label-row'
  const starLabel = document.createElement('label')
  starLabel.className = 'filter-label'
  starLabel.textContent = 'VL avg stars (min)'
  const starInput = document.createElement('input')
  starInput.type = 'number'
  starInput.min = '0'
  starInput.max = '5'
  starInput.step = '0.1'
  starInput.value = '0'
  starInput.className = 'filter-number'
  starInput.setAttribute('aria-label', 'Minimum VL average stars')
  starHeader.append(starLabel, starInput)

  const starPresets = document.createElement('div')
  starPresets.className = 'filter-presets'
  const starPresetBtns: Array<{ value: number; btn: HTMLButtonElement }> = []
  for (const val of [0, 3.0, 3.5, 4.0, 4.5]) {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = 'filter-chip'
    btn.textContent = val === 0 ? 'Any' : `★${val.toFixed(1)}+`
    btn.addEventListener('click', () => {
      state.minRating = val
      syncUiAndApply()
    })
    starPresetBtns.push({ value: val, btn })
    starPresets.appendChild(btn)
  }
  starGroup.append(starHeader, starPresets)

  // ---- Footer: live match count + reset ----
  const footer = document.createElement('div')
  footer.className = 'filter-footer'
  const summary = document.createElement('span')
  summary.className = 'filter-summary'
  const resetBtn = document.createElement('button')
  resetBtn.type = 'button'
  resetBtn.className = 'filter-reset'
  resetBtn.textContent = 'Reset'
  footer.append(summary, resetBtn)

  popover.append(gradeGroup, ascGroup, starGroup, footer)
  root.append(triggerRow, popover)
  document.getElementById('app')!.appendChild(root)

  const updateSummary = () => {
    const active = activeFilterCount(state)
    badge.textContent = String(active)
    badge.hidden = active === 0
    quickClear.hidden = active === 0
    trigger.classList.toggle('has-filters', active > 0)
    resetBtn.disabled = active === 0

    if (!active) {
      summary.textContent = 'Showing all routes'
    } else if (vlDataset) {
      const matched = countMatchingVlProblems(vlDataset, state)
      summary.textContent = `${matched.toLocaleString()} / ${vlDataset.stats.matchedProblems.toLocaleString()} VL routes match`
    } else {
      summary.textContent = `${active} ${active === 1 ? 'filter' : 'filters'} active`
    }
  }

  const syncUiAndApply = () => {
    minGradeSel.value = state.minGrade === null ? '' : String(state.minGrade)
    maxGradeSel.value = state.maxGrade === null ? '' : String(state.maxGrade)
    ascInput.value = String(state.minAscents)
    starInput.value = state.minRating > 0 ? String(state.minRating) : '0'

    for (const { value, btn } of ascPresetBtns) {
      btn.classList.toggle('active', state.minAscents === value)
    }
    for (const { value, btn } of starPresetBtns) {
      btn.classList.toggle('active', Math.abs(state.minRating - value) < 0.001)
    }

    updateSummary()
    if (map.isStyleLoaded()) applyRouteFilter(map, state)
  }

  const setOpen = (next: boolean) => {
    open = next
    popover.hidden = !open
    trigger.setAttribute('aria-expanded', String(open))
    trigger.classList.toggle('open', open)
  }

  const resetAll = () => {
    state.minGrade = null
    state.maxGrade = null
    state.minAscents = 0
    state.minRating = 0
    syncUiAndApply()
  }

  trigger.addEventListener('click', () => setOpen(!open))
  quickClear.addEventListener('click', resetAll)
  resetBtn.addEventListener('click', resetAll)

  minGradeSel.addEventListener('change', () => {
    state.minGrade = minGradeSel.value === '' ? null : Number(minGradeSel.value)
    if (state.minGrade !== null && state.maxGrade !== null && state.minGrade > state.maxGrade) {
      state.maxGrade = state.minGrade
    }
    syncUiAndApply()
  })

  maxGradeSel.addEventListener('change', () => {
    state.maxGrade = maxGradeSel.value === '' ? null : Number(maxGradeSel.value)
    if (state.minGrade !== null && state.maxGrade !== null && state.maxGrade < state.minGrade) {
      state.minGrade = state.maxGrade
    }
    syncUiAndApply()
  })

  ascInput.addEventListener('input', () => {
    const n = Number(ascInput.value)
    state.minAscents = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
    syncUiAndApply()
  })

  starInput.addEventListener('input', () => {
    const n = Number(starInput.value)
    state.minRating = Number.isFinite(n) && n > 0 ? Math.min(5, Math.round(n * 10) / 10) : 0
    syncUiAndApply()
  })

  document.addEventListener('pointerdown', event => {
    if (open && !root.contains(event.target as Node)) setOpen(false)
  })
  document.addEventListener('keydown', event => {
    if (open && event.key === 'Escape') setOpen(false)
  })

  onVlDataLoaded(dataset => {
    vlDataset = dataset
    updateSummary()
  })

  map.on('style.load', () => {
    if (hasActiveFilter(state)) applyRouteFilter(map, state)
  })

  syncUiAndApply()
}
