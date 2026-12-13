// Worldwide search bar.
//
// Backed entirely by the static hierarchy index built at build time
// (tiles/climbing-index.json). The index underlies the area/boulder/route panels
// too, so the app never calls the live OSM API. It is fetched lazily on the
// first interaction with the search box.
import { loadHierarchy, searchPlaces, type PlaceEntry } from './hierarchy'
import { openArea, openBoulder, openProblem } from './sidebar'
import { gradeLabel, gradesFromTags } from './grades'
import { formatAscents, getVlProblem } from './vl'

const MIN_QUERY = 2
const MAX_RESULTS = 20
const DEBOUNCE_MS = 120

export function initSearch(): void {
  const container = document.createElement('div')
  container.className = 'search'

  const input = document.createElement('input')
  input.type = 'search'
  input.className = 'search-input'
  input.placeholder = 'Search areas, boulders, problems'
  input.setAttribute('aria-label', input.placeholder)
  input.autocomplete = 'off'
  input.spellcheck = false

  const results = document.createElement('ul')
  results.className = 'search-results'
  results.setAttribute('role', 'listbox')
  results.hidden = true

  container.append(input, results)
  document.getElementById('app')!.append(container)

  let items: PlaceEntry[] = []
  let index: PlaceEntry[] | undefined
  let active = -1
  let timer: number | undefined
  let status: 'idle' | 'loading' | 'failed' = 'idle'
  let requested = ''

  const close = () => {
    results.hidden = true
    results.replaceChildren()
    items = []
    active = -1
  }

  const renderStatus = (text: string) => {
    const item = document.createElement('li')
    item.className = 'search-status'
    item.textContent = text
    results.replaceChildren(item)
    results.hidden = false
  }

  const render = () => {
    if (status === 'loading') return renderStatus('Loading search index…')
    if (status === 'failed') return renderStatus('Search is unavailable right now. Try again later.')
    if (requested.length < MIN_QUERY) return close()

    items = searchPlaces(index ?? [], requested, MAX_RESULTS)
    if (!items.length) return renderStatus('No matches.')

    const fragment = document.createDocumentFragment()
    items.forEach((entry, index) => {
      const item = document.createElement('li')
      item.setAttribute('role', 'option')
      const button = document.createElement('button')
      button.type = 'button'
      button.className = 'search-result'
      button.setAttribute('aria-selected', String(index === active))
      button.addEventListener('mousedown', event => event.preventDefault()) // Keep input focus.
      button.addEventListener('click', () => open(entry))

      const kind = document.createElement('span')
      kind.className = 'search-result-kind'
      kind.textContent = entry.groupLabel

      const body = document.createElement('span')
      body.className = 'search-result-body'

      const name = document.createElement('span')
      name.className = 'search-result-name'
      name.textContent = entry.name
      body.append(name)

      if (entry.path.length) {
        const meta = document.createElement('span')
        meta.className = 'search-result-meta'
        meta.textContent = entry.path.join(' › ')
        body.append(meta)
      }

      button.append(kind, body)
      const vl = entry.kind === 'p' ? getVlProblem(entry.id) : undefined
      if (vl && vl.ascents > 0) {
        const asc = document.createElement('span')
        asc.className = 'vl-badge'
        asc.textContent = `${formatAscents(vl.ascents)}▲`
        asc.title = `${vl.ascents} ascents on Vertical Life (8a.nu)`
        button.append(asc)
      }
      const grades = [entry.font, entry.hueco].filter((value): value is string => Boolean(value))
      grades.push(...gradesFromTags(entry.grades ?? {}).filter(grade => !grade.nice).map(gradeLabel))
      if (grades.length) {
        const wrap = document.createElement('span')
        wrap.className = 'search-result-grades'
        for (const value of grades) {
          const grade = document.createElement('span')
          grade.className = 'search-result-grade'
          grade.textContent = value
          wrap.append(grade)
        }
        button.append(wrap)
      }
      item.append(button)
      fragment.append(item)
    })
    results.replaceChildren(fragment)
    results.hidden = false
  }

  const open = (entry: PlaceEntry) => {
    close()
    // The sidebar owns fly-to zoom so clicks from search and breadcrumbs agree.
    if (entry.kind === 'p') void openProblem(entry.id, true)
    else if (entry.kind === 's') void openBoulder(entry.id, true)
    else void openArea(entry.id, true)
  }

  const ensureIndex = () => {
    if (index || status === 'loading') return
    status = 'loading'
    if (requested.length >= MIN_QUERY) render()
    void loadHierarchy()
      .then(hierarchy => { index = hierarchy.searchEntries; status = 'idle'; render() })
      .catch(() => { status = 'failed'; render() })
  }

  const move = (delta: number) => {
    if (!items.length) return
    active = (active + delta + items.length) % items.length
    render()
    results.querySelectorAll('.search-result')[active]?.scrollIntoView({ block: 'nearest' })
  }

  input.addEventListener('focus', () => ensureIndex())

  input.addEventListener('input', () => {
    requested = input.value
    active = -1
    window.clearTimeout(timer)
    if (requested.trim().length < MIN_QUERY) {
      close()
      return
    }
    if (!index) {
      ensureIndex()
      return
    }
    timer = window.setTimeout(render, DEBOUNCE_MS)
  })

  input.addEventListener('keydown', event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault()
      if (results.hidden && items.length) render()
      move(event.key === 'ArrowDown' ? 1 : -1)
    } else if (event.key === 'Enter') {
      if (active >= 0 && items[active]) {
        event.preventDefault()
        open(items[active])
      }
    } else if (event.key === 'Escape') {
      close()
      input.blur()
    }
  })

  // Close when focus moves elsewhere (clicking the map, sidebar, etc.).
  document.addEventListener('pointerdown', event => {
    if (!container.contains(event.target as Node)) close()
  })
}
