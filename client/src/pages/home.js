import { api } from '../api.js'
import { navigate } from '../router.js'
import { esc, toast } from '../ui.js'

const GAME_TYPES = [
  { id: '501',      label: '501',      desc: 'Klassiker · 501 auf 0' },
  { id: '301',      label: '301',      desc: 'Kurz & schnell · 301 auf 0' },
  { id: 'Cricket',  label: 'CRICKET',  desc: '15–20 & Bull schließen' },
  { id: 'Training', label: 'TRAINING', desc: 'Solo · freies Werfen' },
]
const LEG_OPTIONS = [
  { legs: 1, label: '1 LEG' },
  { legs: 2, label: 'BEST OF 3' },
  { legs: 3, label: 'BEST OF 5' },
]

export async function homePage(appEl) {
  const players = await api.players.list()

  // Remember the last setup so a rematch is one click away
  const saved = JSON.parse(localStorage.getItem('darts-setup') ?? '{}')
  let gameType  = GAME_TYPES.some(t => t.id === saved.gameType) ? saved.gameType : '501'
  let legsToWin = [1, 2, 3].includes(saved.legsToWin) ? saved.legsToWin : 1
  let doubleOut = saved.doubleOut === 0 ? 0 : 1
  let shuffle   = !!saved.shuffle
  const selectedIds = []
  let starting = false

  const isTraining = () => gameType === 'Training'
  const minPlayers = () => isTraining() ? 1 : 2
  const maxPlayers = () => isTraining() ? 1 : 8

  appEl.innerHTML = `
    <div class="anim-fade-in">
      <h1>★ NEUES SPIEL ★</h1>

      <div class="home-grid gap-5">
        <div class="home-left stagger">
          <div class="card">
            <h2>SPIELMODUS</h2>
            <div class="type-grid" id="type-btns">
              ${GAME_TYPES.map(t => `
                <button class="type-tile" data-type="${t.id}">
                  <span class="type-tile-label">${t.label}</span>
                  <span class="type-tile-desc">${t.desc}</span>
                </button>`).join('')}
            </div>
          </div>

          <div class="card" id="legs-card">
            <h2>LEGS</h2>
            <div class="seg-toggle" id="legs-btns">
              ${LEG_OPTIONS.map(o => `<button class="seg-toggle-btn" data-legs="${o.legs}">${o.label}</button>`).join('')}
            </div>
          </div>

          <div class="card" id="double-out-card">
            <h2>DOUBLE OUT</h2>
            <div class="seg-toggle">
              <button class="seg-toggle-btn" data-double="1">AN</button>
              <button class="seg-toggle-btn" data-double="0">AUS</button>
            </div>
            <p class="card-hint" id="double-hint"></p>
          </div>
        </div>

        <div class="home-right stagger">
          <div class="card players-card">
            <div class="flex-between mb-2">
              <h2 class="mb-0">SPIELER</h2>
              <span class="pill" id="sel-count"></span>
            </div>
            <p class="card-hint mb-4" id="players-hint"></p>

            <div id="player-list" class="player-pick-list">
              ${players.length === 0
                ? `<div class="empty-state">
                     <div class="empty-icon">👾</div>
                     <div>Noch keine Spieler angelegt.</div>
                     <a href="#/players" class="btn btn-primary mt-4">+ SPIELER ANLEGEN</a>
                   </div>`
                : players.map(p => `
                  <button class="player-pick" data-id="${p.id}">
                    <span class="player-pick-order"></span>
                    <span class="player-pick-name">${p.avatar ?? '🎯'} ${esc(p.name)}</span>
                    <span class="player-pick-stats">${p.games_played ? `${p.games_played} SP · Ø ${p.avg_per_turn ?? '—'}` : 'NEU'}</span>
                  </button>`).join('')}
            </div>

            <div class="flex-between mt-4" id="order-row">
              <span class="card-hint mb-0">Wurfreihenfolge = Klickreihenfolge</span>
              <label class="shuffle-label">
                <input type="checkbox" id="shuffle-check" ${shuffle ? 'checked' : ''}>
                <span>🔀 ZUFALL</span>
              </label>
            </div>
          </div>

          <!-- Placeholder — the real Spotify iframe floats here via JS -->
          <div id="spotify-placeholder" class="card spotify-card" style="height:114px"></div>
        </div>
      </div>

      <div class="mt-5 text-center">
        <button class="btn btn-primary btn-lg btn-start" id="start-btn" disabled>★ SPIEL STARTEN ★</button>
        <div class="card-hint mt-3" id="start-hint"></div>
      </div>
    </div>
  `

  // ─── Rendering state → DOM ───────────────────────────────────────────────────
  function sync() {
    appEl.querySelectorAll('.type-tile').forEach(b => b.classList.toggle('active', b.dataset.type === gameType))
    appEl.querySelectorAll('[data-legs]').forEach(b => b.classList.toggle('active', Number(b.dataset.legs) === legsToWin))
    appEl.querySelectorAll('[data-double]').forEach(b => b.classList.toggle('active', Number(b.dataset.double) === doubleOut))

    document.getElementById('legs-card').classList.toggle('is-collapsed', isTraining())
    document.getElementById('double-out-card').classList.toggle('is-collapsed', isTraining() || gameType === 'Cricket')
    document.getElementById('order-row').style.visibility = isTraining() ? 'hidden' : ''
    document.getElementById('double-hint').textContent = doubleOut
      ? 'Der letzte Dart muss ein Double oder BULL sein.'
      : 'Beenden mit jedem Feld erlaubt.'

    document.getElementById('players-hint').textContent = isTraining()
      ? 'Wähle 1 Spieler für das Training.'
      : 'Wähle 2–8 Spieler in Wurfreihenfolge.'

    appEl.querySelectorAll('.player-pick').forEach(b => {
      const idx = selectedIds.indexOf(Number(b.dataset.id))
      b.classList.toggle('selected', idx !== -1)
      b.querySelector('.player-pick-order').textContent = idx !== -1 ? idx + 1 : '+'
    })

    const n = selectedIds.length
    document.getElementById('sel-count').textContent = `${n}/${maxPlayers()}`
    const ok = n >= minPlayers()
    const startBtn = document.getElementById('start-btn')
    startBtn.disabled = !ok || starting
    startBtn.classList.toggle('is-ready', ok)
    document.getElementById('start-hint').textContent = ok ? ''
      : isTraining() ? 'Wähle einen Spieler.'
      : `Noch ${minPlayers() - n} Spieler auswählen.`

    localStorage.setItem('darts-setup', JSON.stringify({ gameType, legsToWin, doubleOut, shuffle }))
  }

  // ─── Events ──────────────────────────────────────────────────────────────────
  appEl.querySelector('#type-btns').addEventListener('click', e => {
    const b = e.target.closest('.type-tile')
    if (!b) return
    gameType = b.dataset.type
    if (selectedIds.length > maxPlayers()) selectedIds.splice(maxPlayers())
    sync()
  })
  appEl.querySelectorAll('[data-legs]').forEach(b => b.addEventListener('click', () => { legsToWin = Number(b.dataset.legs); sync() }))
  appEl.querySelectorAll('[data-double]').forEach(b => b.addEventListener('click', () => { doubleOut = Number(b.dataset.double); sync() }))
  document.getElementById('shuffle-check').addEventListener('change', e => { shuffle = e.target.checked; sync() })

  appEl.querySelector('#player-list').addEventListener('click', e => {
    const b = e.target.closest('.player-pick')
    if (!b) return
    const id  = Number(b.dataset.id)
    const idx = selectedIds.indexOf(id)
    if (idx !== -1) selectedIds.splice(idx, 1)            // toggle off
    else if (maxPlayers() === 1) selectedIds.splice(0, 1, id)  // training: swap
    else if (selectedIds.length < maxPlayers()) selectedIds.push(id)
    else toast('Maximal 8 Spieler', 'warn')
    sync()
  })

  document.getElementById('start-btn').addEventListener('click', async () => {
    if (selectedIds.length < minPlayers() || starting) return
    if (isTraining()) { navigate(`/training/${selectedIds[0]}`); return }

    const ids = [...selectedIds]
    if (shuffle) {
      for (let i = ids.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [ids[i], ids[j]] = [ids[j], ids[i]]
      }
    }
    starting = true; sync()
    try {
      const game = await api.games.create({
        game_type: gameType, player_ids: ids, legs_to_win: legsToWin, double_out: doubleOut,
      })
      navigate(`/game/${game.id}`)
    } catch (err) {
      toast(err.message, 'error')
      starting = false; sync()
    }
  })

  sync()
}
