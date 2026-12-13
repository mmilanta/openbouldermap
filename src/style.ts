import type { StyleSpecification } from 'maplibre-gl'
import { CLIMBING_PMTILES_URL, SATELLITE_TILES } from './config'
import libertyStyle from './basemaps/liberty.json'
import { routeGradeColorExpression } from './grades'
import {
  routeHitRadiusExpression,
  VL_ROUTES_SOURCE,
  vlDiamondSizeExpression,
  vlHitRadiusExpression
} from './vl'

const SATELLITE = 'satellite'
const CLIMBING = 'climbing'

// Areas appear as floating names only, one rank per zoom band, so labels of
// different levels are never visible at the same zoom. Rank is baked into the
// tiles by scripts/build-hierarchy.py; rank 6+ is a build-time error there.
const AREA_BAND_COUNT = 6

export const AREA_LABEL_LAYERS: string[] = Array.from(
  { length: AREA_BAND_COUNT },
  (_, band) => `area-label-${band}`
)

export const ROUTE_INTERACTIVE_LAYERS: string[] = [
  'route-hit',
  'route-hit-vl',
  'route-topo-base',
  'route-topo-vl'
]

export const BOULDER_INTERACTIVE_LAYERS: string[] = ['boulder-topo']

// Band 0 is the deepest area level present (sectors like Paese, Ganne); higher
// bands are its ancestors. The root level (band === maxRank) stays visible down
// to z7, and band 0 hands directly over to route names at z18 (no boulder names).
function areaLabelLayers(maxRank: number): any[] {
  return Array.from({ length: AREA_BAND_COUNT }, (_, band) => {
    const naturalMin = 15 - 2 * band
    const maxzoom = band === 0 ? 18 : 17 - 2 * band
    const minzoom = band === maxRank ? Math.min(7, naturalMin) : naturalMin
    return {
      id: `area-label-${band}`,
      type: 'symbol',
      source: CLIMBING,
      'source-layer': 'areas',
      minzoom,
      maxzoom,
      filter: ['==', ['get', 'band'], band],
      layout: {
        'text-field': ['get', 'name'],
        'text-font': ['Noto Sans Bold'],
        'text-size': ['interpolate', ['linear'], ['zoom'], 7, 12, 15, 18],
        'text-anchor': 'center'
      },
      paint: {
        'text-color': '#285b33',
        'text-halo-color': 'rgba(255,255,255,0.9)',
        'text-halo-width': 2
      }
    }
  })
}

const BASE_ONLY_OPACITY: any[] = ['case', ['boolean', ['feature-state', 'hasVl'], false], 0, 1]

const SELECTED_HALO_COLOR: any[] = [
  'case',
  ['boolean', ['feature-state', 'selected'], false],
  '#111111',
  '#ffffff'
]

const SELECTED_HALO_WIDTH = (normal: number, selected: number): any[] => [
  'case',
  ['boolean', ['feature-state', 'selected'], false],
  selected,
  normal
]

// Official OpenFreeMap Liberty style, bundled from
// https://tiles.openfreemap.org/styles/liberty (see basemaps/LICENSE.md).
const BASEMAP_STYLE = libertyStyle as unknown as StyleSpecification

export function buildStyle(maxRank = 1): StyleSpecification {
  const gradeColor = routeGradeColorExpression()

  return {
    ...BASEMAP_STYLE,
    sources: {
      ...BASEMAP_STYLE.sources,
      [SATELLITE]: {
        type: 'raster',
        tiles: [SATELLITE_TILES],
        tileSize: 256,
        attribution:
          'Tiles © Esri — Source: Esri, Maxar, Earthstar Geographics, and the GIS User Community',
        minzoom: 0,
        maxzoom: 19
      },
      [CLIMBING]: {
        type: 'vector',
        url: CLIMBING_PMTILES_URL,
        promoteId: { routes: 'osm_id' }
      },
      [VL_ROUTES_SOURCE]: {
        type: 'geojson',
        data: { type: 'FeatureCollection', features: [] },
        promoteId: 'osm_id'
      }
    },
    layers: [
      // ─── basemap (OpenFreeMap vector) ────────────────────
      // Prefix every Liberty layer so the background selector toggles the
      // complete style, including labels and Natural Earth shading.
      ...BASEMAP_STYLE.layers.map(layer => ({ ...layer, id: `basemap-${layer.id}` })),
      {
        id: 'satellite-raster',
        type: 'raster',
        source: SATELLITE,
        minzoom: 0,
        maxzoom: 22,
        layout: { visibility: 'none' }
      },

      // ─── boulders: granite-textured polygons with crisp outlines ───
      {
        id: 'boulder-topo',
        type: 'fill',
        source: CLIMBING,
        'source-layer': 'boulders',
        minzoom: 12,
        paint: {
          'fill-color': ['case', ['==', ['get', 'sector'], -1], '#b8b3aa', '#7d776d'],
          'fill-opacity': ['case', ['==', ['get', 'sector'], -1], 0.45, 0.92]
        }
      },
      {
        id: 'boulder-topo-pattern',
        type: 'fill',
        source: CLIMBING,
        'source-layer': 'boulders',
        minzoom: 14,
        paint: {
          'fill-pattern': 'pattern-granite',
          'fill-opacity': ['case', ['==', ['get', 'sector'], -1], 0.35, 0.9]
        }
      },
      {
        id: 'boulder-topo-outline',
        type: 'line',
        source: CLIMBING,
        'source-layer': 'boulders',
        minzoom: 12,
        layout: { 'line-join': 'round' },
        paint: {
          'line-color': ['case', ['==', ['get', 'sector'], -1], '#8e8a82', '#2d2924'],
          'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.8, 16, 1.5, 19, 2.2]
        }
      },

      // ─── routes: Swiss topo rotated diamonds (vector base + VL-scaled overlay) ───
      {
        id: 'route-topo-base',
        type: 'symbol',
        source: CLIMBING,
        'source-layer': 'routes',
        minzoom: 13,
        layout: {
          'icon-image': 'marker-diamond',
          'icon-size': ['interpolate', ['linear'], ['zoom'], 13, 0.28, 16, 0.44, 18, 0.54],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true
        },
        paint: {
          'icon-color': gradeColor as any,
          'icon-halo-color': SELECTED_HALO_COLOR,
          'icon-halo-width': SELECTED_HALO_WIDTH(1.6, 3.2),
          'icon-opacity': BASE_ONLY_OPACITY
        }
      },
      {
        id: 'route-topo-vl',
        type: 'symbol',
        source: VL_ROUTES_SOURCE,
        minzoom: 13,
        layout: {
          'icon-image': 'marker-diamond',
          'icon-size': vlDiamondSizeExpression(true) as any,
          'symbol-sort-key': ['coalesce', ['get', 'ascents'], 0],
          'icon-allow-overlap': true,
          'icon-ignore-placement': true
        },
        paint: {
          'icon-color': gradeColor as any,
          'icon-halo-color': SELECTED_HALO_COLOR,
          'icon-halo-width': SELECTED_HALO_WIDTH(1.8, 3.4)
        }
      },

      // ─── invisible generous hit targets for routes ────────────────
      {
        id: 'route-hit',
        type: 'circle',
        source: CLIMBING,
        'source-layer': 'routes',
        minzoom: 13,
        paint: { 'circle-color': '#000', 'circle-opacity': 0, 'circle-radius': routeHitRadiusExpression(true) as any }
      },
      {
        id: 'route-hit-vl',
        type: 'circle',
        source: VL_ROUTES_SOURCE,
        minzoom: 13,
        paint: {
          'circle-color': '#000',
          'circle-opacity': 0,
          'circle-radius': vlHitRadiusExpression(true)
        }
      },

      // ─── hierarchy labels: areas/sectors -> route names directly ──
      ...areaLabelLayers(maxRank),
      {
        id: 'route-label-base',
        type: 'symbol',
        source: CLIMBING,
        'source-layer': 'routes',
        minzoom: 18,
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Regular'],
          'text-size': 11,
          'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
          'text-radial-offset': 1.15,
          'text-justify': 'auto'
        },
        paint: {
          'text-color': '#202020',
          'text-halo-color': 'rgba(255,255,255,0.9)',
          'text-halo-width': 1.5,
          'text-opacity': BASE_ONLY_OPACITY
        }
      },
      {
        id: 'route-label-vl',
        type: 'symbol',
        source: VL_ROUTES_SOURCE,
        minzoom: 18,
        layout: {
          'text-field': ['get', 'name'],
          'text-font': ['Noto Sans Regular'],
          'text-size': 11,
          'text-variable-anchor': ['top', 'bottom', 'left', 'right'],
          'text-radial-offset': 1.15,
          'text-justify': 'auto',
          // Classics win label collision placement first.
          'symbol-sort-key': ['-', 0, ['coalesce', ['get', 'ascents'], 0]]
        },
        paint: {
          'text-color': '#202020',
          'text-halo-color': 'rgba(255,255,255,0.9)',
          'text-halo-width': 1.5
        }
      }
    ]
  }
}
