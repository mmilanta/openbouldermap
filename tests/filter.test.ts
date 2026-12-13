import test from 'node:test'
import assert from 'node:assert/strict'
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec'
import { FILTER_GRADES, filterGradeRank } from '../src/grades'
import { buildStyle } from '../src/style'
import {
  activeFilterCount,
  BASE_FILTERED_LAYERS,
  buildBaseRouteFilter,
  buildVlRouteFilter,
  countMatchingVlProblems,
  DEFAULT_FILTER,
  VL_FILTERED_LAYERS,
  type RouteFilterState
} from '../src/filter'
import type { VlDataset } from '../src/vl'

test('filterGradeRank handles Font, slash grades, and Hueco consistently', () => {
  assert.equal(filterGradeRank('6A'), FILTER_GRADES.indexOf('6A'))
  assert.equal(filterGradeRank('7A+/7B'), FILTER_GRADES.indexOf('7A+'))
  assert.equal(filterGradeRank('5C'), FILTER_GRADES.indexOf('5+'))
  assert.equal(filterGradeRank('', 'V3/V4'), FILTER_GRADES.indexOf('6A'))
  assert.equal(filterGradeRank('', ''), -1)
})

test('filter expressions pass MapLibre style-spec validation across all filter combinations', () => {
  const states: RouteFilterState[] = [
    { ...DEFAULT_FILTER },
    { minGrade: FILTER_GRADES.indexOf('6B'), maxGrade: FILTER_GRADES.indexOf('7B+'), minAscents: 0, minRating: 0 },
    { minGrade: null, maxGrade: FILTER_GRADES.indexOf('7A'), minAscents: 50, minRating: 0 },
    { minGrade: FILTER_GRADES.indexOf('7A'), maxGrade: null, minAscents: 100, minRating: 4.0 }
  ]

  for (const state of states) {
    const style = buildStyle(1) as any
    const baseFilter = buildBaseRouteFilter(state)
    const vlFilter = buildVlRouteFilter(state)
    for (const layer of style.layers) {
      if ((BASE_FILTERED_LAYERS as readonly string[]).includes(layer.id) && baseFilter) {
        layer.filter = baseFilter
      }
      if ((VL_FILTERED_LAYERS as readonly string[]).includes(layer.id) && vlFilter) {
        layer.filter = vlFilter
      }
    }
    const errors = validateStyleMin(style)
    assert.deepEqual(errors, [], `filter validation failed: ${errors.map(e => e.message).join('; ')}`)
  }
})

test('countMatchingVlProblems filters accurately by grade range, ascents, and avg stars', () => {
  const dataset: VlDataset = {
    version: 1,
    source: 'Vertical Life (8a.nu)',
    stats: { matchedProblems: 4, maxAscents: 653 },
    problems: {
      '1': { id: 1, name: 'Easy', crag: 'A', sector: 'S', font: '6A', grade: '6A', ascents: 20, flashes: 5, onsights: 0, recommended: 0, rating: 3.2, url: '', match: 'exact' },
      '2': { id: 2, name: 'Classic', crag: 'A', sector: 'S', font: '7A+/7B', grade: '7A+', ascents: 380, flashes: 40, onsights: 0, recommended: 20, rating: 4.3, url: '', match: 'exact' },
      '3': { id: 3, name: 'Hard', crag: 'A', sector: 'S', font: '8A', grade: '8A', ascents: 150, flashes: 2, onsights: 0, recommended: 10, rating: 4.6, url: '', match: 'exact' },
      '4': { id: 4, name: 'Unrated', crag: 'A', sector: 'S', font: '7A', grade: '7A', ascents: 90, flashes: 10, onsights: 0, recommended: 0, rating: null, url: '', match: 'exact' }
    }
  }

  assert.equal(activeFilterCount(DEFAULT_FILTER), 0)
  assert.equal(countMatchingVlProblems(dataset, DEFAULT_FILTER), 4)

  const gradeOnly: RouteFilterState = { minGrade: FILTER_GRADES.indexOf('7A'), maxGrade: FILTER_GRADES.indexOf('7C'), minAscents: 0, minRating: 0 }
  assert.equal(activeFilterCount(gradeOnly), 1)
  assert.equal(countMatchingVlProblems(dataset, gradeOnly), 2) // #2 (7A+/7B) and #4 (7A)

  const ascentsAndStars: RouteFilterState = { minGrade: null, maxGrade: null, minAscents: 100, minRating: 4.0 }
  assert.equal(activeFilterCount(ascentsAndStars), 2)
  assert.equal(countMatchingVlProblems(dataset, ascentsAndStars), 2) // #2 and #3

  const allThree: RouteFilterState = { minGrade: FILTER_GRADES.indexOf('7A'), maxGrade: FILTER_GRADES.indexOf('7C'), minAscents: 100, minRating: 4.0 }
  assert.equal(activeFilterCount(allThree), 3)
  assert.equal(countMatchingVlProblems(dataset, allThree), 1) // #2 only
  assert.deepEqual(buildBaseRouteFilter(allThree), ['==', ['literal', 1], 0])
})
