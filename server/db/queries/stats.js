import db from '../connection.js'

// ============================================================================
// All stats are computed LIVE from games/legs/turns/darts — no cache table.
// That way they are always correct, even after an undo or a re-opened leg.
// (The old `player_stats` cache table is no longer read or written.)
//
// Conventions:
//   • Match results (games played / won, win %) only count COMPLETED games.
//   • Everything thrown in a FINISHED LEG counts — also when the match was
//     abandoned later (e.g. a best-of-3 stopped after leg 1). Unfinished legs
//     and running games are ignored.
//   • 3-dart average = points scored ÷ darts thrown × 3 (the official way).
//     Bust visits count as darts thrown with 0 points.
//     Darts per visit: from the `darts` table if entered dart-by-dart,
//     otherwise 3 (visit entry doesn't know how many darts finished the leg).
//   • Checkout = the visit that took a player to exactly 0 and won the leg.
// ============================================================================

// One row per X01 visit in a finished leg (completed or abandoned game).
const X01_TURNS = `
  SELECT
    t.id, t.player_id, t.score, t.is_bust, t.remaining, t.created_at,
    l.id AS leg_id, l.winner_id AS leg_winner_id,
    g.id AS game_id, g.game_type, g.completed_at,
    COALESCE(NULLIF((SELECT COUNT(*) FROM darts d WHERE d.turn_id = t.id), 0), 3) AS darts_thrown,
    CASE WHEN t.is_bust = 0 THEN t.score ELSE 0 END AS points,
    CASE WHEN t.is_bust = 0 AND t.remaining = 0 AND l.winner_id = t.player_id
         THEN 1 ELSE 0 END AS is_checkout
  FROM turns t
  JOIN legs  l ON t.leg_id  = l.id
  JOIN games g ON l.game_id = g.id
  WHERE l.status = 'completed'
    AND g.status IN ('completed', 'abandoned')
    AND g.game_type IN ('501', '301')
`

const avgExpr = (points, darts) =>
  `CASE WHEN COALESCE(${darts}, 0) = 0 THEN NULL
        ELSE ROUND(${points} * 3.0 / ${darts}, 2) END`

/**
 * Full stats for every player (or one, if playerId given).
 */
export function getPlayerStats({ playerId = null, activeOnly = true } = {}) {
  const where = [
    activeOnly ? 'p.is_active = 1' : '1 = 1',
    playerId !== null ? 'p.id = @playerId' : '1 = 1',
  ].join(' AND ')

  return db.prepare(`
    WITH x AS (${X01_TURNS}),
    x01 AS (
      SELECT player_id,
        SUM(points)                    AS points,
        SUM(darts_thrown)              AS darts,
        COUNT(*)                       AS visits,
        MAX(points)                    AS highest_turn,
        SUM(is_bust = 0 AND score = 180)                AS count_180,
        SUM(is_bust = 0 AND score >= 140 AND score < 180) AS count_140_plus,
        SUM(is_bust = 0 AND score >= 100 AND score < 140) AS count_100_plus,
        SUM(is_bust)                   AS count_bust,
        MAX(CASE WHEN is_checkout = 1 THEN score END) AS best_checkout,
        SUM(is_checkout)               AS checkouts
      FROM x GROUP BY player_id
    ),
    games_agg AS (
      SELECT gp.player_id,
        COUNT(*)                                   AS games_played,
        SUM(g.winner_id = gp.player_id)            AS games_won,
        SUM(g.game_type IN ('501','301'))          AS games_x01,
        SUM(g.game_type = 'Cricket')               AS games_cricket,
        SUM(g.game_type = 'Cricket' AND g.winner_id = gp.player_id) AS games_cricket_won
      FROM game_players gp
      JOIN games g ON g.id = gp.game_id
      WHERE g.status = 'completed'
      GROUP BY gp.player_id
    ),
    legs_agg AS (
      SELECT gp.player_id,
        COUNT(l.id)                         AS legs_played,
        SUM(l.winner_id = gp.player_id)     AS legs_won
      FROM game_players gp
      JOIN games g ON g.id = gp.game_id AND g.status IN ('completed', 'abandoned')
      JOIN legs  l ON l.game_id = g.id   AND l.status = 'completed'
      GROUP BY gp.player_id
    )
    SELECT
      p.id, p.name, p.avatar, p.created_at, p.is_active,
      COALESCE(ga.games_played, 0)      AS games_played,
      COALESCE(ga.games_won, 0)         AS games_won,
      COALESCE(ga.games_x01, 0)         AS games_x01,
      COALESCE(ga.games_cricket, 0)     AS games_cricket,
      COALESCE(ga.games_cricket_won, 0) AS games_cricket_won,
      CASE WHEN COALESCE(ga.games_played, 0) = 0 THEN 0
           ELSE ROUND(ga.games_won * 100.0 / ga.games_played, 1) END AS win_pct,
      COALESCE(la.legs_played, 0)       AS legs_played,
      COALESCE(la.legs_won, 0)          AS legs_won,
      COALESCE(x01.visits, 0)           AS total_turns,
      COALESCE(x01.points, 0)           AS total_scored,
      COALESCE(x01.darts, 0)            AS darts_thrown,
      ${avgExpr('x01.points', 'x01.darts')} AS avg_per_turn,
      COALESCE(x01.highest_turn, 0)     AS highest_turn,
      COALESCE(x01.count_180, 0)        AS count_180,
      COALESCE(x01.count_140_plus, 0)   AS count_140_plus,
      COALESCE(x01.count_100_plus, 0)   AS count_100_plus,
      COALESCE(x01.count_bust, 0)       AS count_bust,
      COALESCE(x01.best_checkout, 0)    AS best_checkout,
      COALESCE(x01.checkouts, 0)        AS checkouts
    FROM players p
    LEFT JOIN games_agg ga ON ga.player_id = p.id
    LEFT JOIN legs_agg  la ON la.player_id = p.id
    LEFT JOIN x01          ON x01.player_id = p.id
    WHERE ${where}
    ORDER BY p.name COLLATE NOCASE
  `).all(playerId !== null ? { playerId } : {})
}

/**
 * Leaderboard — every active player, all completed games compared.
 * Sorting happens client-side; default order here is win% then average.
 */
export function getLeaderboard() {
  return getPlayerStats().sort((a, b) =>
    (b.win_pct - a.win_pct) || ((b.avg_per_turn ?? 0) - (a.avg_per_turn ?? 0)))
}

// ─── Game summaries (used by head-to-head and recent games) ────────────────
// Games that appear in histories: completed ones, plus abandoned ones in which
// at least one leg was finished (those legs count, the match has no winner).
const COUNTED_GAME = `(
  g.status = 'completed' OR (
    g.status = 'abandoned' AND EXISTS (
      SELECT 1 FROM legs lx WHERE lx.game_id = g.id AND lx.status = 'completed')))`

function summarizeGames(gameIds) {
  if (gameIds.length === 0) return []
  const ids = JSON.stringify(gameIds)

  const games = db.prepare(`
    SELECT id, game_type, status, started_at, completed_at, legs_to_win, double_out, winner_id
    FROM games WHERE id IN (SELECT value FROM json_each(?))
    ORDER BY completed_at DESC, id DESC
  `).all(ids)

  const players = db.prepare(`
    SELECT gp.game_id, p.id, p.name, p.avatar, gp.legs_won, gp.turn_order
    FROM game_players gp JOIN players p ON p.id = gp.player_id
    WHERE gp.game_id IN (SELECT value FROM json_each(?))
    ORDER BY gp.turn_order
  `).all(ids)

  const x01 = db.prepare(`
    WITH x AS (${X01_TURNS})
    SELECT game_id, player_id,
      SUM(points) AS points, SUM(darts_thrown) AS darts,
      ${avgExpr('SUM(points)', 'SUM(darts_thrown)')} AS avg,
      MAX(CASE WHEN is_checkout = 1 THEN score END) AS best_checkout,
      SUM(is_bust = 0 AND score = 180) AS count_180
    FROM x WHERE game_id IN (SELECT value FROM json_each(?))
    GROUP BY game_id, player_id
  `).all(ids)
  const x01Map = new Map(x01.map(r => [`${r.game_id}-${r.player_id}`, r]))

  return games.map(g => ({
    ...g,
    players: players.filter(p => p.game_id === g.id).map(p => {
      const s = x01Map.get(`${g.id}-${p.id}`)
      return {
        id: p.id, name: p.name, avatar: p.avatar,
        legs_won: p.legs_won, turn_order: p.turn_order,
        avg: s?.avg ?? null, points: s?.points ?? 0, darts: s?.darts ?? 0,
        best_checkout: s?.best_checkout ?? null, count_180: s?.count_180 ?? 0,
      }
    }),
  }))
}

/**
 * Head-to-head: complete history of every completed game both players took
 * part in, plus totals (wins, legs, overall average in those games).
 */
export function getHeadToHead(playerAId, playerBId) {
  const ids = db.prepare(`
    SELECT g.id FROM games g
    JOIN game_players a ON a.game_id = g.id AND a.player_id = ?
    JOIN game_players b ON b.game_id = g.id AND b.player_id = ?
    WHERE ${COUNTED_GAME}
  `).all(playerAId, playerBId).map(r => r.id)

  const games = summarizeGames(ids)

  const totals = id => {
    let wins = 0, legs = 0, points = 0, darts = 0, best = 0, c180 = 0
    for (const g of games) {
      const p = g.players.find(p => p.id === id)
      if (!p) continue
      if (g.winner_id === id) wins++
      legs   += p.legs_won
      points += p.points
      darts  += p.darts
      c180   += p.count_180
      best    = Math.max(best, p.best_checkout ?? 0)
    }
    return {
      wins, legs, count_180: c180, best_checkout: best,
      avg: darts ? Math.round(points * 300 / darts) / 100 : null,
    }
  }

  return {
    total_games: games.length,
    a: { id: playerAId, ...totals(playerAId) },
    b: { id: playerBId, ...totals(playerBId) },
    games,
  }
}

/**
 * Most recent completed games (any type) with result and averages.
 */
export function getRecentGames(limit = 15) {
  const ids = db.prepare(`
    SELECT g.id FROM games g WHERE ${COUNTED_GAME}
    ORDER BY g.completed_at DESC, g.id DESC LIMIT ?
  `).all(limit).map(r => r.id)
  return summarizeGames(ids)
}

/**
 * Recent highlights: the top finishes and top visits from the last N
 * completed X01 games.
 */
export function getHighlights({ games = 10, top = 3 } = {}) {
  const ids = JSON.stringify(db.prepare(`
    SELECT g.id FROM games g
    WHERE ${COUNTED_GAME} AND g.game_type IN ('501', '301')
    ORDER BY g.completed_at DESC, g.id DESC LIMIT ?
  `).all(games).map(r => r.id))

  const pick = (cond, order) => db.prepare(`
    WITH x AS (${X01_TURNS})
    SELECT x.id AS turn_id, x.score, x.darts_thrown, x.created_at, x.game_id, x.game_type,
           p.id AS player_id, p.name AS player_name, p.avatar
    FROM x JOIN players p ON p.id = x.player_id
    WHERE x.game_id IN (SELECT value FROM json_each(?)) AND ${cond}
    ORDER BY ${order}
    LIMIT ?
  `).all(ids, top)

  const finishes = pick('x.is_checkout = 1', 'x.score DESC, x.darts_thrown ASC, x.created_at DESC')
  const visits   = pick('x.is_bust = 0',     'x.score DESC, x.created_at DESC')

  // Attach dart-by-dart detail (e.g. T20 T11 D14) where it was recorded
  const dartsStmt = db.prepare(
    'SELECT segment, multiplier FROM darts WHERE turn_id = ? ORDER BY dart_number')
  const label = ({ segment: s, multiplier: m }) =>
    s === 0 ? 'MISS' : s === 25 ? (m === 2 ? 'BULL' : '25') : `${'SDT'[m - 1]}${s}`
  for (const row of [...finishes, ...visits]) {
    row.darts = dartsStmt.all(row.turn_id).map(label)
  }

  const count180 = db.prepare(`
    WITH x AS (${X01_TURNS})
    SELECT COUNT(*) AS n FROM x
    WHERE x.game_id IN (SELECT value FROM json_each(?)) AND x.is_bust = 0 AND x.score = 180
  `).get(ids).n

  return { games: JSON.parse(ids).length, finishes, visits, count_180: count180 }
}
