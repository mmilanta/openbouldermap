// Sidebar rendering for the bouldering hierarchy.
//
// All data comes from the static hierarchy index (src/hierarchy.ts); the viewer
// never calls the live OSM API.
//
//   area  -> immediate sub-areas and boulders, each with its contents
//   boulder -> its problems, grouped by photo
//   problem -> full route detail with the photo/path overlay

import { parsePath, renderPhotoBlock, wikimediaUrl } from './photos'
import { gradesFromTags, gradeLabel, routeGradeColor, type Grade } from './grades'
import { groupLabelFor, isHierarchyLoaded, loadHierarchy, type Area, type Hierarchy, type Problem, type Sector } from './hierarchy'
import { selectRoute } from './selection'
import { safeExternalUrl } from './urls'
import { formatAscents, formatRating, getVlProblem, onVlDataLoaded, type VlProblem } from './vl'
import { computeAreaStats, type AreaGradeHistogram, type AreaProblemContext } from './areaStats'

function el(tag: string, cls = '', text = ''): HTMLElement {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

function row(label: string, value: string): HTMLElement {
  const d = el('div', 'field')
  d.append(el('div', 'field-label', label), el('div', 'field-value', value))
  return d
}

function osmPermalink(lat: number, lon: number, zoom = 18): string {
  return `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=${zoom}/${lat}/${lon}`
}

function osmEditLink(lat: number, lon: number): string {
  return `https://www.openstreetmap.org/edit?editor=id#map=18/${lat}/${lon}`
}

const sidebarEl = document.getElementById('sidebar')!
const contentEl = document.getElementById('sidebar-content')!
document.getElementById('sidebar-close')!.addEventListener('click', hideSidebar)

// Clicking a hierarchy item flies to the zoom where that item is actually
// shown: a problem at its name zoom, a boulder in its label band, and an area
// at the middle of its band (band 0 = deepest).
const BOULDER_ZOOM = 18
const PROBLEM_ZOOM = 20
const areaZoom = (band: number): number => Math.max(3, 16 - 2 * band)

let navigator: ((lon: number, lat: number, zoom: number) => void) | undefined

export function setNavigator(fn: (lon: number, lat: number, zoom: number) => void): void {
  navigator = fn
}

// Every open/close bumps this token, so a slow index load never reopens the
// sidebar after it was closed or replaced by a newer selection.
let requestToken = 0
let rerenderCurrent: (() => void) | undefined

onVlDataLoaded(() => {
  if (!sidebarEl.classList.contains('hidden')) rerenderCurrent?.()
})

export function hideSidebar(): void {
  requestToken++
  rerenderCurrent = undefined
  selectRoute(undefined)
  sidebarEl.classList.add('hidden')
}

function problemProps(problem: Problem): Record<string, string> {
  return { name: problem.name, ...problem.grades }
}

function gradeChip(grade: Grade): HTMLElement {
  const chip = document.createElement('span')
  chip.className = 'grade-chip'
  chip.textContent = gradeLabel(grade)
  chip.title = grade.system.label
  return chip
}

function gradeBadge(grade: Grade): HTMLElement {
  const badge = document.createElement('span')
  badge.className = 'sector-route-grade'
  badge.textContent = gradeLabel(grade)
  badge.title = grade.system.label
  return badge
}

// ---- breadcrumb -----------------------------------------------------

interface Crumb { label: string; onClick?: () => void }

function breadcrumb(items: Crumb[]): HTMLElement {
  const nav = el('nav', 'breadcrumb')
  items.forEach((item, index) => {
    if (index > 0) nav.appendChild(el('span', 'breadcrumb-sep', '›'))
    const button = document.createElement('button')
    button.type = 'button'
    button.className = index === items.length - 1 ? 'breadcrumb-link current' : 'breadcrumb-link'
    button.textContent = item.label
    if (item.onClick) button.addEventListener('click', item.onClick)
    nav.appendChild(button)
  })
  return nav
}

function areaCrumbs(hierarchy: Hierarchy, areaId: number, onNavigate: (id: number) => void): Crumb[] {
  return hierarchy.areaPath(areaId).map(area => ({
    label: area.name || 'Unnamed area',
    onClick: () => onNavigate(area.id)
  }))
}

// ---- rows -----------------------------------------------------------

function hierarchyContent(label: string, kind: string, meta: string): HTMLElement[] {
  const main = el('span', 'hierarchy-main')
  main.appendChild(el('span', 'hierarchy-name', label))
  if (meta) main.appendChild(el('span', 'hierarchy-meta', meta))

  const right = el('span', 'hierarchy-right')
  right.append(el('span', 'search-result-kind', kind), el('span', 'sector-route-arrow', '→'))

  return [main, right]
}

function hierarchyRow(label: string, kind: string, meta: string, onOpen: () => void): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = 'sector-route hierarchy-row'
  button.append(...hierarchyContent(label, kind, meta))
  button.addEventListener('click', onOpen)
  return button
}

// A boulder in an area list is a box: its header opens the boulder, and every
// problem inside is listed beneath it, one per line, with its grade.
function boulderGroup(hierarchy: Hierarchy, sector: Sector): HTMLElement {
  const group = el('div', 'hierarchy-group')

  const header = document.createElement('button')
  header.type = 'button'
  header.className = 'hierarchy-boulder'
  const kind = groupLabelFor('s', sector.rock !== null)
  header.append(...hierarchyContent(sector.name || 'Unnamed boulder', kind, ''))
  header.addEventListener('click', () => void openBoulder(sector.id, true))
  group.appendChild(header)

  const problems = sector.problems.map(index => hierarchy.problems[index]).filter(Boolean)
  if (problems.length) {
    const list = el('div', 'hierarchy-problems')
    for (const problem of problems) {
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'hierarchy-problem'
      const right = el('span', 'hierarchy-problem-right')
      const vl = getVlProblem(problem.id)
      if (vl && vl.ascents > 0) {
        const asc = el('span', 'vl-badge', `${formatAscents(vl.ascents)}▲`)
        asc.title = `${vl.ascents} ascents on Vertical Life`
        right.appendChild(asc)
      }
      const grades = gradesFromTags(problemProps(problem)).map(grade => gradeLabel(grade))
      right.appendChild(el('span', 'grade', grades.join(' · ') || '—'))
      button.append(
        el('span', 'name', problem.name || 'Untitled problem'),
        right
      )
      button.addEventListener('click', () => void openProblem(problem.id, true))
      list.appendChild(button)
    }
    group.appendChild(list)
  }

  return group
}

function sectorVlAscents(hierarchy: Hierarchy, sector: Sector): number {
  let total = 0
  for (const index of sector.problems) {
    const p = hierarchy.problems[index]
    if (p) total += getVlProblem(p.id)?.ascents ?? 0
  }
  return total
}

function areaVlAscents(hierarchy: Hierarchy, area: Area, seen = new Set<number>()): number {
  if (seen.has(area.id)) return 0
  seen.add(area.id)
  let total = 0
  for (const sid of area.sectors) {
    const s = hierarchy.sectorById.get(sid)
    if (s) total += sectorVlAscents(hierarchy, s)
  }
  for (const cid of area.areas) {
    const c = hierarchy.areaById.get(cid)
    if (c) total += areaVlAscents(hierarchy, c, seen)
  }
  return total
}

function plural(count: number, singular: string, pluralWord = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : pluralWord}`
}

function areaContents(hierarchy: Hierarchy, area: Area): string {
  const parts: string[] = []
  if (area.areas.length) parts.push(plural(area.areas.length, 'sub-area'))
  if (area.sectors.length) parts.push(plural(area.sectors.length, 'boulder'))
  const ascents = areaVlAscents(hierarchy, area)
  if (ascents > 0) parts.push(`${formatAscents(ascents)} VL ascents`)
  return parts.join(' · ')
}

// ---- area histograms & popular boulders -----------------------------

function shouldShowAxisTick(index: number, labels: string[], scale: 'font' | 'hueco'): boolean {
  const n = labels.length
  if (n <= 10) return true
  const label = labels[index]
  if (scale === 'font') {
    // Avoid placing "5" right next to the wider "≤4+" tick.
    if (label === '5' && labels[index - 1] === '≤4+') return false
    return /^(≤4\+|5|[6-9][AC])$/.test(label)
  }
  return index === 0 || index === n - 1 || index % 2 === 0
}

function renderAreaHistograms(hist: AreaGradeHistogram): HTMLElement {
  const card = el('section', 'area-hist-card')
  const labels = hist.bins.map(b => b.label)
  const hasAscents = hist.totalAscents > 0

  const peakProb = hist.bins.reduce((best, b) => (b.problems > best.problems ? b : best), hist.bins[0])
  const peakAsc = hasAscents
    ? hist.bins.reduce((best, b) => (b.ascents > best.ascents ? b : best), hist.bins[0])
    : undefined

  const defaultReadout = peakAsc
    ? `Peak: ${peakProb.label} (${peakProb.problems}) · Most climbed: ${peakAsc.label} (${formatAscents(peakAsc.ascents)})`
    : `Peak: ${peakProb.label} (${peakProb.problems} problems)`

  const readout = el('div', 'hist-readout', defaultReadout)
  const allCols: HTMLElement[][] = hist.bins.map(() => [])

  const setActive = (idx: number) => {
    allCols.forEach((cols, i) => {
      for (const c of cols) c.classList.toggle('active', i === idx)
    })
    if (idx < 0) {
      readout.textContent = defaultReadout
      return
    }
    const bin = hist.bins[idx]
    const probPct = hist.totalProblems > 0 ? Math.round((100 * bin.problems) / hist.totalProblems) : 0
    const parts = [`${bin.label}`, `${bin.problems} ${bin.problems === 1 ? 'problem' : 'problems'} (${probPct}%)`]
    if (hasAscents) {
      const ascPct = hist.totalAscents > 0 ? Math.round((100 * bin.ascents) / hist.totalAscents) : 0
      parts.push(`${bin.ascents.toLocaleString()} ascents (${ascPct}%)`)
    }
    readout.textContent = parts.join(' · ')
  }

  const buildChart = (title: string, summary: string, mode: 'problems' | 'ascents'): HTMLElement => {
    const block = el('div', 'hist-block')
    const head = el('div', 'hist-header')
    head.append(el('span', 'hist-title', title), el('span', 'hist-summary', summary))
    block.appendChild(head)

    const bars = el('div', 'hist-bars')
    bars.setAttribute('role', 'list')
    const maxVal = mode === 'problems' ? hist.maxProblems : hist.maxAscents

    hist.bins.forEach((bin, idx) => {
      const value = mode === 'problems' ? bin.problems : bin.ascents
      const col = document.createElement('button')
      col.type = 'button'
      col.className = 'hist-col'
      col.setAttribute('aria-label', `${bin.label}: ${value} ${mode}`)
      const bar = el('span', 'hist-bar')
      if (value > 0 && maxVal > 0) {
        const pct = Math.max(4, Math.round((100 * value) / maxVal))
        bar.style.height = `${pct}%`
        bar.style.backgroundColor = bin.color
      } else {
        bar.classList.add('empty')
      }
      col.appendChild(bar)
      col.addEventListener('mouseenter', () => setActive(idx))
      col.addEventListener('focus', () => setActive(idx))
      col.addEventListener('mouseleave', () => setActive(-1))
      col.addEventListener('blur', () => setActive(-1))
      allCols[idx].push(col)
      bars.appendChild(col)
    })

    block.appendChild(bars)
    return block
  }

  const problemSummary = hist.ungradedProblems > 0
    ? `${hist.totalProblems} graded (+${hist.ungradedProblems})`
    : `${hist.totalProblems} problems`
  card.appendChild(buildChart('Grades (problems)', problemSummary, 'problems'))

  if (hasAscents) {
    card.appendChild(buildChart('Grades (by VL ascents)', `${hist.totalAscents.toLocaleString()} ascents`, 'ascents'))
  }

  // Shared x-axis aligned cleanly under both bar charts.
  const axis = el('div', 'hist-axis')
  hist.bins.forEach((bin, idx) => {
    const tick = el('span', 'hist-tick')
    if (shouldShowAxisTick(idx, labels, hist.scale)) tick.textContent = bin.label
    axis.appendChild(tick)
  })
  card.append(axis, readout)
  return card
}

const POPULAR_INITIAL = 8
const POPULAR_EXPANDED = 20

function renderPopularBoulders(popular: AreaProblemContext[]): HTMLElement {
  const section = el('section', 'sector-routes popular-section')
  section.appendChild(el('h2', 'sector-routes-title', 'Most popular boulders'))

  const list = el('div', 'sector-route-list')
  let expanded = false

  const fill = () => {
    const limit = expanded ? Math.min(POPULAR_EXPANDED, popular.length) : Math.min(POPULAR_INITIAL, popular.length)
    const rows: HTMLElement[] = []
    for (let i = 0; i < limit; i++) {
      const item = popular[i]
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'sector-route popular-row'

      const left = el('span', 'popular-left')
      left.appendChild(el('span', 'popular-rank', String(i + 1)))

      const main = el('span', 'hierarchy-main')
      main.appendChild(el('span', 'hierarchy-name', item.problem.name || 'Untitled problem'))
      if (item.location) main.appendChild(el('span', 'hierarchy-meta', item.location))
      left.appendChild(main)

      const right = el('span', 'sector-route-right')
      if (item.vl) {
        const asc = el('span', 'vl-badge', `${formatAscents(item.vl.ascents)}▲`)
        asc.title = `${item.vl.ascents} ascents on Vertical Life`
        right.appendChild(asc)
        const stars = formatRating(item.vl.rating)
        if (stars) {
          const rating = el('span', 'vl-rating-inline', `★${stars}`)
          rating.title = `Average rating ${stars} / 5`
          right.appendChild(rating)
        }
      }
      const grades = gradesFromTags(problemProps(item.problem))
      if (grades.length) {
        right.appendChild(gradeBadge(grades[0]))
      } else if (item.vl?.grade) {
        right.appendChild(el('span', 'sector-route-grade', item.vl.grade))
      }

      button.append(left, right)
      button.addEventListener('click', () => void openProblem(item.problem.id, true))
      rows.push(button)
    }
    list.replaceChildren(...rows)
  }

  fill()
  section.appendChild(list)

  if (popular.length > POPULAR_INITIAL) {
    const maxShown = Math.min(POPULAR_EXPANDED, popular.length)
    const toggle = document.createElement('button')
    toggle.type = 'button'
    toggle.className = 'popular-more'
    const updateLabel = () => {
      toggle.textContent = expanded ? 'Show fewer' : `Show top ${maxShown}`
    }
    updateLabel()
    toggle.addEventListener('click', () => {
      expanded = !expanded
      fill()
      updateLabel()
    })
    section.appendChild(toggle)
  }

  return section
}

// ---- panels ---------------------------------------------------------

function renderArea(hierarchy: Hierarchy, area: Area): void {
  rerenderCurrent = () => renderArea(hierarchy, area)
  const crumbs = areaCrumbs(hierarchy, area.id, id => void openArea(id, true))
  const stats = computeAreaStats(hierarchy, area)
  const subtitleParts = ['Area']
  if (stats.totalProblems > 0) subtitleParts.push(plural(stats.totalProblems, 'problem'))
  if (stats.totalAscents > 0) subtitleParts.push(`${stats.totalAscents.toLocaleString()} VL ascents`)

  const nodes: HTMLElement[] = [
    breadcrumb(crumbs),
    el('h1', 'route-name', area.name || 'Unnamed area'),
    el('div', 'panel-type', subtitleParts.join(' · '))
  ]

  if (stats.histogram) nodes.push(renderAreaHistograms(stats.histogram))
  if (stats.popular.length) nodes.push(renderPopularBoulders(stats.popular))

  const children: Array<{ label: string; sort: number; element: HTMLElement }> = []
  for (const childId of area.areas) {
    const child = hierarchy.areaById.get(childId)
    if (!child) continue
    const label = child.name || 'Unnamed area'
    children.push({
      label,
      sort: child.areas.length + child.sectors.length,
      element: hierarchyRow(label, 'Area', areaContents(hierarchy, child), () => void openArea(child.id, true))
    })
  }
  for (const sectorId of area.sectors) {
    const sector = hierarchy.sectorById.get(sectorId)
    if (!sector) continue
    children.push({
      label: sector.name || 'Unnamed boulder',
      sort: sector.problems.length,
      element: boulderGroup(hierarchy, sector)
    })
  }
  children.sort((a, b) => b.sort - a.sort || a.label.localeCompare(b.label))

  const section = el('section', 'sector-routes')
  section.appendChild(el('h2', 'sector-routes-title', 'Contains'))
  if (!children.length) {
    section.appendChild(el('div', 'muted', 'Nothing mapped inside yet.'))
  } else {
    const list = el('div', 'sector-route-list')
    for (const child of children) list.appendChild(child.element)
    section.appendChild(list)
  }
  nodes.push(section)

  render(nodes)
}

function imageKey(value: string): string {
  return value.replace(/^File:/i, '').replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLocaleLowerCase()
}

function renderBoulder(hierarchy: Hierarchy, sector: Sector): void {
  rerenderCurrent = () => renderBoulder(hierarchy, sector)
  const totalAscents = sectorVlAscents(hierarchy, sector)
  const subtitleParts = [
    groupLabelFor('s', sector.rock !== null),
    plural(sector.problems.length, 'problem')
  ]
  if (totalAscents > 0) subtitleParts.push(`${totalAscents.toLocaleString()} VL ascents`)

  const nodes: HTMLElement[] = [
    breadcrumb([
      ...areaCrumbs(hierarchy, sector.parent, id => void openArea(id, true)),
      { label: sector.name || 'Unnamed boulder', onClick: () => void openBoulder(sector.id, true) }
    ]),
    el('h1', 'route-name', sector.name || 'Unnamed boulder'),
    el('div', 'panel-type', subtitleParts.join(' · '))
  ]

  const problems = sector.problems.map(index => hierarchy.problems[index]).filter(Boolean)
  const section = el('section', 'sector-routes boulder-routes')
  section.appendChild(el('h2', 'sector-routes-title', 'Problems'))

  if (!problems.length) {
    section.appendChild(el('div', 'muted', 'No problems mapped on this boulder yet.'))
    nodes.push(section)
    render(nodes)
    return
  }

  const sorted = [...problems].sort((a, b) =>
    imageKey(a.image).localeCompare(imageKey(b.image)) || a.name.localeCompare(b.name)
  )

  let previousImage: string | undefined
  let list: HTMLElement | undefined
  for (const problem of sorted) {
    const canonical = imageKey(problem.image)
    if (canonical !== previousImage) {
      previousImage = canonical
      if (problem.image.startsWith('File:')) {
        const sameImage = sorted.filter(other => imageKey(other.image) === canonical)
        const paths = sameImage.flatMap(other => {
          const points = parsePath(other.path)
          if (points.length < 2) return []
          return [{ points, color: routeGradeColor(problemProps(other)), key: String(other.id) }]
        })
        section.appendChild(renderPhotoBlock(problem.image, paths))
      }
      list = el('div', 'sector-route-list')
      section.appendChild(list)
    }

    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'sector-route'
    button.appendChild(el('span', 'sector-route-name', problem.name || 'Untitled problem'))

    const right = el('span', 'sector-route-right')
    const vl = getVlProblem(problem.id)
    if (vl) {
      if (vl.ascents > 0) {
        const asc = el('span', 'vl-badge', `${formatAscents(vl.ascents)}▲`)
        asc.title = `${vl.ascents} ascents on Vertical Life`
        right.appendChild(asc)
      }
      const stars = formatRating(vl.rating)
      if (stars) {
        const rating = el('span', 'vl-rating-inline', `★${stars}`)
        rating.title = `Average rating ${stars} / 5 on Vertical Life`
        right.appendChild(rating)
      }
    }
    for (const grade of gradesFromTags(problemProps(problem))) right.appendChild(gradeBadge(grade))
    button.appendChild(right)

    const highlight = (active: boolean) => {
      for (const line of section.querySelectorAll<SVGGElement>('.photo-route-line')) {
        line.classList.toggle('highlighted', active && line.dataset.routeKey === String(problem.id))
      }
    }
    button.addEventListener('mouseenter', () => highlight(true))
    button.addEventListener('mouseleave', () => highlight(false))
    button.addEventListener('focus', () => highlight(true))
    button.addEventListener('blur', () => highlight(false))
    button.addEventListener('click', () => void openProblem(problem.id, true))
    list!.appendChild(button)
  }

  nodes.push(section)
  render(nodes)
}

function renderVlSection(vl: VlProblem, problem: Problem): HTMLElement {
  const card = el('section', 'vl-card')

  const header = el('div', 'vl-card-header')
  header.appendChild(el('h2', 'vl-card-title', 'Vertical Life (8a.nu)'))
  const vlHref = safeExternalUrl(vl.url)
  if (vlHref) header.appendChild(link(vlHref, '8a.nu ↗'))
  card.appendChild(header)

  if (vl.match === 'fuzzy' && vl.name.toLowerCase() !== problem.name.toLowerCase()) {
    card.appendChild(el('div', 'vl-match-note', `Matched to “${vl.name}”`))
  }

  const stats = el('div', 'vl-stats')
  const statBox = (label: string, value: string, sub = '', extraClass = '') => {
    const box = el('div', `vl-stat ${extraClass}`.trim())
    box.append(el('div', 'vl-stat-value', value), el('div', 'vl-stat-label', label))
    if (sub) box.appendChild(el('div', 'vl-stat-sub', sub))
    return box
  }

  const flashPct = vl.ascents > 0 && vl.flashes > 0 ? `${Math.round((100 * vl.flashes) / vl.ascents)}% flash` : ''
  stats.appendChild(statBox('Ascents', vl.ascents.toLocaleString(), flashPct))

  const ratingStr = formatRating(vl.rating)
  const recSub = vl.recommended > 0 ? `${vl.recommended} rec.` : ''
  stats.appendChild(statBox('Rating', ratingStr ? `★ ${ratingStr}` : '—', recSub))

  const osmFont = problem.font.trim().toUpperCase()
  const vlGrade = vl.grade.trim().toUpperCase()
  const differs = Boolean(osmFont && vlGrade && osmFont !== vlGrade)
  stats.appendChild(statBox('VL Grade', vl.grade || '—', differs ? `OSM: ${problem.font}` : '', differs ? 'vl-grade-diff' : ''))

  card.appendChild(stats)

  if (vl.logged && vl.logged >= 3 && ((vl.soft ?? 0) + (vl.hard ?? 0) > 0)) {
    const soft = vl.soft ?? 0
    const hard = vl.hard ?? 0
    const softPct = Math.round((100 * soft) / vl.logged)
    const hardPct = Math.round((100 * hard) / vl.logged)
    const midPct = Math.max(0, 100 - softPct - hardPct)

    const consensus = el('div', 'vl-consensus')
    const bar = el('div', 'vl-consensus-bar')
    if (softPct > 0) {
      const seg = el('span', 'vl-bar-soft')
      seg.style.width = `${softPct}%`
      bar.appendChild(seg)
    }
    if (midPct > 0) {
      const seg = el('span', 'vl-bar-mid')
      seg.style.width = `${midPct}%`
      bar.appendChild(seg)
    }
    if (hardPct > 0) {
      const seg = el('span', 'vl-bar-hard')
      seg.style.width = `${hardPct}%`
      bar.appendChild(seg)
    }
    consensus.append(
      bar,
      el('div', 'vl-consensus-meta', `Grade feel (${vl.logged} logs): ${softPct}% soft · ${hardPct}% hard`)
    )
    card.appendChild(consensus)
  }

  if (vl.comments && vl.comments.length > 0) {
    const wrap = el('div', 'vl-comments')
    wrap.appendChild(el('div', 'field-label', 'Recent climber notes'))
    for (const item of vl.comments.slice(0, 3)) {
      const rowEl = el('div', 'vl-comment')
      const metaParts: string[] = []
      if (item.d) metaParts.push(item.d)
      if (item.g) metaParts.push(item.g)
      if (item.r !== null && item.r !== undefined && item.r > 0) metaParts.push(`★${item.r}`)
      if (item.s) metaParts.push('soft')
      if (item.h) metaParts.push('hard')
      if (metaParts.length) rowEl.appendChild(el('div', 'vl-comment-meta', metaParts.join(' · ')))
      rowEl.appendChild(el('div', 'vl-comment-text', item.c))
      wrap.appendChild(rowEl)
    }
    card.appendChild(wrap)
  }

  return card
}

function renderProblem(hierarchy: Hierarchy, problem: Problem): void {
  rerenderCurrent = () => renderProblem(hierarchy, problem)
  const sector = problem.sector >= 0 ? hierarchy.sectorById.get(problem.sector) : undefined
  const props = problemProps(problem)
  const grades = gradesFromTags(props)
  const vl = getVlProblem(problem.id)

  const crumbs: Crumb[] = []
  if (sector) {
    crumbs.push(...areaCrumbs(hierarchy, sector.parent, id => void openArea(id, true)))
    crumbs.push({ label: sector.name || 'Unnamed boulder', onClick: () => void openBoulder(sector.id, true) })
  }
  crumbs.push({ label: problem.name || 'Untitled problem', onClick: () => void openProblem(problem.id, true) })

  const nodes: HTMLElement[] = [
    breadcrumb(crumbs),
    el('h1', 'route-name', problem.name || 'Untitled problem')
  ]

  const gradeRow = el('div', 'grade-row')
  if (grades.length) {
    for (const grade of grades) gradeRow.appendChild(gradeChip(grade))
  } else {
    gradeRow.appendChild(el('span', 'grade-chip unknown', 'grade unknown'))
  }
  if (problem.start) gradeRow.appendChild(el('span', 'start-tag', startStart(problem.start)))
  nodes.push(gradeRow)

  if (problem.image.startsWith('File:')) {
    const points = parsePath(problem.path)
    nodes.push(renderPhotoBlock(problem.image, points.length > 0 ? [{ points, color: routeGradeColor(props) }] : []))
  }

  if (vl) nodes.push(renderVlSection(vl, problem))

  if (problem.description) nodes.push(row('Description', problem.description))
  if (problem.fa) nodes.push(row('First ascent', problem.fa))
  if (problem.length) nodes.push(row('Length', `${problem.length} m`))

  // OSM tag values are untrusted: build links through the DOM and only accept
  // http(s) URLs, never interpolating them into HTML.
  const links: HTMLAnchorElement[] = []
  const externalUrl = safeExternalUrl(problem.url)
  if (externalUrl) links.push(link(externalUrl, 'external link'))
  const vlUrl = vl ? safeExternalUrl(vl.url) : undefined
  if (vlUrl) links.push(link(vlUrl, 'Vertical Life (8a.nu)'))
  if (problem.image) {
    const href = problem.image.startsWith('File:')
      ? `https://commons.wikimedia.org/wiki/${encodeURIComponent(problem.image)}`
      : wikimediaUrl(problem.image)
    links.push(link(href, 'image (Wikimedia)'))
  }
  links.push(link(osmPermalink(problem.lat, problem.lon), 'view on OSM'))
  links.push(link(osmEditLink(problem.lat, problem.lon), 'edit in iD'))
  const linkRow = el('div', 'links')
  links.forEach((a, index) => {
    if (index > 0) linkRow.append(' · ')
    linkRow.append(a)
  })
  nodes.push(linkRow)

  render(nodes)
}

function link(href: string, label: string): HTMLAnchorElement {
  const a = document.createElement('a')
  a.href = href
  a.target = '_blank'
  a.rel = 'noopener noreferrer'
  a.textContent = label
  return a
}

function render(nodes: HTMLElement[]): void {
  contentEl.replaceChildren(...nodes)
  sidebarEl.classList.remove('hidden')
}

function startStart(s: string): string {
  const m: Record<string, string> = { sit: 'sit start', stand: 'stand start', crouch: 'crouch start' }
  return m[s.toLowerCase()] ?? s
}

// ---- public entry points -------------------------------------------

/**
 * Load the index for a panel, showing progress on the first (slow) load and an
 * error with a retry button if it fails. Resolves to undefined when the request
 * was superseded or failed.
 */
async function hierarchyFor(retry: () => void): Promise<Hierarchy | undefined> {
  const token = ++requestToken
  if (!isHierarchyLoaded()) render([el('p', 'muted panel-loading', 'Loading climbing data…')])
  try {
    const hierarchy = await loadHierarchy()
    return token === requestToken ? hierarchy : undefined
  } catch (error) {
    if (token !== requestToken) return undefined
    const retryButton = document.createElement('button')
    retryButton.type = 'button'
    retryButton.className = 'panel-retry'
    retryButton.textContent = 'Retry'
    retryButton.addEventListener('click', retry)
    render([
      el('h1', 'route-name', 'Could not load climbing data'),
      el('p', 'muted', `Check your connection and try again. (${error instanceof Error ? error.message : String(error)})`),
      retryButton
    ])
    return undefined
  }
}

// Do not leave a loading placeholder behind for ids missing from the snapshot.
function notFound(): void {
  if (contentEl.querySelector('.panel-loading')) hideSidebar()
}

export async function openArea(id: number, fly = false): Promise<void> {
  const hierarchy = await hierarchyFor(() => void openArea(id, fly))
  if (!hierarchy) return
  const area = hierarchy.areaById.get(id)
  if (!area) return notFound()
  if (fly && area.lon !== null && area.lat !== null) navigator?.(area.lon, area.lat, areaZoom(area.band))
  renderArea(hierarchy, area)
}

export async function openBoulder(id: number, fly = false): Promise<void> {
  const hierarchy = await hierarchyFor(() => void openBoulder(id, fly))
  if (!hierarchy) return
  const sector = hierarchy.sectorById.get(id)
  if (!sector) return notFound()
  if (fly && sector.lon !== null && sector.lat !== null) navigator?.(sector.lon, sector.lat, BOULDER_ZOOM)
  renderBoulder(hierarchy, sector)
}

export async function openProblem(id: number, fly = false): Promise<void> {
  const hierarchy = await hierarchyFor(() => void openProblem(id, fly))
  if (!hierarchy) return
  const index = hierarchy.problemById.get(id)
  if (index === undefined) return notFound()
  const problem = hierarchy.problems[index]
  selectRoute(problem.id)
  if (fly) navigator?.(problem.lon, problem.lat, PROBLEM_ZOOM)
  renderProblem(hierarchy, problem)
}
