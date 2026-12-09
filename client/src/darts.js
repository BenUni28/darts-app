// ─── Shared dart helpers (game + training) ───────────────────────────────────
// Naming follows standard darts usage and the checkout module:
//   25   = outer bull (single bull)
//   BULL = bullseye, 50 points, counts as a double

export function dartScore(segment, multiplier) {
  if (segment === 0)  return 0
  if (segment === 25) return multiplier >= 2 ? 50 : 25
  return segment * multiplier
}

export function dartLabel(segment, multiplier) {
  if (segment === 0)  return 'MISS'
  if (segment === 25) return multiplier >= 2 ? 'BULL' : '25'
  const prefix = multiplier === 3 ? 'T' : multiplier === 2 ? 'D' : 'S'
  return `${prefix}${segment}`
}

/** Normalise a raw click/keypress into a legal dart (no triple bull, miss = ×1). */
export function makeDart(segment, multiplier) {
  const mult = segment === 0 ? 1 : (segment === 25 && multiplier === 3) ? 2 : multiplier
  return { segment, multiplier: mult, score: dartScore(segment, mult), label: dartLabel(segment, mult) }
}

// 3-dart totals that cannot be thrown (max 180; these gaps are unreachable)
export const IMPOSSIBLE_VISITS = new Set([163, 166, 169, 172, 173, 175, 176, 178, 179])

// ─── Keyboard shortcodes: t20 · d16 · 18 · b (25) · db (BULL) · 0/m (miss) ──
export function parseShortcode(buf) {
  if (!buf) return null
  const b = buf.toLowerCase()
  if (b === '0' || b === 'm') return { segment: 0,  multiplier: 1 }
  if (b === 'b')              return { segment: 25, multiplier: 1 }
  if (b === 'db')             return { segment: 25, multiplier: 2 }
  if (/^\d{1,2}$/.test(b)) {
    const n = Number(b)
    if (n >= 1 && n <= 20) return { segment: n,  multiplier: 1 }
    if (n === 25)          return { segment: 25, multiplier: 1 }
  }
  if (/^t\d{1,2}$/.test(b)) {
    const n = Number(b.slice(1))
    if (n >= 1 && n <= 20) return { segment: n, multiplier: 3 }
  }
  if (/^d\d{1,2}$/.test(b)) {
    const n = Number(b.slice(1))
    if (n >= 1 && n <= 20) return { segment: n,  multiplier: 2 }
    if (n === 25)          return { segment: 25, multiplier: 2 }
  }
  return null
}

export function isAutoComplete(buf) {
  if (!buf) return false
  const b = buf.toLowerCase()
  if (b === '0' || b === 'm' || b === 'b' || b === 'db') return true
  if (/^\d{2}$/.test(b)) { const n = Number(b); return (n >= 10 && n <= 20) || n === 25 }
  if (/^[td]\d{2}$/.test(b)) {
    const n = Number(b.slice(1))
    if (b[0] === 't') return n >= 10 && n <= 20
    if (b[0] === 'd') return (n >= 10 && n <= 20) || n === 25
  }
  return false
}

export function couldBeValid(buf) {
  if (!buf) return true
  const b = buf.toLowerCase()
  if (b === 't' || b === 'd' || b === 'm' || b === 'b' || b === 'db') return true
  if (/^\d$/.test(b))     return true
  if (/^\d{2}$/.test(b))  { const n = Number(b); return n >= 10 && n <= 25 }
  if (/^t\d$/.test(b))    { const n = Number(b[1]); return n >= 1 && n <= 9 }
  if (/^t\d{2}$/.test(b)) { const n = Number(b.slice(1)); return n >= 10 && n <= 20 }
  if (/^d\d$/.test(b))    { const n = Number(b[1]); return n >= 1 && n <= 9 }
  if (/^d\d{2}$/.test(b)) { const n = Number(b.slice(1)); return (n >= 10 && n <= 20) || n === 25 }
  return false
}

export const KB_HINT = '⌨ t20 · d16 · 18 · b = 25 · db = BULL · 0 = MISS'
