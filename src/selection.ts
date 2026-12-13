// Map-side route selection highlight.
//
// The selected route keeps its grade colour but gets a thicker, darker border.
// Selection is driven through MapLibre feature state so the paint properties
// live in style.ts and the highlight moves/clears with the feature itself.

import type * as maplibregl from 'maplibre-gl'
import { VL_ROUTES_SOURCE } from './vl'

let map: maplibregl.Map | undefined
let selectedRouteId: number | undefined

export function setSelectionMap(instance: maplibregl.Map): void {
  map = instance
}

function setSelectedState(id: number, selected: boolean): void {
  if (!map) return
  if (map.getSource('climbing')) {
    if (selected) {
      map.setFeatureState({ source: 'climbing', sourceLayer: 'routes', id }, { selected: true })
    } else {
      map.removeFeatureState({ source: 'climbing', sourceLayer: 'routes', id }, 'selected')
    }
  }
  if (map.getSource(VL_ROUTES_SOURCE)) {
    if (selected) {
      map.setFeatureState({ source: VL_ROUTES_SOURCE, id }, { selected: true })
    } else {
      map.removeFeatureState({ source: VL_ROUTES_SOURCE, id }, 'selected')
    }
  }
}

export function selectRoute(osmId: number | undefined): void {
  if (!map || !map.isStyleLoaded()) return

  if (selectedRouteId !== undefined) {
    setSelectedState(selectedRouteId, false)
  }

  selectedRouteId = osmId !== undefined && Number.isFinite(osmId) ? osmId : undefined

  if (selectedRouteId !== undefined) {
    setSelectedState(selectedRouteId, true)
  }
}
