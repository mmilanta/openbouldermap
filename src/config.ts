// Central config: tile source URLs, initial view, zoom range.

// Initial map view — world overview. Areas appear first, followed by sectors,
// then physical boulders and problems as the user zooms in.
export const INITIAL_VIEW = {
  center: [8.22, 46.82] as [number, number],
  zoom: 3,
  minZoom: 1,
  maxZoom: 22
}

// Street map is the default background for browsers without a saved choice.
export const SATELLITE_TILES =
  'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'

// Node-based tests import this module outside Vite.
const baseUrl = import.meta.env?.BASE_URL || '/'

// The climbing-only PMTiles archive is served as a static file.
const origin = typeof location !== 'undefined' ? location.origin : ''
export const CLIMBING_PMTILES_URL = `pmtiles://${origin}${baseUrl}tiles/climbing.pmtiles`
export const CLIMBING_METADATA_URL = `${baseUrl}tiles/climbing-metadata.json`
// Static hierarchy index (area tree + boulders + problems), generated from the
// same PBF as the tiles by scripts/build-hierarchy.py. It is the viewer's only
// data source beyond the tiles: search, area/boulder panels and route details
// all read from it, so the viewer never calls the live OSM API.
export const CLIMBING_INDEX_URL = `${baseUrl}tiles/climbing-index.json`
