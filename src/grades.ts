// Boulder route grades.
//
// The app renders two scales with their own colors: Fontainebleau
// (`climbing:grade:font`) and Hueco / V (`climbing:grade:hueco`). No grade is
// ever converted into another scale; the two color tables below just happen to
// share the same green→red ramp, which is a purely visual choice. Any other
// `climbing:grade:*` scale (e.g. `fb`, `uiaa`, `french`) is shown in neutral
// gray so it is still visible without pretending to understand it.

export type RGB = string

export const UNKNOWN_GRADE_COLOR = '#9e9e9e'

// Canonical uppercase Font grades as they appear (or should appear) in the
// `climbing:grade:font` OSM tag.
export const GRADE_COLORS: Record<string, RGB> = {
  '1': '#2e7d32', '2': '#2e7d32', '2+': '#2e7d32',
  '3': '#2e7d32', '3+': '#2e7d32', '3A': '#2e7d32', '3B': '#2e7d32', '3C': '#2e7d32',
  '4': '#43a047', '4+': '#43a047', '4A': '#43a047', '4B': '#43a047', '4C': '#43a047',
  '5': '#7cb342', '5+': '#7cb342',
  '5A': '#7cb342', '5A+': '#7cb342', '5B': '#7cb342', '5B+': '#7cb342',
  '5C': '#c0ca33', '5C+': '#c0ca33', '6A': '#c0ca33',
  '6A+': '#fdd835', '6B': '#fdd835',
  '6B+': '#ffb300', '6C': '#ffb300',
  '6C+': '#fb8c00', '7A': '#fb8c00',
  '7A+': '#f4511e', '7B': '#f4511e',
  '7B+': '#e53935', '7C': '#e53935',
  '7C+': '#b71c1c', '8A': '#b71c1c', '8A+': '#b71c1c',
  '8B': '#b71c1c', '8B+': '#b71c1c', '8C': '#b71c1c', '8C+': '#b71c1c',
  '9A': '#b71c1c'
}

// Canonical uppercase Hueco (V) grades.
export const HUECO_GRADE_COLORS: Record<string, RGB> = {
  'VB': '#2e7d32', 'V0-': '#2e7d32', 'V0': '#43a047', 'V0+': '#43a047',
  'V1': '#7cb342', 'V1+': '#7cb342',
  'V2': '#7cb342', 'V2+': '#7cb342',
  'V3': '#c0ca33', 'V3+': '#c0ca33',
  'V4': '#fdd835', 'V4+': '#fdd835',
  'V5': '#ffb300', 'V5+': '#ffb300',
  'V6': '#fb8c00', 'V6+': '#fb8c00',
  'V7': '#f4511e', 'V7+': '#f4511e',
  'V8': '#e53935', 'V8+': '#e53935',
  'V9': '#b71c1c', 'V9+': '#b71c1c',
  'V10': '#b71c1c', 'V11': '#b71c1c', 'V12': '#b71c1c', 'V13': '#b71c1c',
  'V14': '#b71c1c', 'V15': '#b71c1c', 'V16': '#b71c1c', 'V17': '#b71c1c'
}

export interface GradeSystem {
  key: string
  label: string
  // Present only for the scales we color; absent scales fall back to gray.
  colors?: Record<string, RGB>
}

// Order matters: the first matching colored system drives the route dot color.
export const GRADE_SYSTEMS: GradeSystem[] = [
  { key: 'climbing:grade:hueco', label: 'Hueco', colors: HUECO_GRADE_COLORS },
  { key: 'climbing:grade:font', label: 'Font', colors: GRADE_COLORS },
  { key: 'climbing:grade:fb', label: 'fb' },
  { key: 'climbing:grade:uiaa', label: 'UIAA' },
  { key: 'climbing:grade:french', label: 'French' },
  { key: 'climbing:grade:saxon', label: 'Saxon' },
  { key: 'climbing:grade:polish', label: 'Polish' },
  { key: 'climbing:grade:yds_class', label: 'YDS' },
  { key: 'climbing:grade:norwegian', label: 'Norwegian' }
]

export interface Grade {
  system: GradeSystem
  value: string
  color: RGB
  // True for the two first-class scales (Hueco, Font); false for gray scales.
  nice: boolean
}

/** Extract the primary grade token before any `/` (e.g. "7A+/7B" -> "7A+"). */
export function primaryGrade(value: string): string {
  const slash = value.indexOf('/')
  return (slash >= 0 ? value.slice(0, slash) : value).trim().toUpperCase()
}

export function gradeSystemColor(system: GradeSystem, value: string): RGB {
  if (!system.colors) return UNKNOWN_GRADE_COLOR
  const direct = system.colors[value.trim().toUpperCase()]
  if (direct) return direct
  // Support slash grades like "7A+/7B", "6C+/7A", "V3/V4"
  if (value.includes('/')) {
    for (const part of value.split('/')) {
      const hit = system.colors[part.trim().toUpperCase()]
      if (hit) return hit
    }
  }
  return UNKNOWN_GRADE_COLOR
}

/** Every grade present on a tag bag, in GRADE_SYSTEMS order. */
export function gradesFromTags(tags: Record<string, any>): Grade[] {
  const grades: Grade[] = []
  for (const system of GRADE_SYSTEMS) {
    const raw = tags[system.key]
    if (raw === undefined || raw === null) continue
    const value = String(raw).trim()
    if (!value) continue
    grades.push({ system, value, color: gradeSystemColor(system, value), nice: !!system.colors })
  }
  return grades
}

/** Human-readable chip text: bare value for nice scales, labelled otherwise. */
export function gradeLabel(grade: Grade): string {
  return grade.nice ? grade.value : `${grade.system.label} ${grade.value}`
}

/** Route dot color: Hueco, then Font, then gray. Purely visual, no conversion. */
export function routeGradeColor(tags: Record<string, any>): RGB {
  for (const system of GRADE_SYSTEMS) {
    if (!system.colors) continue
    const raw = tags[system.key]
    if (raw === undefined || raw === null || !String(raw).trim()) continue
    return gradeSystemColor(system, String(raw))
  }
  return UNKNOWN_GRADE_COLOR
}

/** MapLibre expression returning the uppercase base grade before any `/` (e.g. "7A+/7B" -> "7A+"). */
export function primaryGradeExpression(strExpr: any[]): any[] {
  return [
    'let', 'g', ['upcase', ['to-string', strExpr]],
    [
      'let', 'slash', ['index-of', '/', ['var', 'g']],
      [
        'case',
        ['>=', ['var', 'slash'], 0],
        ['slice', ['var', 'g'], 0, ['var', 'slash']],
        ['var', 'g']
      ]
    ]
  ]
}

function matchExpression(property: string, colors: Record<string, RGB>): any[] {
  const expr: any[] = ['match', primaryGradeExpression(['get', property])]
  for (const [grade, color] of Object.entries(colors)) expr.push(grade, color)
  expr.push(UNKNOWN_GRADE_COLOR)
  return expr
}

/** MapLibre expression: Hueco color, else Font color, else unknown gray. */
export function routeGradeColorExpression() {
  return [
    'case',
    ['has', 'climbing:grade:hueco'], matchExpression('climbing:grade:hueco', HUECO_GRADE_COLORS),
    ['has', 'climbing:grade:font'], matchExpression('climbing:grade:font', GRADE_COLORS),
    UNKNOWN_GRADE_COLOR
  ]
}

// Ordered canonical grades for range filtering (0 = easiest, higher = harder).
export const FILTER_GRADES: string[] = [
  '3', '4', '4+', '5', '5+',
  '6A', '6A+', '6B', '6B+', '6C', '6C+',
  '7A', '7A+', '7B', '7B+', '7C', '7C+',
  '8A', '8A+', '8B', '8B+', '8C', '8C+', '9A'
]

const FONT_FILTER_RANK: Record<string, number> = {
  '1': 0, '2': 0, '2+': 0, '3': 0, '3+': 0, '3A': 0, '3B': 0, '3C': 0,
  '4': 1, '4A': 1, '4B': 1, '4C': 1, '4+': 2,
  '5': 3, '5A': 3, '5A+': 3, '5B': 3, '5B+': 3, '5+': 4, '5C': 4, '5C+': 4,
  '6A': 5, '6A+': 6, '6B': 7, '6B+': 8, '6C': 9, '6C+': 10,
  '7A': 11, '7A+': 12, '7B': 13, '7B+': 14, '7C': 15, '7C+': 16,
  '8A': 17, '8A+': 18, '8B': 19, '8B+': 20, '8C': 21, '8C+': 22, '9A': 23
}

// Approximate Hueco placement on the same filter index so V-graded areas remain filterable.
const HUECO_FILTER_RANK: Record<string, number> = {
  'VB': 0, 'V0-': 1, 'V0': 1, 'V0+': 2,
  'V1': 3, 'V1+': 3, 'V2': 4, 'V2+': 4,
  'V3': 5, 'V3+': 6, 'V4': 7, 'V4+': 8, 'V5': 9, 'V5+': 10,
  'V6': 11, 'V6+': 11, 'V7': 12, 'V7+': 12, 'V8': 13, 'V8+': 14,
  'V9': 15, 'V9+': 15, 'V10': 16, 'V11': 17, 'V12': 18, 'V13': 19,
  'V14': 20, 'V15': 21, 'V16': 22, 'V17': 23
}

/** Numeric filter rank for a Font or Hueco grade string (or -1 if unknown). */
export function filterGradeRank(font?: string | null, hueco?: string | null): number {
  if (font) {
    const r = FONT_FILTER_RANK[primaryGrade(font)]
    if (r !== undefined) return r
  }
  if (hueco) {
    const r = HUECO_FILTER_RANK[primaryGrade(hueco)]
    if (r !== undefined) return r
  }
  return -1
}

function rankMatchExpression(property: string, table: Record<string, number>): any[] {
  const expr: any[] = ['match', primaryGradeExpression(['get', property])]
  for (const [grade, rank] of Object.entries(table)) expr.push(grade, rank)
  expr.push(-1)
  return expr
}

/** MapLibre expression returning the numeric filter rank (0..23) or -1 if ungraded. */
export function routeGradeRankExpression(): any[] {
  return [
    'case',
    ['has', 'climbing:grade:font'], rankMatchExpression('climbing:grade:font', FONT_FILTER_RANK),
    ['has', 'climbing:grade:hueco'], rankMatchExpression('climbing:grade:hueco', HUECO_FILTER_RANK),
    -1
  ]
}
