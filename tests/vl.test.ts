import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  applyVlFeatureStates,
  formatAscents,
  formatRating,
  routeHitRadiusExpression,
  routeRadiusExpression,
  type VlDataset
} from '../src/vl'
import { selectRoute, setSelectionMap } from '../src/selection'
import { buildStyle } from '../src/style'
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec'

test('formatAscents formats counts compactly', () => {
  assert.equal(formatAscents(0), '0')
  assert.equal(formatAscents(42), '42')
  assert.equal(formatAscents(999), '999')
  assert.equal(formatAscents(1028), '1.0k')
  assert.equal(formatAscents(2450), '2.5k')
})

test('formatRating handles numbers and empty values', () => {
  assert.equal(formatRating(3.92), '3.9')
  assert.equal(formatRating(4), '4.0')
  assert.equal(formatRating(0), '')
  assert.equal(formatRating(null), '')
  assert.equal(formatRating(undefined), '')
})

test('routeRadiusExpression switches between ascent-scaled and uniform modes', () => {
  const scaled = JSON.stringify(routeRadiusExpression(true))
  assert.match(scaled, /"feature-state","ascents"/)
  assert.match(scaled, /"log10"/)

  const uniform = JSON.stringify(routeRadiusExpression(false))
  assert.doesNotMatch(uniform, /feature-state/)

  const hitScaled = JSON.stringify(routeHitRadiusExpression(true))
  assert.match(hitScaled, /"feature-state","ascents"/)
  assert.deepEqual(routeHitRadiusExpression(false), ['literal', 12])
})

test('applyVlFeatureStates pushes ascents and ratings to MapLibre routes source', () => {
  const calls: Array<{ target: any; state: any }> = []
  const fakeMap: any = {
    getSource: (id: string) => (id === 'climbing' ? {} : undefined),
    setFeatureState: (target: any, state: any) => calls.push({ target, state })
  }
  const dataset: VlDataset = {
    version: 1,
    source: 'Vertical Life (8a.nu)',
    stats: { matchedProblems: 2, maxAscents: 391 },
    problems: {
      '101': {
        id: 1, name: 'Border Line', crag: 'Chironico', sector: 'Border Line',
        grade: '7A', ascents: 391, flashes: 40, onsights: 0, recommended: 12,
        rating: 4.1, url: 'https://www.8a.nu/example', match: 'fuzzy'
      },
      '202': {
        id: 2, name: 'Test', crag: 'Chironico', sector: 'Paese',
        grade: '6B', ascents: 12, flashes: 2, onsights: 0, recommended: 0,
        rating: null, url: '', match: 'exact'
      }
    }
  }
  applyVlFeatureStates(fakeMap, dataset)
  assert.equal(calls.length, 2)
  assert.deepEqual(calls[0], {
    target: { source: 'climbing', sourceLayer: 'routes', id: 101 },
    state: { ascents: 391, rating: 4.1, hasVl: true }
  })
  assert.deepEqual(calls[1], {
    target: { source: 'climbing', sourceLayer: 'routes', id: 202 },
    state: { ascents: 12, rating: 0, hasVl: true }
  })
})

test('generated tiles/vl-data.json has valid structure and real matches', () => {
  const data = JSON.parse(readFileSync('tiles/vl-data.json', 'utf8')) as VlDataset
  assert.equal(data.version, 1)
  assert.ok(data.stats.matchedProblems > 400, `expected >400 matches, got ${data.stats.matchedProblems}`)
  assert.ok(data.stats.maxAscents > 500, `expected maxAscents >500, got ${data.stats.maxAscents}`)
  const entries = Object.values(data.problems)
  assert.equal(entries.length, data.stats.matchedProblems)
  assert.ok(entries.some(e => e.crag === 'Chironico' && e.ascents >= 100))
  assert.ok(entries.some(e => (e.comments?.length ?? 0) > 0))
})

test('deselecting a route only removes the selected key and preserves VL ascents state', () => {
  const states = new Map<number, Record<string, any>>()
  const fakeMap: any = {
    isStyleLoaded: () => true,
    getSource: (id: string) => (id === 'climbing' ? {} : undefined),
    setFeatureState: (target: { id: number }, state: Record<string, any>) => {
      states.set(target.id, { ...(states.get(target.id) ?? {}), ...state })
    },
    removeFeatureState: (target: { id: number }, key?: string) => {
      if (key === undefined) states.delete(target.id)
      else {
        const cur = states.get(target.id)
        if (cur) delete cur[key]
      }
    }
  }
  setSelectionMap(fakeMap)
  applyVlFeatureStates(fakeMap, {
    version: 1,
    source: 'Vertical Life (8a.nu)',
    stats: { matchedProblems: 1, maxAscents: 653 },
    problems: {
      '42': {
        id: 1, name: 'Molonk', crag: 'Brione', sector: 'Molonk',
        grade: '7C', ascents: 653, flashes: 20, onsights: 0, recommended: 50,
        rating: 4.8, url: '', match: 'exact'
      }
    }
  })

  selectRoute(42)
  assert.equal(states.get(42)?.selected, true)
  assert.equal(states.get(42)?.ascents, 653)

  selectRoute(undefined)
  assert.equal(states.get(42)?.selected, undefined)
  assert.equal(states.get(42)?.ascents, 653)
})

test('buildStyle passes MapLibre style-spec validation', () => {
  const errors = validateStyleMin(buildStyle(1) as any)
  assert.deepEqual(errors, [], `style validation errors: ${errors.map(e => e.message).join('; ')}`)
})
