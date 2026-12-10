import { api } from '../api.js'
import { navigate } from '../router.js'
import { getCheckout } from '../checkout.js'
import {
  dartLabel, dartScore, makeDart, parseShortcode, isAutoComplete, couldBeValid,
  IMPOSSIBLE_VISITS, KB_HINT
} from '../darts.js'
import {
  esc, toast, confirmDialog, animateNumber, popText, flashScreen, show180, reducedMotion
} from '../ui.js'

const CRICKET_SEGMENTS = [20, 19, 18, 17, 16, 15, 25]
const QUICK_SCORES     = [26, 41, 45, 60, 81, 85, 100, 140, 180]

// ─── Rules content ───────────────────────────────────────────────────────────
function rulesFor(game) {
  const start = game.game_type
  const dbl = game.double_out !== 0
  if (game.game_type === 'Cricket') return [
    { title: 'SEGMENTE', text: 'Gespielt wird auf 15, 16, 17, 18, 19, 20 und Bull (25 / 50). Alle anderen Felder zählen nicht.' },
    { title: 'SCHLIESSEN', text: '3 Treffer auf einem Feld schließen es für dich. Single = 1, Double = 2, Triple = 3 Treffer. 25 = 1, BULL = 2 Treffer.' },
    { title: 'PUNKTE', text: 'Auf ein von dir geschlossenes Feld bringt jeder weitere Treffer Punkte — solange noch nicht alle Gegner es geschlossen haben.' },
    { title: 'TOT', text: 'Haben alle Spieler ein Feld geschlossen, ist es tot: keine Punkte mehr möglich.' },
    { title: 'SIEG', text: 'Wer zuerst alle 7 Felder geschlossen hat UND mindestens gleich viele Punkte wie jeder Gegner hat, gewinnt das Leg.' },
  ]
  return [
    { title: 'ZIEL', text: `Spiele deinen Rest von ${start} auf genau 0 herunter. Wer zuerst bei 0 ist, gewinnt das Leg.` },
    dbl
      ? { title: 'DOUBLE OUT', text: 'Der letzte Dart muss ein Double treffen. BULL (50) zählt als Double.' }
      : { title: 'STRAIGHT OUT', text: 'Double Out ist aus: Du darfst mit jedem Feld auf 0 beenden.' },
    { title: 'BUST', text: dbl
        ? 'Überwirfst du deinen Rest, bleibst du auf 1 stehen oder beendest ohne Double, zählt die ganze Aufnahme nicht.'
        : 'Überwirfst du deinen Rest, zählt die ganze Aufnahme nicht.' },
    { title: 'AUFNAHME', text: 'Pro Runde 3 Darts. Die Summe wird vom Rest abgezogen.' },
    { title: 'FINISH', text: dbl
        ? 'Höchstes Finish: 170 (T20 T20 BULL). Nicht checkbar: 169, 168, 166, 165, 163, 162, 159.'
        : 'Höchstes Finish: 180 (T20 T20 T20).' },
  ]
}

export async function gamePage(appEl, params) {
  const gameId = Number(params.id)
  let game = await api.games.get(gameId)

  const isCricket = game.game_type === 'Cricket'
  const doubleOut = game.double_out !== 0

  // Persisted across games — Cricket always uses dart × dart
  let inputMode = isCricket ? 'dart' : (localStorage.getItem('darts-input-mode') ?? 'visit')

  let visitInput   = ''
  let selectedMult = 1
  let dartEntries  = []
  let kbBuffer     = ''

  let busy              = false   // a submit / undo is in flight or animating
  let alive             = true    // false once the user has left this page
  let renderedStarterId = null    // who was on the left in the last render
  let justFinished      = false   // match decided during this visit → auto-return home
  const shownScores     = new Map()  // player id → number currently on screen (for tweening)
  let legStats          = new Map()  // player id → { avg, last, visits }

  window.addEventListener('hashchange', () => {
    alive = false
    document.onkeydown = null
    clearHomeTimer()
  }, { once: true })

  // ─── Helpers ─────────────────────────────────────────────────────────────────
  const checkoutFor = (remaining, dartsLeft = 3) => getCheckout(remaining, dartsLeft, doubleOut)
  const currentPlayer = () => game.players.find(p => p.id === game.currentPlayerId)

  // The player who throws first this leg is always on the left.
  function orderedPlayers() {
    const players = [...game.players].sort((a, b) => a.turn_order - b.turn_order)
    const offset  = ((game.activeLeg?.leg_number ?? 1) - 1) % players.length
    return [...players.slice(offset), ...players.slice(0, offset)]
  }

  function formatLabel() {
    const n = game.legs_to_win
    if (n === 1) return '1 LEG'
    return game.players.length === 2 ? `BEST OF ${n * 2 - 1}` : `FIRST TO ${n}`
  }

  // ─── FLIP animation (starter swaps sides) ────────────────────────────────────
  function captureFlip() {
    const rects = new Map()
    appEl.querySelectorAll('[data-flip]').forEach(el => rects.set(el.dataset.flip, el.getBoundingClientRect()))
    return rects
  }
  function playFlip(oldRects) {
    if (reducedMotion()) return
    appEl.querySelectorAll('[data-flip]').forEach(el => {
      const old = oldRects.get(el.dataset.flip)
      if (!old) return
      const now = el.getBoundingClientRect()
      const dx = old.left - now.left, dy = old.top - now.top
      if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return
      el.animate([
        { transform: `translate(${dx}px, ${dy}px)` },
        { transform: `translate(${dx * 0.5}px, ${dy * 0.5 - 18}px)`, offset: 0.5 },
        { transform: 'translate(0, 0)' },
      ], { duration: 650, easing: 'cubic-bezier(.5,0,.25,1)' })
    })
  }

  // ─── Per-leg stats (average + last visit) from the turn history ──────────────
  async function loadLegStats() {
    if (isCricket || !game.activeLeg) return
    try {
      const turns = await api.games.turns(gameId, game.activeLeg.id)
      const map = new Map()
      for (const t of turns) {
        const s = map.get(t.player_id) ?? { points: 0, visits: 0, last: null, lastBust: false }
        s.points += t.is_bust ? 0 : t.score
        s.visits += 1
        s.last = t.score
        s.lastBust = !!t.is_bust
        map.set(t.player_id, s)
      }
      legStats = map
      for (const p of game.players) {
        const el = document.getElementById(`meta-${p.id}`)
        if (el) el.innerHTML = playerMetaHTML(p.id)
      }
    } catch { /* stats are cosmetic */ }
  }

  function playerMetaHTML(id) {
    const s = legStats.get(id)
    if (!s) return `<span>Ø —</span><span>LAST —</span>`
    const avg = (s.points / s.visits).toFixed(1)
    return `<span>Ø ${avg}</span><span class="${s.lastBust ? 'text-red' : ''}">LAST ${s.lastBust ? 'BUST' : s.last}</span>`
  }

  // ─── Scoreboards ─────────────────────────────────────────────────────────────
  function legPipsHTML(p) {
    if (game.legs_to_win <= 1) return ''
    return `<div class="leg-pips" title="Legs: ${p.legs_won}">
      ${Array.from({ length: game.legs_to_win }, (_, i) =>
        `<span class="leg-pip ${i < p.legs_won ? 'won' : ''}"></span>`).join('')}
    </div>`
  }

  function scoreboardHTML() {
    return orderedPlayers().map((p, i) => {
      const shown = shownScores.get(p.id) ?? p.remaining
      return `
        <div class="player-card ${p.id === game.currentPlayerId ? 'active' : ''}" data-flip="p-${p.id}">
          ${p.id === game.currentPlayerId ? '<div class="turn-badge">▶ AM WURF</div>' : ''}
          ${i === 0 ? '<div class="starter-badge" title="Beginnt dieses Leg">ANWURF</div>' : ''}
          <div class="player-name">${p.avatar ?? '🎯'} ${esc(p.name)}</div>
          ${legPipsHTML(p)}
          <div class="score-value score-xl" id="score-${p.id}">${shown}</div>
          <div class="player-meta" id="meta-${p.id}">${playerMetaHTML(p.id)}</div>
        </div>`
    }).join('')
  }

  function marksSymbol(marks) {
    return ['', '/', 'X', '●'][Math.min(marks, 3)]
  }

  function cricketBoardHTML() {
    const cs = game.cricketState ?? {}
    const players = orderedPlayers()
    const totals = players.map(p =>
      CRICKET_SEGMENTS.reduce((sum, seg) => sum + (cs[p.id]?.[seg]?.points ?? 0), 0))

    return `
      <div class="cricket-board mb-5">
        <div class="cricket-header">
          <div class="cricket-seg-label"></div>
          ${players.map((p, i) => `
            <div class="cricket-player-col ${p.id === game.currentPlayerId ? 'active' : ''}" data-flip="h-${p.id}">
              <div class="cricket-player-name">${p.avatar ?? '🎯'} ${esc(p.name)}</div>
              ${legPipsHTML(p)}
              <div class="cricket-points" id="score-${p.id}">${totals[i]}</div>
            </div>`).join('')}
        </div>
        ${CRICKET_SEGMENTS.map(seg => {
          const dead = players.every(p => (cs[p.id]?.[seg]?.marks ?? 0) >= 3)
          return `
            <div class="cricket-row ${dead ? 'cricket-row-closed' : ''}">
              <div class="cricket-seg-label">${seg === 25 ? 'BULL' : seg}</div>
              ${players.map(p => {
                const marks = cs[p.id]?.[seg]?.marks ?? 0
                const pts   = cs[p.id]?.[seg]?.points ?? 0
                return `
                  <div class="cricket-cell ${marks >= 3 ? 'cricket-closed' : ''}" data-flip="c-${seg}-${p.id}">
                    <span class="cricket-marks">${marksSymbol(marks)}</span>
                    ${pts > 0 ? `<span class="cricket-pts">+${pts}</span>` : ''}
                  </div>`
              }).join('')}
            </div>`
        }).join('')}
      </div>`
  }

  // ─── Checkout hint ───────────────────────────────────────────────────────────
  function checkoutDartsHTML(route) {
    return route.map((d, i) => `<span class="checkout-dart" style="animation-delay:${i * 70}ms">${d}</span>`).join('')
  }
  function updateCheckoutHint(remaining, dartsLeft) {
    const el = document.getElementById('checkout-hint')
    if (!el) return
    const route = remaining > 0 ? checkoutFor(remaining, dartsLeft) : null
    el.classList.toggle('is-hidden', !route)
    if (route) el.querySelector('.checkout-hint-darts').innerHTML = checkoutDartsHTML(route)
  }

  // ─── Visit input ─────────────────────────────────────────────────────────────
  function visitInputHTML() {
    const cp = currentPlayer()
    const canCheck = cp && !isCricket && checkoutFor(cp.remaining, 3)
    return `
      <div class="visit-display-wrap mb-4">
        <div class="score-value score-lg visit-display ${visitInput ? '' : 'is-empty'}" id="visit-display">${visitInput || '0'}</div>
        <div class="visit-display-label">PUNKTE DIESER AUFNAHME</div>
      </div>
      <div class="quick-scores mb-4">
        ${QUICK_SCORES.map(n => `<button class="quick-btn" data-quick="${n}">${n}</button>`).join('')}
        ${canCheck ? `<button class="quick-btn quick-check" data-quick="${cp.remaining}" title="Rest checken">✓ ${cp.remaining}</button>` : ''}
      </div>
      <div class="numpad mb-4">
        ${[7,8,9,4,5,6,1,2,3].map(n => `<button class="numpad-btn" data-num="${n}">${n}</button>`).join('')}
        <button class="numpad-btn btn-clear" id="visit-clear" title="Alles löschen (Entf)">C</button>
        <button class="numpad-btn" data-num="0">0</button>
        <button class="numpad-btn btn-back" id="visit-back" title="Letzte Ziffer löschen (⌫)">⌫</button>
        <button class="numpad-btn btn-enter" id="visit-enter">ENTER ⏎</button>
      </div>`
  }

  function setVisit(v) {
    visitInput = v
    const el = document.getElementById('visit-display')
    if (!el) return
    el.textContent = v || '0'
    el.classList.toggle('is-empty', !v)
    el.classList.toggle('is-invalid', !!v && IMPOSSIBLE_VISITS.has(Number(v)))
    if (!reducedMotion()) el.animate([{ transform: 'scale(1.08)' }, { transform: 'scale(1)' }], { duration: 120 })
  }

  function shakeVisit() {
    const el = document.getElementById('visit-display')
    if (!el) return
    el.classList.remove('anim-bust-shake'); void el.offsetWidth; el.classList.add('anim-bust-shake')
  }

  function pressDigit(d) {
    if (busy) return
    const next = (visitInput + d).replace(/^0+(?=\d)/, '')
    if (next.length > 3 || Number(next) > 180) { shakeVisit(); return }
    setVisit(next)
  }

  async function submitVisit() {
    if (busy) return
    const cp = currentPlayer()
    if (!cp) return
    const score = Number(visitInput || 0)
    if (IMPOSSIBLE_VISITS.has(score)) {
      shakeVisit()
      toast(`${score} ist mit 3 Darts nicht möglich`, 'warn')
      return
    }
    setVisit('')
    await doSubmit(cp, score, [])
  }

  // ─── Dart × dart input ───────────────────────────────────────────────────────
  function kbPreviewHTML() {
    if (!kbBuffer) return `<span class="kb-hint">${KB_HINT}</span>`
    const parsed = parseShortcode(kbBuffer)
    const info = parsed
      ? ` → <span class="kb-dart">${dartLabel(parsed.segment, parsed.multiplier)} (${dartScore(parsed.segment, parsed.multiplier)})</span>`
      : ' <span class="kb-hint">?</span>'
    const enterHint = parsed && !isAutoComplete(kbBuffer) ? ' <span class="kb-hint">— ENTER</span>' : ''
    return `<span class="kb-buffer">⌨ ${kbBuffer.toUpperCase()}</span>${info}${enterHint}`
  }
  function updateKbPreview() {
    const el = document.getElementById('kb-preview')
    if (el) el.innerHTML = kbPreviewHTML()
  }

  function dartPreview(cp) {
    const total   = dartEntries.reduce((s, d) => s + d.score, 0)
    const preview = (cp?.remaining ?? 0) - total
    const last    = dartEntries.at(-1)
    const isBust  = !isCricket && dartEntries.length > 0 && (preview < 0 ||
                    (doubleOut && (preview === 1 || (preview === 0 && last.multiplier !== 2))))
    const isOut   = !isCricket && dartEntries.length > 0 && preview === 0 && !isBust
    return { total, preview, isBust, isOut }
  }

  function bullLabel() { return selectedMult >= 2 ? 'BULL 50' : 'BULL 25' }

  function dartInputHTML() {
    const cp   = currentPlayer()
    const { total, isBust, isOut } = dartPreview(cp)
    const done = dartEntries.length >= 3
    const segs = isCricket ? [20, 19, 18, 17, 16, 15] : Array.from({ length: 20 }, (_, i) => i + 1)

    return `
      <div class="dart-slots mb-4">
        ${[0, 1, 2].map(i => {
          const d = dartEntries[i]
          return `
            <div class="dart-slot ${d ? 'filled' : ''} ${i === dartEntries.length && !done ? 'active' : ''}">
              <div class="dart-slot-label">${d ? d.label : `DART ${i + 1}`}</div>
              <div class="dart-slot-score">${d ? d.score : ''}</div>
            </div>`
        }).join('')}
        <div class="dart-slot-total ${isBust ? 'text-red' : isOut ? 'text-gold' : 'text-cyan'}">
          ${isBust ? 'BUST!' : isOut ? '★ OUT!' : `= ${total}`}
        </div>
      </div>
      <div class="kb-preview" id="kb-preview">${kbPreviewHTML()}</div>
      <div class="multiplier-row mb-3">
        ${[['1','SINGLE'],['2','DOUBLE'],['3','TRIPLE']].map(([v, label]) => `
          <button class="mult-btn ${selectedMult === Number(v) ? 'active' : ''}" data-mult="${v}">×${v} ${label}</button>
        `).join('')}
      </div>
      <div class="segment-grid ${isCricket ? 'is-cricket' : ''} mb-4">
        ${segs.map(n => `<button class="seg-btn" data-seg="${n}" ${done ? 'disabled' : ''}>${n}</button>`).join('')}
        <button class="seg-btn seg-bull" data-seg="25" ${done ? 'disabled' : ''}>${bullLabel()}</button>
        <button class="seg-btn seg-miss" data-seg="0"  ${done ? 'disabled' : ''}>MISS</button>
      </div>
      <div class="flex gap-2" style="justify-content:center">
        <button class="btn btn-ghost"   id="dart-remove" ${dartEntries.length === 0 ? 'disabled' : ''}>↩ DART ZURÜCK</button>
        <button class="btn btn-primary" id="dart-enter"  ${dartEntries.length === 0 ? 'disabled' : ''}>ENTER ⏎</button>
      </div>`
  }

  function refreshDartArea() {
    const area = document.getElementById('input-area')
    if (!area) return
    area.innerHTML = dartInputHTML()
  }

  function setMult(m) {
    selectedMult = m
    document.querySelectorAll('.mult-btn').forEach(b => b.classList.toggle('active', Number(b.dataset.mult) === m))
    const bull = document.querySelector('.seg-bull')
    if (bull) bull.textContent = bullLabel()
  }

  function addDart(segment, multiplier) {
    if (busy || dartEntries.length >= 3) return
    dartEntries.push(makeDart(segment, multiplier))
    selectedMult = 1
    refreshDartArea()

    const cp = currentPlayer()
    let autoSubmit = dartEntries.length === 3
    if (!isCricket) {
      const { preview, isBust, isOut } = dartPreview(cp)
      if (isBust || isOut) autoSubmit = true
      updateCheckoutHint(isBust || isOut ? 0 : preview, 3 - dartEntries.length)
    }
    if (autoSubmit) {
      busy = true
      appEl.querySelector('#input-area')?.classList.add('is-busy')
      setTimeout(() => { busy = false; submitDarts() }, 650)
    }
  }

  function submitDarts() {
    const cp = currentPlayer()
    if (!cp || dartEntries.length === 0) return
    const score = dartEntries.reduce((s, d) => s + d.score, 0)
    const darts = dartEntries.map(({ segment, multiplier, score }) => ({ segment, multiplier, score }))
    dartEntries = []
    doSubmit(cp, score, darts)
  }

  function handleDartKey(key) {
    if (busy || dartEntries.length >= 3) return
    if (key === 'Escape')    { kbBuffer = ''; updateKbPreview(); return }
    if (key === 'Backspace') {
      if (kbBuffer) { kbBuffer = kbBuffer.slice(0, -1); updateKbPreview() }
      else if (dartEntries.length) { dartEntries.pop(); refreshDartArea(); syncHintToDarts() }
      return
    }
    if (key === 'Enter') {
      const dart = parseShortcode(kbBuffer)
      if (dart) { kbBuffer = ''; addDart(dart.segment, dart.multiplier) }
      else if (!kbBuffer && dartEntries.length) submitDarts()
      return
    }
    const ch = key.toLowerCase()
    if (!'0123456789tdmb'.includes(ch)) return
    const next = kbBuffer + ch
    if (!couldBeValid(next)) return
    kbBuffer = next
    if (isAutoComplete(kbBuffer)) {
      const dart = parseShortcode(kbBuffer)
      if (dart) { kbBuffer = ''; addDart(dart.segment, dart.multiplier); return }
    }
    updateKbPreview()
  }

  function syncHintToDarts() {
    if (isCricket) return
    const { preview } = dartPreview(currentPlayer())
    updateCheckoutHint(preview, 3 - dartEntries.length)
  }

  // ─── Page render ─────────────────────────────────────────────────────────────
  function renderPage() {
    if (!alive) return
    if (game.status === 'completed') { renderSummary(); return }

    const starterId   = orderedPlayers()[0]?.id
    const animateSwap = renderedStarterId !== null && renderedStarterId !== starterId
    const oldRects    = animateSwap ? captureFlip() : null
    renderedStarterId = starterId

    const cp       = currentPlayer()
    const checkout = !isCricket && cp ? checkoutFor(cp.remaining, 3) : null

    appEl.innerHTML = `
      <div class="anim-fade-in game-page">
        <div class="game-header mb-5">
          <div>
            <h1 class="mb-1">${game.game_type} <span class="text-muted">·</span> LEG ${game.activeLeg?.leg_number ?? 1}</h1>
            <div class="game-subtitle">${formatLabel()}${isCricket ? '' : doubleOut ? ' · DOUBLE OUT' : ' · STRAIGHT OUT'}</div>
          </div>
          <div class="flex gap-2 game-actions">
            <button class="btn btn-ghost"  id="rules-btn" title="Regeln anzeigen">? REGELN</button>
            <button class="btn btn-ghost"  id="undo-btn"  title="Letzte Aufnahme zurücknehmen">↩ UNDO</button>
            <button class="btn btn-danger" id="abandon-btn" title="Spiel abbrechen">✕ ABBRECHEN</button>
          </div>
        </div>

        ${isCricket ? cricketBoardHTML() : `
          <div class="scoreboard-row mb-5" data-players="${game.players.length}">${scoreboardHTML()}</div>
          <div id="checkout-hint" class="checkout-hint mb-4 ${checkout ? '' : 'is-hidden'}">
            <div class="checkout-hint-label">★ CHECKOUT ★</div>
            <div class="checkout-hint-darts">${checkout ? checkoutDartsHTML(checkout) : ''}</div>
          </div>
          <div class="input-mode-toggle mb-4">
            <button class="mode-btn ${inputMode === 'visit' ? 'active' : ''}" data-mode="visit">AUFNAHME</button>
            <button class="mode-btn ${inputMode === 'dart'  ? 'active' : ''}" data-mode="dart">DART × DART</button>
          </div>`}

        <div class="turn-callout mb-4">
          ${cp ? `<span class="turn-callout-name">${cp.avatar ?? '🎯'} ${esc(cp.name)}</span> IST DRAN` : ''}
        </div>

        <div id="input-area">${inputMode === 'visit' ? visitInputHTML() : dartInputHTML()}</div>
      </div>`

    if (animateSwap) playFlip(oldRects)

    // Tween every score from what was on screen to the new value
    for (const p of game.players) {
      const el = document.getElementById(`score-${p.id}`)
      if (!isCricket && el) {
        const from = shownScores.get(p.id) ?? p.remaining
        animateNumber(el, from, p.remaining)
        shownScores.set(p.id, p.remaining)
      }
    }

    bindPage()
    loadLegStats()
  }

  // ─── Event binding (delegated → survives partial re-renders) ─────────────────
  function bindPage() {
    document.getElementById('rules-btn').onclick   = showRulesModal
    document.getElementById('undo-btn').onclick    = doUndo
    document.getElementById('abandon-btn').onclick = doAbandon

    appEl.querySelectorAll('.mode-btn').forEach(btn => {
      btn.onclick = () => {
        if (busy || inputMode === btn.dataset.mode) return
        inputMode = btn.dataset.mode
        localStorage.setItem('darts-input-mode', inputMode)
        visitInput = ''; dartEntries = []; selectedMult = 1; kbBuffer = ''
        renderPage()
      }
    })

    const area = document.getElementById('input-area')
    area.onclick = e => {
      const t = e.target.closest('button')
      if (!t || t.disabled || busy) return
      if (t.dataset.num !== undefined)   return pressDigit(t.dataset.num)
      if (t.dataset.quick !== undefined) return setVisit(t.dataset.quick)
      if (t.id === 'visit-clear')        return setVisit('')
      if (t.id === 'visit-back')         return setVisit(visitInput.slice(0, -1))
      if (t.id === 'visit-enter')        return submitVisit()
      if (t.dataset.mult)                return setMult(Number(t.dataset.mult))
      if (t.dataset.seg !== undefined)   return addDart(Number(t.dataset.seg), selectedMult)
      if (t.id === 'dart-remove') { dartEntries.pop(); kbBuffer = ''; refreshDartArea(); syncHintToDarts(); return }
      if (t.id === 'dart-enter')         return submitDarts()
    }

    document.onkeydown = e => {
      if (e.ctrlKey || e.metaKey || e.altKey) return
      if (document.getElementById('rules-modal')) {
        if (e.key === 'Escape') document.getElementById('rules-modal').remove()
        return
      }
      if (inputMode === 'visit') {
        if (/^\d$/.test(e.key))                     { e.preventDefault(); pressDigit(e.key) }
        else if (e.key === 'Backspace')             { e.preventDefault(); setVisit(visitInput.slice(0, -1)) }
        else if (e.key === 'Delete' || e.key === 'Escape') { e.preventDefault(); setVisit('') }
        else if (e.key === 'Enter')                 { e.preventDefault(); submitVisit() }
      } else {
        if (['Backspace', 'Enter', 'Escape'].includes(e.key) ||
            '0123456789tdmb'.includes(e.key.toLowerCase())) e.preventDefault()
        handleDartKey(e.key)
      }
    }
  }

  // ─── Submit / undo / abandon ─────────────────────────────────────────────────
  async function doSubmit(cp, score, darts) {
    if (busy) return
    busy = true
    document.getElementById('input-area')?.classList.add('is-busy')
    let delay = 0
    try {
      const result = await api.games.submit(gameId, { player_id: cp.id, score, darts })
      game = result.game
      if (!alive) return
      const scoreEl = document.getElementById(`score-${cp.id}`)

      if (result.isBust) {
        flashScreen('var(--red)')
        scoreEl?.classList.add('anim-bust-shake', 'score-bust')
        popText(scoreEl, 'BUST', 'pop-bust')
        delay = 650
      } else if (result.isWin) {
        scoreEl?.classList.add('score-win')
        showWinAnimation(cp.name, result.gameComplete)
        if (result.gameComplete) justFinished = true
        delay = 2900
      } else {
        if (score === 180) { show180(cp.name); delay = 1500 }
        else if (!isCricket) popText(scoreEl, score ? `-${score}` : 'NO SCORE', score >= 100 ? 'pop-gold' : 'pop-green')
        else if (score > 0) popText(scoreEl, `+${score}`, 'pop-green')
      }
    } catch (err) {
      toast(err.message, 'error')
      try { game = await api.games.get(gameId) } catch { /* keep old state */ }
    }
    setTimeout(() => {
      busy = false
      dartEntries = []; kbBuffer = ''; selectedMult = 1
      renderPage()
    }, delay)
  }

  async function doUndo() {
    if (busy) return
    busy = true
    try {
      const result = await api.games.undo(gameId)
      game = result.game
      visitInput = ''; dartEntries = []; kbBuffer = ''
      toast('Letzte Aufnahme zurückgenommen', 'info', 1600)
    } catch (err) {
      toast(/nothing to undo/i.test(err.message) ? 'Nichts zum Zurücknehmen' : err.message, 'warn')
    }
    busy = false
    renderPage()
  }

  async function doAbandon() {
    const ok = await confirmDialog({
      title: 'SPIEL ABBRECHEN?',
      text: game.players.some(p => p.legs_won > 0)
        ? 'Das Match wird beendet. Bereits fertig gespielte Legs bleiben in der Statistik, das laufende Leg wird verworfen.'
        : 'Das Spiel wird beendet. Das laufende Leg wird verworfen und zählt nicht für die Statistik.',
      confirmLabel: 'ABBRECHEN', cancelLabel: 'WEITERSPIELEN', danger: true,
    })
    if (!ok) return
    try {
      await api.games.abandon(gameId)
      toast('Spiel abgebrochen', 'info')
      navigate('/')
    } catch (err) { toast(err.message, 'error') }
  }

  // ─── Rules modal ─────────────────────────────────────────────────────────────
  function showRulesModal() {
    const overlay = document.createElement('div')
    overlay.id = 'rules-modal'
    overlay.innerHTML = `
      <div class="rules-paper">
        <div class="rules-title">★ ${game.game_type} REGELN ★</div>
        <div class="rules-body">
          ${rulesFor(game).map(r => `
            <div class="rules-section">
              <div class="rules-section-title">${r.title}</div>
              <div class="rules-section-text">${r.text}</div>
            </div>`).join('')}
        </div>
        <div class="text-center mt-5">
          <button class="btn btn-primary" id="rules-close-btn">✕ SCHLIESSEN</button>
        </div>
      </div>`
    document.body.appendChild(overlay)
    overlay.querySelector('#rules-close-btn').onclick = () => overlay.remove()
    overlay.onclick = e => { if (e.target === overlay) overlay.remove() }
  }

  // ─── Match result ────────────────────────────────────────────────────────────
  let homeTimer = null
  function clearHomeTimer() { clearInterval(homeTimer); homeTimer = null }

  function renderSummary() {
    clearHomeTimer()
    document.onkeydown = null
    const winner  = game.players.find(p => p.id === game.winner_id)
    const players = [...game.players].sort((a, b) => a.turn_order - b.turn_order)

    appEl.innerHTML = `
      <div class="anim-fade-in text-center match-result">
        <h1 class="anim-win-pulse" style="color:var(--gold)">★ MATCH OVER ★</h1>
        <div class="game-subtitle mt-2">${game.game_type} · ${formatLabel()}</div>

        <div class="card winner-card mt-5 mb-5">
          <div class="winner-trophy">🏆</div>
          <div class="score-value score-lg text-gold mb-3">${winner?.avatar ?? ''} ${esc(winner?.name ?? '—')}</div>
          <div class="text-muted" style="font-size:11px;letter-spacing:2px">GEWINNT DAS MATCH</div>
        </div>

        <div class="match-score mb-5">
          ${players.map((p, i) => `
            ${i > 0 ? '<div class="match-score-sep">:</div>' : ''}
            <div class="match-score-player ${p.id === game.winner_id ? 'winner' : ''}">
              <div class="match-score-legs">${p.legs_won}</div>
              <div class="player-name">${p.avatar ?? '🎯'} ${esc(p.name)}</div>
            </div>`).join('')}
        </div>

        ${justFinished ? `<div class="countdown mb-4"><div class="countdown-bar"></div><span id="home-countdown"></span></div>` : ''}

        <div class="flex gap-4" style="justify-content:center;flex-wrap:wrap">
          <button class="btn btn-primary" id="home-btn">⌂ HOME</button>
          <button class="btn btn-secondary" id="play-again-btn">↻ REVANCHE</button>
          <button class="btn btn-ghost" id="stats-btn">STATS</button>
        </div>
      </div>`

    document.getElementById('home-btn').onclick  = () => { clearHomeTimer(); navigate('/') }
    document.getElementById('stats-btn').onclick = () => { clearHomeTimer(); navigate('/stats') }
    document.getElementById('play-again-btn').onclick = async () => {
      clearHomeTimer()
      try {
        const newGame = await api.games.create({
          game_type: game.game_type,
          player_ids: players.map(p => p.id),
          legs_to_win: game.legs_to_win,
          double_out: game.double_out,
        })
        navigate(`/game/${newGame.id}`)
      } catch (err) { toast(err.message, 'error') }
    }

    if (justFinished) {
      let secs = 10
      const el = document.getElementById('home-countdown')
      const tick = () => { el.textContent = `ZURÜCK ZUM START IN ${secs}s` }
      tick()
      homeTimer = setInterval(() => {
        secs--
        if (secs <= 0) { clearHomeTimer(); navigate('/'); return }
        tick()
      }, 1000)
    }
  }

  // ─── Leg / match win overlay ─────────────────────────────────────────────────
  function showWinAnimation(playerName, isGameWin) {
    const COLORS = ['#00f5ff', '#ff00aa', '#aaff00', '#ffd700', '#ff2244', '#ffffff']
    const particle = (spreadX, spreadY, distMin, distRange, sizes, delayMax) => {
      const angle = Math.random() * Math.PI * 2
      const dist  = distMin + Math.random() * distRange
      const size  = sizes[Math.floor(Math.random() * sizes.length)]
      const color = COLORS[Math.floor(Math.random() * COLORS.length)]
      return `<div class="win-px" style="
        background:${color}; width:${size}px; height:${size}px; box-shadow:0 0 8px ${color};
        left:calc(50% + ${(Math.random() - 0.5) * spreadX}px);
        top:calc(50% + ${(Math.random() - 0.5) * spreadY}px);
        --dx:${(Math.cos(angle) * dist).toFixed(0)}px;
        --dy:${(Math.sin(angle) * dist).toFixed(0)}px;
        animation-delay:${Math.floor(Math.random() * delayMax)}ms;"></div>`
    }
    const count = reducedMotion() ? 0 : 70
    const overlay = document.createElement('div')
    overlay.id = 'win-anim'
    overlay.innerHTML = `
      <div class="max-rays"></div>
      ${Array.from({ length: count }, () => particle(120, 80, 80, 300, [4, 4, 8, 8, 12], 400)).join('')}
      <div class="win-anim-content">
        <div class="win-anim-stars">★ ★ ★</div>
        <div class="win-anim-title">${isGameWin ? 'CHAMPION!' : 'CHECKOUT!'}</div>
        <div class="win-anim-name">${esc(playerName)}</div>
        <div class="win-anim-sub">${isGameWin ? 'GEWINNT DAS MATCH' : 'GEWINNT DAS LEG'}</div>
      </div>`
    document.body.appendChild(overlay)
    if (count) setTimeout(() => overlay.insertAdjacentHTML('beforeend',
      Array.from({ length: 30 }, () => particle(140, 100, 60, 200, [4, 8], 1)).join('')), 500)

    const close = () => { overlay.classList.add('win-anim-out'); setTimeout(() => overlay.remove(), 400) }
    setTimeout(close, 2400)
    overlay.onclick = close
  }

  renderPage()
}
