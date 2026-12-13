import * as maplibregl from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url'
import { Protocol } from 'pmtiles'
import { CLIMBING_METADATA_URL, CLIMBING_PMTILES_URL, INITIAL_VIEW } from './config'
import { recoverSourceOnFailure, resilientProtocol } from './pmtilesProtocol'
import {
  AREA_LABEL_LAYERS,
  BOULDER_INTERACTIVE_LAYERS,
  buildStyle,
  ROUTE_INTERACTIVE_LAYERS
} from './style'
import { openArea, openBoulder, openProblem, hideSidebar, setNavigator } from './sidebar'
import { initSearch } from './search'
import { setSelectionMap } from './selection'
import { initBackgroundControl } from './background'
import { applyVlFeatureStates, initVlLegendControl, loadVlData } from './vl'
import { registerMapIcons } from './mapIcons'
import { initFilterControl } from './filter'

// Register the pmtiles:// protocol so MapLibre can read our static archive.
// Transient network failures are retried; see src/pmtilesProtocol.ts.
const protocol = new Protocol({ metadata: true })
maplibregl.addProtocol('pmtiles', resilientProtocol(protocol) as any)

// Explicitly point MapLibre at its worker. Without this, Vite's dep optimizer
// resolves the worker relative to the pre-bundled module (node_modules/.vite/deps)
// and the map fails to load any vector tiles. `?worker&url` routes the worker
// through Vite's worker pipeline, emitting a self-contained chunk in production.
maplibregl.setWorkerUrl(workerUrl)

async function start(): Promise<void> {
  // Area zoom bands are anchored to the deepest level that actually exists, so
  // read the (tiny) metadata first. If it is unavailable the map still renders
  // with a single-level band layout.
  let maxRank = 1
  let updated: string | undefined
  try {
    const response = await fetch(CLIMBING_METADATA_URL, { signal: AbortSignal.timeout(5000) })
    if (response.ok) {
      const metadata = (await response.json()) as { updated?: string; maxRank?: number }
      if (Number.isFinite(metadata.maxRank)) maxRank = metadata.maxRank!
      if (/^\d{4}-\d{2}-\d{2}$/.test(metadata.updated ?? '')) updated = metadata.updated
    }
  } catch {
    /* The map remains usable if update metadata is unavailable. */
  }

  const map = new maplibregl.Map({
    container: 'map',
    style: buildStyle(maxRank),
    center: INITIAL_VIEW.center,
    zoom: INITIAL_VIEW.zoom,
    minZoom: INITIAL_VIEW.minZoom,
    maxZoom: INITIAL_VIEW.maxZoom,
    hash: true,
    canvasContextAttributes: { preserveDrawingBuffer: true },
    attributionControl: false
  })

  // Register custom SDF icons & granite pattern eagerly as soon as the style loads.
  map.on('style.load', () => registerMapIcons(map))
  map.on('styleimagemissing', () => registerMapIcons(map))

  setSelectionMap(map)
  recoverSourceOnFailure(map, 'climbing', CLIMBING_PMTILES_URL)
  initBackgroundControl(map)

  // The update date belongs in the attribution bar rather than in a separate
  // map control.
  if (updated) {
    const attributionDate = document.getElementById('tile-attribution-date') as HTMLTimeElement | null
    if (attributionDate) {
      attributionDate.dateTime = updated
      attributionDate.textContent = updated
    }
  }

  map.addControl(new maplibregl.ScaleControl({ unit: 'metric' }), 'bottom-left')
  map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right')

  initSearch()
  initFilterControl(map)
  initVlLegendControl(map)

  // Load Vertical Life (8a.nu) ascent & rating enrichment in the background and
  // push ascent counts into MapLibre feature-state so route dots scale smoothly.
  const vlPromise = loadVlData()
  const syncVlStates = () => {
    void vlPromise.then(dataset => {
      if (map.isStyleLoaded()) applyVlFeatureStates(map, dataset)
    })
  }
  map.on('load', syncVlStates)
  map.on('sourcedata', event => {
    if (event.sourceId === 'climbing' && event.sourceDataType === 'metadata') syncVlStates()
  })

  // Store for debugging
  ;(window as any).__map = map

  setNavigator((lon, lat, zoom) => {
    map.flyTo({ center: [lon, lat], zoom, essential: true })
  })

  map.on('load', () => {
    const interactiveLayers = [
      ...ROUTE_INTERACTIVE_LAYERS,
      ...BOULDER_INTERACTIVE_LAYERS,
      ...AREA_LABEL_LAYERS
    ]
    for (const l of interactiveLayers) {
      if (!map.getLayer(l)) continue
      map.on('mouseenter', l, () => (map.getCanvas().style.cursor = 'pointer'))
      map.on('mouseleave', l, () => (map.getCanvas().style.cursor = ''))
    }
  })

  map.on('click', (e) => {
    const openFeature = (feature: maplibregl.MapGeoJSONFeature, open: (id: number) => void) => {
      const id = Number(feature.properties?.osm_id)
      if (Number.isFinite(id)) open(id)
    }

    // Area/sector names win over route markers, which win over physical rocks.
    const areaHits = map.queryRenderedFeatures(e.point, { layers: AREA_LABEL_LAYERS })
    if (areaHits.length > 0) {
      openFeature(areaHits[0], id => void openArea(id))
      return
    }

    const activeRouteLayers = ROUTE_INTERACTIVE_LAYERS.filter(l => map.getLayer(l))
    const routeHits = map.queryRenderedFeatures(e.point, { layers: activeRouteLayers })
    if (routeHits.length > 0) {
      openFeature(routeHits[0], id => void openProblem(id))
      return
    }

    // A physical rock linked to a boulder opens that boulder's relationship view.
    // Orphan rocks are inert.
    const activeBoulderLayers = BOULDER_INTERACTIVE_LAYERS.filter(l => map.getLayer(l))
    const rockHits = map.queryRenderedFeatures(e.point, { layers: activeBoulderLayers })
    if (rockHits.length > 0) {
      const sector = Number(rockHits[0].properties?.sector)
      if (Number.isFinite(sector) && sector >= 0) void openBoulder(sector)
      return
    }

    hideSidebar()
  })
}

void start()
