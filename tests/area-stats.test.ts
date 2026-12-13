import test from 'node:test'
import assert from 'node:assert/strict'
import { parseHierarchy } from '../src/hierarchy'
import { computeAreaStats, fontBinIndex, huecoBinIndex } from '../src/areaStats'
import type { VlProblem } from '../src/vl'

test('fontBinIndex normalizes low grades, canonical Font grades, and slash grades', () => {
  assert.equal(fontBinIndex('3'), 0)
  assert.equal(fontBinIndex('4B'), 0)
  assert.equal(fontBinIndex('5+'), 1)
  assert.equal(fontBinIndex('5C'), 1)
  assert.equal(fontBinIndex('6A'), 2)
  assert.equal(fontBinIndex('7A+/7B'), fontBinIndex('7A+'))
  assert.equal(fontBinIndex('invalid'), -1)
})

test('huecoBinIndex normalizes V-grades and slash grades', () => {
  assert.equal(huecoBinIndex('VB'), 0)
  assert.equal(huecoBinIndex('V0-'), 1)
  assert.equal(huecoBinIndex('V3/V4'), 4)
  assert.equal(huecoBinIndex('V10'), 11)
  assert.equal(huecoBinIndex('7A'), -1)
})

test('computeAreaStats aggregates nested areas into synchronized histograms and popular list', () => {
  const hierarchy = parseHierarchy({
    version: 1,
    areas: [
      [1, 'Chironico', 0, -1, 8.84, 46.42, [2], [], 1],
      [2, 'Paese', 1, 1, 8.84, 46.42, [], [10], 0]
    ],
    sectors: [
      [10, 'Big Rock', 2, 8.84, 46.42, 'w1', [0, 1, 2, 3]]
    ],
    problems: [
      ['Warmup', 100, 10, 8.84, 46.42, '6A', '', '', '', '', '', '', '', ''],
      ['Classic', 101, 10, 8.84, 46.42, '7A', '', '', '', '', '', '', '', ''],
      ['Another 6A', 102, 10, 8.84, 46.42, '6A', '', '', '', '', '', '', '', ''],
      ['Ungraded', 103, 10, 8.84, 46.42, '', '', '', '', '', '', '', '', '']
    ]
  })

  const vlMap = new Map<number, VlProblem>([
    [100, { id: 1, name: 'Warmup', crag: 'Chironico', sector: 'Paese', grade: '6A', ascents: 20, flashes: 10, onsights: 0, recommended: 1, rating: 3.5, url: '', match: 'exact' }],
    [101, { id: 2, name: 'Classic', crag: 'Chironico', sector: 'Paese', grade: '7A', ascents: 500, flashes: 100, onsights: 0, recommended: 40, rating: 4.7, url: '', match: 'exact' }]
  ])

  const stats = computeAreaStats(hierarchy, hierarchy.areaById.get(1)!, id => vlMap.get(id))
  assert.equal(stats.totalProblems, 4)
  assert.equal(stats.matchedProblems, 2)
  assert.equal(stats.totalAscents, 520)

  assert.ok(stats.histogram)
  assert.equal(stats.histogram.scale, 'font')
  assert.equal(stats.histogram.totalProblems, 3)
  assert.equal(stats.histogram.ungradedProblems, 1)
  assert.equal(stats.histogram.totalAscents, 520)
  // Bins span 6A -> 7A inclusive (6A, 6A+, 6B, 6B+, 6C, 6C+, 7A = 7 bins)
  assert.deepEqual(stats.histogram.bins.map(b => b.label), ['6A', '6A+', '6B', '6B+', '6C', '6C+', '7A'])
  assert.equal(stats.histogram.bins[0].problems, 2)
  assert.equal(stats.histogram.bins[0].ascents, 20)
  assert.equal(stats.histogram.bins[6].problems, 1)
  assert.equal(stats.histogram.bins[6].ascents, 500)

  // Popular list sorted by VL ascents descending with relative location
  assert.deepEqual(stats.popular.map(p => p.problem.name), ['Classic', 'Warmup'])
  assert.equal(stats.popular[0].location, 'Paese › Big Rock')
})

test('computeAreaStats switches to Hueco scale when Hueco grades dominate', () => {
  const hierarchy = parseHierarchy({
    version: 1,
    areas: [[1, 'US Area', 0, -1, -119.5, 37.7, [], [10], 0]],
    sectors: [[10, 'Boulder', 1, -119.5, 37.7, 'w1', [0, 1]]],
    problems: [
      ['P1', 1, 10, -119.5, 37.7, '', 'V2', '', '', '', '', '', '', ''],
      ['P2', 2, 10, -119.5, 37.7, '', 'V5', '', '', '', '', '', '', '']
    ]
  })
  const stats = computeAreaStats(hierarchy, hierarchy.areaById.get(1)!, () => undefined)
  assert.ok(stats.histogram)
  assert.equal(stats.histogram.scale, 'hueco')
  assert.deepEqual(stats.histogram.bins.map(b => b.label), ['V2', 'V3', 'V4', 'V5'])
})
