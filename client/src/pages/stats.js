import { api } from '../api.js'

// ─── Helpers ─────────────────────────────────────────────────────────────────
// SQLite stores datetime('now') in UTC without a zone marker → append 'Z'
// so the browser converts it to local time instead of treating it as local.
function toDate(sqlTime) {
  return sqlTime ? new Date(sqlTime.replace(' ', 'T') + 'Z') : null
}
function fmtDateTime(sqlTime) {
  const d = toDate(sqlTime)
  if (!d) return '—'
  return d.toLocaleString('de-DE', {
    day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit'
  }) + ' Uhr'
}
function fmtShort(sqlTime) {
  const d = toDate(sqlTime)
  if (!d) return '—'
  return d.toLocaleString('de-DE', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
}
function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}
const fmtAvg  = v => v === null || v === undefined ? '—' : Number(v).toFixed(2)
const fmtName = p => `${p.avatar ?? '🎯'} ${esc(p.name)}`

// Abandoned matches show up when at least one leg was finished
const abortedTag = g => g.status === 'abandoned'
  ? ' <span class="tag-aborted" title="Match abgebrochen – nur die fertigen Legs zählen">ABGEBR.</span>' : ''

function formatLabel(g) {
  if (g.legs_to_win === 1) return 'LEG'
  return g.players.length === 2 ? `BO${g.legs_to_win * 2 - 1}` : `FT${g.legs_to_win}`
}

export async function statsPage(appEl) {
  const [leaderboard, recentGames, highlights] = await Promise.all([
    api.stats.leaderboard(),
    api.stats.recentGames(15),
    api.stats.highlights(10),
  ])
  const players = leaderboard  // all active players, with stats

  let sortBy = 'win'
  let h2hA = players[0]?.id ?? null
  let h2hB = players[1]?.id ?? null

  // ─── Leaderboard ───────────────────────────────────────────────────────────
  const SORTS = {
    win:      ['WIN %',    (a, b) => (b.win_pct - a.win_pct) || ((b.avg_per_turn ?? 0) - (a.avg_per_turn ?? 0))],
    avg:      ['AVG',      (a, b) => (b.avg_per_turn ?? -1) - (a.avg_per_turn ?? -1)],
    wins:     ['WINS',     (a, b) => b.games_won - a.games_won],
    '180s':   ['180s',     (a, b) => b.count_180 - a.count_180],
    checkout: ['CHECKOUT', (a, b) => b.best_checkout - a.best_checkout],
  }

  function leaderboardHTML() {
    // A player counts as soon as they finished a leg (also in an abandoned match)
    const hasPlayed = p => p.games_played > 0 || p.legs_played > 0
    const active = leaderboard.filter(hasPlayed).sort(SORTS[sortBy][1])
    const idle   = leaderboard.filter(p => !hasPlayed(p))

    return `
      <div class="flex gap-2 mb-4" style="flex-wrap:wrap">
        ${Object.entries(SORTS).map(([key, [label]]) => `
          <button class="btn ${sortBy === key ? 'btn-primary' : 'btn-ghost'} sort-btn" data-sort="${key}">${label}</button>
        `).join('')}
      </div>
      ${active.length === 0 ? `<p class="text-muted" style="font-size:11px">Noch keine abgeschlossenen Spiele.</p>` : `
      <div class="table-scroll">
      <table class="table">
        <thead>
          <tr>
            <th>#</th><th>PLAYER</th><th>GAMES</th><th>W–L</th><th>WIN %</th>
            <th>AVG</th><th>LEGS</th><th>180s</th><th>BEST OUT</th><th>HIGH</th>
          </tr>
        </thead>
        <tbody>
          ${active.map((p, i) => `
            <tr>
              <td class="${i === 0 ? 'text-gold' : ''}" style="font-family:var(--font-pixel);font-size:10px">
                ${i === 0 ? '★' : i + 1}
              </td>
              <td><strong>${fmtName(p)}</strong></td>
              <td>${p.games_played}</td>
              <td>${p.games_won}–${p.games_played - p.games_won}</td>
              <td>
                <div class="pct-cell">
                  <span class="text-cyan" style="font-weight:700">${p.win_pct.toFixed(1)}%</span>
                  <div class="pct-bar"><div style="width:${p.win_pct}%"></div></div>
                </div>
              </td>
              <td class="text-green" style="font-weight:700">${fmtAvg(p.avg_per_turn)}</td>
              <td>${p.legs_won}/${p.legs_played}</td>
              <td>${p.count_180 > 0 ? `<span class="text-gold">★ ${p.count_180}</span>` : '—'}</td>
              <td>${p.best_checkout > 0 ? p.best_checkout : '—'}</td>
              <td>${p.highest_turn > 0 ? p.highest_turn : '—'}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
      </div>`}
      ${idle.length ? `
        <div class="text-muted mt-3" style="font-size:10px">
          Ohne Spiele: ${idle.map(fmtName).join(', ')}
        </div>` : ''}
      <div class="text-muted mt-3" style="font-size:9px;line-height:1.6">
        Spiele / Win %: abgeschlossene Matches (X01 + Cricket). AVG, Legs, 180er, Checkouts:
        alle fertig gespielten Legs – auch aus abgebrochenen Matches.
        AVG = Punkte ÷ geworfene Darts × 3, Busts zählen mit 0 Punkten.
      </div>
    `
  }

  // ─── Head to head ──────────────────────────────────────────────────────────
  function h2hSelectHTML(id, selected) {
    return `<select class="input" id="${id}" style="flex:1">
      ${players.map(p => `<option value="${p.id}" ${p.id === selected ? 'selected' : ''}>${esc(p.name)}</option>`).join('')}
    </select>`
  }

  function h2hResultHTML(r) {
    const pA = players.find(p => p.id === r.a.id)
    const pB = players.find(p => p.id === r.b.id)
    if (r.total_games === 0) {
      return `<p class="text-muted" style="font-size:11px">Noch kein gemeinsames Spiel von ${esc(pA?.name)} und ${esc(pB?.name)}.</p>`
    }
    const stat = (label, a, b, better = 'high') => {
      const na = Number(a), nb = Number(b)
      const aWins = !isNaN(na) && !isNaN(nb) && (better === 'high' ? na > nb : na < nb)
      const bWins = !isNaN(na) && !isNaN(nb) && (better === 'high' ? nb > na : nb < na)
      return `
        <div class="h2h-stat">
          <span class="${aWins ? 'text-cyan' : ''}">${a}</span>
          <span class="text-muted">${label}</span>
          <span class="${bWins ? 'text-magenta' : ''}">${b}</span>
        </div>`
    }
    return `
      <div class="h2h-head">
        <div class="h2h-side">
          <div class="h2h-wins text-cyan">${r.a.wins}</div>
          <div style="font-size:11px">${fmtName(pA)}</div>
        </div>
        <div class="text-muted" style="font-size:10px;text-align:center">${r.total_games}<br>SPIELE</div>
        <div class="h2h-side">
          <div class="h2h-wins text-magenta">${r.b.wins}</div>
          <div style="font-size:11px">${fmtName(pB)}</div>
        </div>
      </div>
      <div class="mb-4">
        ${stat('AVG',      fmtAvg(r.a.avg), fmtAvg(r.b.avg))}
        ${stat('LEGS',     r.a.legs, r.b.legs)}
        ${stat('180s',     r.a.count_180, r.b.count_180)}
        ${stat('BEST OUT', r.a.best_checkout || '—', r.b.best_checkout || '—')}
      </div>
      <h3 class="mb-3">HISTORIE</h3>
      <div class="table-scroll" style="max-height:340px">
      <table class="table h2h-table">
        <thead>
          <tr><th>DATUM</th><th>SPIEL</th><th>LEGS</th><th title="${esc(pA?.name)}" style="color:var(--cyan)">AVG</th><th title="${esc(pB?.name)}" style="color:var(--magenta)">AVG</th><th>SIEGER</th></tr>
        </thead>
        <tbody>
          ${r.games.map(g => {
            const a = g.players.find(p => p.id === r.a.id)
            const b = g.players.find(p => p.id === r.b.id)
            const winner = g.players.find(p => p.id === g.winner_id)
            const extra = g.players.length > 2 ? ` <span class="text-muted">+${g.players.length - 2}</span>` : ''
            return `
              <tr class="game-row" data-game="${g.id}">
                <td style="white-space:nowrap" title="${fmtDateTime(g.completed_at)}">${fmtShort(g.completed_at)}</td>
                <td style="white-space:nowrap">${g.game_type} <span class="text-muted">${formatLabel(g)}</span>${extra}${abortedTag(g)}</td>
                <td style="white-space:nowrap"><span class="text-cyan">${a.legs_won}</span> : <span class="text-magenta">${b.legs_won}</span></td>
                <td class="${(a.avg ?? 0) > (b.avg ?? 0) ? 'text-green' : ''}">${fmtAvg(a.avg)}</td>
                <td class="${(b.avg ?? 0) > (a.avg ?? 0) ? 'text-green' : ''}">${fmtAvg(b.avg)}</td>
                <td class="${g.winner_id === r.a.id ? 'text-cyan' : g.winner_id === r.b.id ? 'text-magenta' : ''}">
                  ${winner ? esc(winner.name) : g.status === 'abandoned' ? '<span class="text-muted">—</span>' : '—'}
                </td>
              </tr>`
          }).join('')}
        </tbody>
      </table>
      </div>
    `
  }

  async function loadH2H() {
    const el = document.getElementById('h2h-result')
    if (!el) return
    if (!h2hA || !h2hB || h2hA === h2hB) {
      el.innerHTML = `<span class="text-red" style="font-size:11px">Bitte zwei verschiedene Spieler wählen.</span>`
      return
    }
    el.innerHTML = `<span class="text-muted" style="font-size:11px">Lädt…</span>`
    try {
      el.innerHTML = h2hResultHTML(await api.stats.headToHead(h2hA, h2hB))
    } catch (err) {
      el.innerHTML = `<span class="text-red">${esc(err.message)}</span>`
    }
  }

  // ─── Recent highlights ─────────────────────────────────────────────────────
  function highlightListHTML(rows, emptyText) {
    if (rows.length === 0) return `<p class="text-muted" style="font-size:11px">${emptyText}</p>`
    const medals = ['🥇', '🥈', '🥉']
    return rows.map((r, i) => `
      <div class="highlight-row">
        <span class="highlight-medal">${medals[i] ?? i + 1}</span>
        <span class="highlight-score ${r.score === 180 || r.score >= 100 ? 'text-gold' : 'text-green'}">${r.score}</span>
        <div class="highlight-info">
          <div>${fmtName({ name: r.player_name, avatar: r.avatar })}</div>
          <div class="text-muted" style="font-size:10px">
            ${r.darts.length ? r.darts.join(' · ') + ' — ' : ''}${r.game_type} · ${fmtDateTime(r.created_at)}
          </div>
        </div>
      </div>
    `).join('')
  }

  function highlightsHTML() {
    return `
      <div class="text-muted mb-4" style="font-size:10px">Aus den letzten ${highlights.games} X01-Spielen</div>
      <h3 class="mb-3">TOP FINISHES</h3>
      ${highlightListHTML(highlights.finishes, 'Noch keine Finishes.')}
      <h3 class="mb-3 mt-5">TOP AUFNAHMEN</h3>
      ${highlightListHTML(highlights.visits, 'Noch keine Aufnahmen.')}
      <div class="mt-4 text-muted" style="font-size:10px">
        180er in diesem Zeitraum: <span class="text-gold">${highlights.count_180}</span>
      </div>
    `
  }

  // ─── Recent games ──────────────────────────────────────────────────────────
  function recentGamesHTML() {
    if (recentGames.length === 0) return `<p class="text-muted" style="font-size:11px">Noch keine abgeschlossenen Spiele.</p>`
    return `
      <div class="table-scroll">
      <table class="table">
        <thead><tr><th>DATUM</th><th>SPIEL</th><th>ERGEBNIS</th><th>AVG</th><th>SIEGER</th></tr></thead>
        <tbody>
          ${recentGames.map(g => {
            const winner = g.players.find(p => p.id === g.winner_id)
            return `
              <tr>
                <td style="white-space:nowrap">${fmtDateTime(g.completed_at)}</td>
                <td>${g.game_type} <span class="text-muted">${formatLabel(g)}</span>${abortedTag(g)}</td>
                <td>${g.players.map(p => `${esc(p.name)} <strong class="${p.id === g.winner_id ? 'text-gold' : ''}">${p.legs_won}</strong>`).join(' : ')}</td>
                <td class="text-green">${g.game_type === 'Cricket' ? '—' : g.players.map(p => fmtAvg(p.avg)).join(' / ')}</td>
                <td class="text-gold">${winner ? fmtName(winner) : g.status === 'abandoned' ? '<span class="text-muted">kein Sieger</span>' : '—'}</td>
              </tr>`
          }).join('')}
        </tbody>
      </table>
      </div>
    `
  }

  // ─── Page ──────────────────────────────────────────────────────────────────
  appEl.innerHTML = `
    <div class="anim-fade-in">
      <h1>HALL OF FAME</h1>

      <div class="card mb-5">
        <h2>LEADERBOARD</h2>
        <div id="leaderboard-content">${leaderboardHTML()}</div>
      </div>

      <div class="grid-2 gap-5 mb-5 stats-grid">
        <div class="card">
          <h2>HEAD TO HEAD</h2>
          ${players.length < 2 ? `<p class="text-muted" style="font-size:11px">Mindestens zwei Spieler nötig.</p>` : `
            <div class="flex gap-2 mb-4" style="align-items:center">
              ${h2hSelectHTML('h2h-a', h2hA)}
              <span style="font-family:var(--font-pixel);font-size:10px;color:var(--magenta)">VS</span>
              ${h2hSelectHTML('h2h-b', h2hB)}
            </div>
            <div id="h2h-result"></div>
          `}
        </div>

        <div class="card">
          <h2>RECENT HIGHLIGHTS</h2>
          ${highlightsHTML()}
        </div>
      </div>

      <div class="card">
        <h2>LETZTE SPIELE</h2>
        ${recentGamesHTML()}
      </div>
    </div>
  `

  // Sort buttons (event delegation survives re-renders)
  document.getElementById('leaderboard-content').addEventListener('click', e => {
    const btn = e.target.closest('.sort-btn')
    if (!btn) return
    sortBy = btn.dataset.sort
    document.getElementById('leaderboard-content').innerHTML = leaderboardHTML()
  })

  // Head to head: reload whenever a selection changes
  document.getElementById('h2h-a')?.addEventListener('change', e => { h2hA = Number(e.target.value); loadH2H() })
  document.getElementById('h2h-b')?.addEventListener('change', e => { h2hB = Number(e.target.value); loadH2H() })
  if (players.length >= 2) loadH2H()
}
