#!/usr/bin/env node
// Snap coordinates in tiles/vl-data.json to the exact full-precision route
// coordinates stored inside tiles/climbing.pmtiles so VL route markers align
// pixel-for-pixel with boulder perimeter vertices (avoiding the 5-decimal
// rounding drift of up to ~0.65m from climbing-index.json).

import fs from 'node:fs'
import { createRequire } from 'node:module'
import { PMTiles } from 'pmtiles'
import { PbfReader } from 'pbf'

const require = createRequire(import.meta.url)
const { VectorTile } = require('@mapbox/vector-tile')

const PMTILES_PATH = process.argv[2] || 'tiles/climbing.pmtiles'
const VL_PATH = process.argv[3] || 'tiles/vl-data.json'

class FileSource {
  constructor(fd) { this.fd = fd }
  getKey() { return PMTILES_PATH }
  async getBytes(offset, length) {
    const buf = Buffer.alloc(length)
    fs.readSync(this.fd, buf, 0, length, offset)
    return { data: buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength) }
  }
}

function lonLatToTile(lon, lat, z) {
  const n = 1 << z
  const x = Math.floor(((lon + 180) / 360) * n)
  const rad = (lat * Math.PI) / 180
  const y = Math.floor(((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) * n)
  return [x, y]
}

const vl = JSON.parse(fs.readFileSync(VL_PATH, 'utf8'))
const fd = fs.openSync(PMTILES_PATH, 'r')
const pm = new PMTiles(new FileSource(fd))
const header = await pm.getHeader()
const z = header.maxZoom

// Group matched problems by the z-max tile containing their approximate coord
// (plus immediate neighbors if close to a tile boundary).
const tileCoords = new Set()
for (const entry of Object.values(vl.problems)) {
  if (typeof entry.lon !== 'number' || typeof entry.lat !== 'number') continue
  const [tx, ty] = lonLatToTile(entry.lon, entry.lat, z)
  tileCoords.add(`${tx}/${ty}`)
  // Check neighboring tiles in case 5-decimal rounding crossed a tile seam
  for (const dx of [-1, 0, 1]) {
    for (const dy of [-1, 0, 1]) {
      if (dx === 0 && dy === 0) continue
      tileCoords.add(`${tx + dx}/${ty + dy}`)
    }
  }
}

const exactById = new Map()
for (const key of tileCoords) {
  const [x, y] = key.split('/').map(Number)
  const tile = await pm.getZxy(z, x, y)
  if (!tile) continue
  const vt = new VectorTile(new PbfReader(new Uint8Array(tile.data)))
  const layer = vt.layers.routes
  if (!layer) continue
  for (let i = 0; i < layer.length; i++) {
    const f = layer.feature(i)
    const id = String(f.properties.osm_id)
    if (!vl.problems[id] || exactById.has(id)) continue
    const gj = f.toGeoJSON(x, y, z)
    if (gj.geometry?.type === 'Point') {
      exactById.set(id, gj.geometry.coordinates)
    }
  }
}
fs.closeSync(fd)

let updated = 0
let maxShiftM = 0
for (const [id, entry] of Object.entries(vl.problems)) {
  const coords = exactById.get(id)
  if (!coords) continue
  const [tlon, tlat] = coords
  if (typeof entry.lon === 'number' && typeof entry.lat === 'number') {
    const rad = (tlat * Math.PI) / 180
    const shift = Math.hypot((tlon - entry.lon) * 111320 * Math.cos(rad), (tlat - entry.lat) * 111320)
    if (shift > maxShiftM) maxShiftM = shift
  }
  entry.lon = Number(tlon.toFixed(7))
  entry.lat = Number(tlat.toFixed(7))
  updated++
}

fs.writeFileSync(VL_PATH, JSON.stringify(vl))
console.error(`Snapped ${updated}/${Object.keys(vl.problems).length} VL route coordinates to PMTiles z${z} (max shift fixed: ${maxShiftM.toFixed(2)}m) -> ${VL_PATH}`)
