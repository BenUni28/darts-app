import db from '../connection.js'
import { getPlayerStats } from './stats.js'

// Stats are computed live (see stats.js) so they always match the game data.
export function getAllPlayers() {
  return getPlayerStats()
}

export function getPlayerById(id) {
  return getPlayerStats({ playerId: id, activeOnly: false })[0]
}

export function createPlayer({ name, avatar = null }) {
  const stmt = db.prepare(
    'INSERT INTO players (name, avatar) VALUES (?, ?)'
  )
  const result = stmt.run(name, avatar)
  return getPlayerById(result.lastInsertRowid)
}

export function updatePlayer(id, { name, avatar, is_active }) {
  const fields = []
  const values = []

  if (name !== undefined)      { fields.push('name = ?');      values.push(name) }
  if (avatar !== undefined)    { fields.push('avatar = ?');    values.push(avatar) }
  if (is_active !== undefined) { fields.push('is_active = ?'); values.push(is_active) }

  if (fields.length === 0) return getPlayerById(id)

  values.push(id)
  db.prepare(`UPDATE players SET ${fields.join(', ')} WHERE id = ?`).run(...values)
  return getPlayerById(id)
}

export function getPlayerHistory(id, limit = 20) {
  return db.prepare(`
    SELECT
      g.id, g.game_type, g.status, g.started_at, g.completed_at,
      g.legs_to_win,
      CASE WHEN g.winner_id = ? THEN 1 ELSE 0 END AS won,
      gp.legs_won,
      GROUP_CONCAT(p2.name, ', ') AS opponents
    FROM games g
    JOIN game_players gp  ON g.id = gp.game_id AND gp.player_id = ?
    JOIN game_players gp2 ON g.id = gp2.game_id AND gp2.player_id != ?
    JOIN players p2       ON gp2.player_id = p2.id
    WHERE g.status != 'abandoned'
    GROUP BY g.id
    ORDER BY g.started_at DESC
    LIMIT ?
  `).all(id, id, id, limit)
}

export function playerExists(name) {
  return db.prepare(
    'SELECT id FROM players WHERE name = ? COLLATE NOCASE'
  ).get(name) !== undefined
}
