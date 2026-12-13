// Procedural razor-sharp SDF diamond marker and seamless granite texture pattern.
//
// MapLibre SDF images encode signed distance in the alpha channel with cutoff
// 0.75 (alpha = 191 is the shape edge, < 191 outside, > 191 inside).

import type { Map as LibreMap } from 'maplibre-gl'

const SDF_CUTOFF = 0.75
const SDF_RADIUS = 8

interface RawImage {
  width: number
  height: number
  data: Uint8Array
}

function buildSdf(width: number, height: number, distFn: (x: number, y: number) => number): RawImage {
  const data = new Uint8Array(width * height * 4)
  const cx = (width - 1) / 2
  const cy = (height - 1) / 2
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const d = distFn(x - cx, y - cy)
      const norm = SDF_CUTOFF - d / SDF_RADIUS
      const alpha = Math.max(0, Math.min(255, Math.round(norm * 255)))
      const idx = (y * width + x) * 4
      data[idx] = 255
      data[idx + 1] = 255
      data[idx + 2] = 255
      data[idx + 3] = alpha
    }
  }
  return { width, height, data }
}

/** Exact 2D signed distance to an axis-aligned rounded box of half-size (bx, by) and corner radius r. */
function sdRoundedBox(x: number, y: number, bx: number, by: number, r: number): number {
  const qx = Math.abs(x) - bx + r
  const qy = Math.abs(y) - by + r
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r
}

/** Seamless tileable subtle granite mineral grain + fine topographic hatch pattern. */
function buildGranitePattern(size = 64): RawImage {
  const data = new Uint8Array(size * size * 4)
  const hash = (x: number, y: number) => {
    let n = Math.imul(x & (size - 1), 374761393) + Math.imul(y & (size - 1), 668265263)
    n = Math.imul(n ^ (n >>> 13), 1274126177)
    return ((n ^ (n >>> 16)) >>> 0) / 4294967295
  }

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const idx = (y * size + x) * 4
      const h = hash(x, y)
      const diag = (x + y) % 8 === 0 && (x % 4 < 2)
      if (diag) {
        data[idx] = 28
        data[idx + 1] = 25
        data[idx + 2] = 21
        data[idx + 3] = 26
      } else if (h > 0.93) {
        data[idx] = 255
        data[idx + 1] = 252
        data[idx + 2] = 244
        data[idx + 3] = 44
      } else if (h < 0.08) {
        data[idx] = 24
        data[idx + 1] = 22
        data[idx + 2] = 19
        data[idx + 3] = 38
      }
    }
  }
  return { width: size, height: size, data }
}

export function registerMapIcons(map: LibreMap): void {
  if (!map.hasImage('marker-diamond')) {
    map.addImage(
      'marker-diamond',
      buildSdf(56, 56, (x, y) => {
        const rx = (x + y) * Math.SQRT1_2
        const ry = (y - x) * Math.SQRT1_2
        return sdRoundedBox(rx, ry, 14.5, 14.5, 2.8)
      }),
      { sdf: true, pixelRatio: 2 }
    )
  }

  if (!map.hasImage('pattern-granite')) {
    map.addImage('pattern-granite', buildGranitePattern(64), { pixelRatio: 2 })
  }
}
