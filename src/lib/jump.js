// Shared "jump" machinery: constant-time smooth scrolling plus persistent jump
// highlights, used by search-result jumps, footnote forward/return jumps, and
// heading deep-links. Highlights persist until the user clicks somewhere with no
// link (or another jump replaces them) — not on a timeout.

// Custom Highlight API name for text-range (search) highlights.
const RANGE_HL = 'jump-highlight'
// Class applied to element highlights (footnote def / index number).
const EL_CLASS = 'jump-highlight'
// Distinct highlight for the specific return arrow matching a forward jump, so it
// reads apart from the (yellow) text highlight it sits inside.
const ARROW_CLASS = 'jump-highlight-arrow'
// Height of the sticky topbar (matches --topbar-height).
const TOPBAR = 40
// Geometry of the pinned heading stack (.heading-stack): top padding, row pitch.
const STACK_PAD = 5
const STACK_ROW = 20

// The nested path (shallowest first) ending at headings[idx]: walk back
// collecting strictly-shallower ancestors.
export function headingPath(headings, idx) {
  const out = []
  let level = Infinity
  for (let i = idx; i >= 0 && level > 1; i--) {
    const l = Number(headings[i].tagName[1])
    if (l < level) {
      out.unshift(headings[i])
      level = l
    }
  }
  return out
}

// Headings of a rendered body in document order, minus those in collapsed sections.
export function visibleHeadings(root) {
  return [...root.querySelectorAll('h1,h2,h3,h4,h5,h6')].filter(
    (h) => !h.hidden && h.offsetParent !== null,
  )
}

// Viewport y at which a heading becomes the current one: the slot of its own
// crumb in the pinned stack, below its ancestors' crumbs. Heading jumps land
// here too, so the crumb replaces the heading and its content stays uncovered.
export function headingPinTop(headings, idx) {
  return TOPBAR + STACK_PAD + (headingPath(headings, idx).length - 1) * STACK_ROW
}

// Where a `block:'start'` target should land.
function startOffset(el) {
  const root = el.closest('.markdown-render')
  if (root && /^H[1-6]$/.test(el.tagName)) {
    const headings = visibleHeadings(root)
    const idx = headings.indexOf(el)
    if (idx !== -1) return headingPinTop(headings, idx)
  }
  return TOPBAR + 8
}

let activeEls = [] // [{ el, cls }]
let outsideClickInstalled = false

// Clear highlights when the user clicks anywhere that is not a link. Jump
// actions themselves run on links / footnote refs and stop propagation (or are
// links), so they never trigger this; only "click on empty space" does.
function installOutsideClickClear() {
  if (outsideClickInstalled) return
  outsideClickInstalled = true
  document.addEventListener('click', (e) => {
    if (e.target instanceof Element && e.target.closest('a')) return
    clearJumpHighlights()
  })
}

export function clearJumpHighlights() {
  for (const { el, cls } of activeEls) el.classList.remove(cls)
  activeEls = []
  if (window.CSS && CSS.highlights) CSS.highlights.delete(RANGE_HL)
}

// Add one element highlight with the given class, tracking it for clearing.
function addElHighlight(el, cls) {
  if (!el) return
  el.classList.add(cls)
  activeEls.push({ el, cls })
}

// Highlight a set of elements (footnote definition, index number). Replaces any
// previous jump highlight.
export function highlightElements(els) {
  installOutsideClickClear()
  clearJumpHighlights()
  for (const el of els) addElHighlight(el, EL_CLASS)
}

// Highlight a text Range (search match) via the Custom Highlight API (no DOM
// mutation). Replaces any previous jump highlight.
export function highlightRange(range) {
  installOutsideClickClear()
  clearJumpHighlights()
  if (window.CSS && CSS.highlights && window.Highlight) {
    CSS.highlights.set(RANGE_HL, new Highlight(range))
  }
}

// Constant-TIME smooth scroll (fixed duration regardless of distance), so short
// and long jumps feel equally snappy — unlike the browser's constant-speed
// `scrollIntoView({behavior:'smooth'})`.
let scrollRaf = null
export function scrollToY(targetY, { duration = 420 } = {}) {
  const scroller = document.scrollingElement || document.documentElement
  const vh = window.innerHeight
  const startY = scroller.scrollTop
  targetY = Math.max(0, Math.min(targetY, scroller.scrollHeight - vh))
  const dist = targetY - startY
  if (Math.abs(dist) < 1) return

  // Jump instantly when animation would be wrong or wasteful: reduced-motion
  // preference, or a hidden tab (rAF is paused there and would freeze mid-scroll).
  const reduceMotion =
    window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches
  if (reduceMotion || document.hidden) {
    scroller.scrollTo(0, targetY)
    return
  }

  if (scrollRaf) cancelAnimationFrame(scrollRaf)
  const t0 = performance.now()
  // easeInOutQuad
  const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2)
  const step = (now) => {
    const p = Math.min(1, (now - t0) / duration)
    scroller.scrollTo(0, startY + dist * ease(p))
    if (p < 1) scrollRaf = requestAnimationFrame(step)
    else scrollRaf = null
  }
  scrollRaf = requestAnimationFrame(step)
}

export function scrollToElement(el, { block = 'center', duration = 420 } = {}) {
  if (!el) return
  const vh = window.innerHeight
  const rect = el.getBoundingClientRect()
  const startY = (document.scrollingElement || document.documentElement).scrollTop

  let targetY
  if (block === 'start') targetY = startY + rect.top - startOffset(el)
  else if (block === 'end') targetY = startY + rect.bottom - vh + 16
  else targetY = startY + rect.top - vh / 2 + rect.height / 2

  scrollToY(targetY, { duration })
}

// Forward jump: from a footnote reference (body, frontmatter, or enum pill) to
// its definition. Highlights the definition AND the specific return arrow that
// points back to where we came from (`fromId`), so the way back is visible.
export function jumpToFootnoteDef(label, fromId) {
  const li = document.getElementById(`user-content-fn-${label}`)
  if (!li) return
  scrollToElement(li, { block: 'center' })
  const arrow = fromId
    ? li.querySelector(`a[data-footnote-backref][href="#${CSS.escape(fromId)}"]`)
    : null
  // The definition text gets the (yellow) text highlight; the specific return
  // arrow that points back to where we came from gets a distinct color.
  installOutsideClickClear()
  clearJumpHighlights()
  addElHighlight(li, EL_CLASS)
  addElHighlight(arrow, ARROW_CLASS)
}

// Return jump: from a return arrow back to the original reference. Highlights the
// reference's index number (the <sup>, which wraps the <a> for body refs).
export function jumpToRef(refEl) {
  if (!refEl) return
  // A title footnote's reference lives in the sticky topbar (always pinned), so
  // scrolling *to* it is meaningless — scroll to the very top of the page instead.
  if (refEl.closest('.topbar')) scrollToY(0)
  else scrollToElement(refEl, { block: 'center' })
  highlightElements([refEl.closest('sup') || refEl])
}
