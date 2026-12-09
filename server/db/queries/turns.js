import db from '../connection.js'
import { calcTurn, startingScore } from '../../services/scoring.js'
import { processCricketDart, checkCricketWin, CRICKET_SEGMENTS } from '../../services/cricket.js'

/**
 * Submit a turn (3-dart visit) for an X01 game.
 * Everything — insert turn, insert darts, check for leg/game win — happens
 * atomically inside one transaction.
 *
 * @param {object} opts
 * @param {number} opts.gameId
 * @param {number} opts.playerId
 * @param {number} opts.score         - Total for this visit (0–180)
 * @param {Array}  opts.darts         - [{ segment, multiplier }, ...] up to 3 darts
 * @returns {{ turn, legComplete, gameComplete, isBust }}
 */
export function submitTurn({ gameId, playerId, score, darts = [] }) {
  return db.transaction(() => {
    const game = db.prepare('SELECT * FROM games WHERE id = ?').get(gameId)
    if (!game) throw new Error('Game not found')
    if (game.status !== 'in_progress') throw new Error('Game is not in progress')

    const leg = db.prepare(`
      SELECT * FROM legs WHERE game_id = ? AND status = 'in_progress'
      ORDER BY leg_number DESC LIMIT 1
    `).get(gameId)
    if (!leg) throw new Error('No active leg found')

    // Get player's current remaining score
    const lastTurn = db.prepare(`
      SELECT remaining FROM turns
      WHERE leg_id = ? AND player_id = ?
      ORDER BY turn_number DESC LIMIT 1
    `).get(leg.id, playerId)

    const currentRemaining = lastTurn?.remaining ?? startingScore(game.game_type)

    // Determine turn number (next in sequence for this leg)
    const turnCount = db.prepare(
      'SELECT COUNT(*) AS cnt FROM turns WHERE leg_id = ?'
    ).get(leg.id).cnt
    const turnNumber = turnCount + 1

    // Check bust / win
    const lastDart = darts.length > 0 ? darts[darts.length - 1] : null
    const { isBust, isWin, newRemaining } = calcTurn(
      currentRemaining, score, game.double_out === 1, lastDart
    )

    // Insert the turn
    const turnResult = db.prepare(`
      INSERT INTO turns (leg_id, player_id, turn_number, score, is_bust, remaining)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(leg.id, playerId, turnNumber, score, isBust ? 1 : 0, newRemaining)

    const turnId = turnResult.lastInsertRowid

    // Insert individual darts (if provided)
    if (darts.length > 0) {
      const insertDart = db.prepare(`
        INSERT INTO darts (turn_id, dart_number, segment, multiplier, score)
        VALUES (?, ?, ?, ?, ?)
      `)
      darts.forEach((dart, i) => {
        const dartScore = dart.segment === 25 && dart.multiplier === 2 ? 50
          : dart.segment === 25 ? 25
          : dart.segment * dart.multiplier
        insertDart.run(turnId, i + 1, dart.segment, dart.multiplier, dartScore)
      })
    }

    let legComplete = false
    let gameComplete = false

    if (isWin) {
      // Close this leg
      db.prepare(`
        UPDATE legs
        SET status = 'completed', winner_id = ?, completed_at = datetime('now')
        WHERE id = ?
      `).run(playerId, leg.id)

      // Increment legs_won for this player
      db.prepare(`
        UPDATE game_players SET legs_won = legs_won + 1
        WHERE game_id = ? AND player_id = ?
      `).run(gameId, playerId)

      legComplete = true

      // Check if player has won the match
      const gp = db.prepare(`
        SELECT legs_won FROM game_players WHERE game_id = ? AND player_id = ?
      `).get(gameId, playerId)

      if (gp.legs_won >= game.legs_to_win) {
        db.prepare(`
          UPDATE games
          SET status = 'completed', winner_id = ?, completed_at = datetime('now')
          WHERE id = ?
        `).run(playerId, gameId)
        gameComplete = true
      } else {
        // Start the next leg
        const nextLegNumber = leg.leg_number + 1
        db.prepare(`
          INSERT INTO legs (game_id, leg_number) VALUES (?, ?)
        `).run(gameId, nextLegNumber)
      }
    }

    return {
      turnId,
      isBust,
      isWin,
      newRemaining,
      legComplete,
      gameComplete
    }
  })()
}

/**
 * Submit a turn for a Cricket game.
 * Reads cricket_state, processes each dart through the cricket scoring logic,
 * writes updated marks/points back, and checks for a win.
 */
export function submitCricketTurn({ gameId, playerId, darts = [] }) {
  return db.transaction(() => {
    const game = db.prepare('SELECT * FROM games WHERE id = ?').get(gameId)
    if (!game) throw new Error('Game not found')
    if (game.status !== 'in_progress') throw new Error('Game is not in progress')

    const leg = db.prepare(`
      SELECT * FROM legs WHERE game_id = ? AND status = 'in_progress'
      ORDER BY leg_number DESC LIMIT 1
    `).get(gameId)
    if (!leg) throw new Error('No active leg found')

    const allPlayerIds = db.prepare(
      'SELECT player_id FROM game_players WHERE game_id = ? ORDER BY turn_order'
    ).all(gameId).map(r => r.player_id)

    // Load cricket_state into a nested map: state[playerId][segment] = { marks, points }
    const stateRows = db.prepare(
      'SELECT player_id, segment, marks, points FROM cricket_state WHERE leg_id = ?'
    ).all(leg.id)

    const state = {}
    for (const row of stateRows) {
      if (!state[row.player_id]) state[row.player_id] = {}
      state[row.player_id][row.segment] = { marks: row.marks, points: row.points }
    }

    // Process each dart, updating local state between darts so carry-over is correct
    let totalPointsThisTurn = 0
    const segmentUpdates = {} // segment -> { newMarks, addedPoints }

    for (const dart of darts) {
      const { newMarks, pointsScored } = processCricketDart(
        state, playerId, dart.segment, dart.multiplier, allPlayerIds
      )
      if (CRICKET_SEGMENTS.includes(dart.segment)) {
        // Update local state so the next dart in this turn sees the new marks
        if (!state[playerId]) state[playerId] = {}
        const prev = state[playerId][dart.segment] ?? { marks: 0, points: 0 }
        state[playerId][dart.segment] = {
          marks:  newMarks,
          points: prev.points + pointsScored
        }
        // Accumulate updates per segment (multiple darts can hit the same segment)
        if (!segmentUpdates[dart.segment]) {
          segmentUpdates[dart.segment] = { newMarks, addedPoints: pointsScored }
        } else {
          segmentUpdates[dart.segment].newMarks    = newMarks
          segmentUpdates[dart.segment].addedPoints += pointsScored
        }
      }
      totalPointsThisTurn += pointsScored
    }

    // Persist cricket_state changes
    const updateMark = db.prepare(`
      UPDATE cricket_state
      SET marks = ?, points = points + ?
      WHERE leg_id = ? AND player_id = ? AND segment = ?
    `)
    for (const [seg, upd] of Object.entries(segmentUpdates)) {
      updateMark.run(upd.newMarks, upd.addedPoints, leg.id, playerId, Number(seg))
    }

    // Insert turn — score = points scored this visit, remaining = cumulative points
    const playerTotalPoints = CRICKET_SEGMENTS.reduce(
      (sum, seg) => sum + (state[playerId]?.[seg]?.points ?? 0), 0
    )
    const turnCount = db.prepare(
      'SELECT COUNT(*) AS cnt FROM turns WHERE leg_id = ?'
    ).get(leg.id).cnt

    const turnResult = db.prepare(`
      INSERT INTO turns (leg_id, player_id, turn_number, score, is_bust, remaining)
      VALUES (?, ?, ?, ?, 0, ?)
    `).run(leg.id, playerId, turnCount + 1, totalPointsThisTurn, playerTotalPoints)

    const turnId = turnResult.lastInsertRowid

    // Insert individual darts
    if (darts.length > 0) {
      const insertDart = db.prepare(`
        INSERT INTO darts (turn_id, dart_number, segment, multiplier, score)
        VALUES (?, ?, ?, ?, ?)
      `)
      darts.forEach((dart, i) => {
        const s = dart.segment === 25 ? 25 * dart.multiplier : dart.segment * dart.multiplier
        insertDart.run(turnId, i + 1, dart.segment, dart.multiplier, s)
      })
    }

    // Check win condition
    const isWin = checkCricketWin(state, playerId, allPlayerIds)
    let legComplete  = false
    let gameComplete = false

    if (isWin) {
      db.prepare(`
        UPDATE legs SET status = 'completed', winner_id = ?, completed_at = datetime('now')
        WHERE id = ?
      `).run(playerId, leg.id)

      db.prepare(`
        UPDATE game_players SET legs_won = legs_won + 1
        WHERE game_id = ? AND player_id = ?
      `).run(gameId, playerId)

      legComplete = true

      const gp = db.prepare(
        'SELECT legs_won FROM game_players WHERE game_id = ? AND player_id = ?'
      ).get(gameId, playerId)

      if (gp.legs_won >= game.legs_to_win) {
        db.prepare(`
          UPDATE games SET status = 'completed', winner_id = ?, completed_at = datetime('now')
          WHERE id = ?
        `).run(playerId, gameId)
        gameComplete = true
      } else {
        const nextLegNumber = leg.leg_number + 1
        db.prepare('INSERT INTO legs (game_id, leg_number) VALUES (?, ?)').run(gameId, nextLegNumber)

        // Seed cricket_state for the new leg
        const newLegId = db.prepare(
          'SELECT id FROM legs WHERE game_id = ? AND leg_number = ?'
        ).get(gameId, nextLegNumber).id

        const insertMark = db.prepare(
          'INSERT INTO cricket_state (leg_id, player_id, segment) VALUES (?, ?, ?)'
        )
        for (const pid of allPlayerIds) {
          for (const seg of CRICKET_SEGMENTS) {
            insertMark.run(newLegId, pid, seg)
          }
        }
      }
    }

    return { turnId, isBust: false, isWin, legComplete, gameComplete }
  })()
}

/**
 * Rebuild a Cricket leg's marks/points by replaying all remaining turns.
 * Needed after an undo, because cricket_state only stores the running totals.
 */
function replayCricketLeg(gameId, legId) {
  const allPlayerIds = db.prepare(
    'SELECT player_id FROM game_players WHERE game_id = ? ORDER BY turn_order'
  ).all(gameId).map(r => r.player_id)

  const state = {}
  const turns = db.prepare(
    'SELECT id, player_id FROM turns WHERE leg_id = ? ORDER BY turn_number'
  ).all(legId)
  const dartsStmt = db.prepare(
    'SELECT segment, multiplier FROM darts WHERE turn_id = ? ORDER BY dart_number'
  )
  for (const t of turns) {
    for (const d of dartsStmt.all(t.id)) {
      const { newMarks, pointsScored } =
        processCricketDart(state, t.player_id, d.segment, d.multiplier, allPlayerIds)
      if (!CRICKET_SEGMENTS.includes(d.segment)) continue
      state[t.player_id] ??= {}
      const prev = state[t.player_id][d.segment] ?? { marks: 0, points: 0 }
      state[t.player_id][d.segment] = { marks: newMarks, points: prev.points + pointsScored }
    }
  }

  db.prepare('UPDATE cricket_state SET marks = 0, points = 0 WHERE leg_id = ?').run(legId)
  const upd = db.prepare(
    'UPDATE cricket_state SET marks = ?, points = ? WHERE leg_id = ? AND player_id = ? AND segment = ?'
  )
  for (const [pid, segs] of Object.entries(state)) {
    for (const [seg, v] of Object.entries(segs)) upd.run(v.marks, v.points, legId, Number(pid), Number(seg))
  }
}

/**
 * Undo the last turn of a game.
 * • If a new leg was just started and is still empty, it is removed and the
 *   previous leg's winning visit is undone (so a checkout can be corrected).
 * • Re-opens a completed leg / game when its winning visit is undone.
 * • Cricket: marks and points are rebuilt from the remaining darts.
 */
export function undoLastTurn(gameId) {
  return db.transaction(() => {
    const game = db.prepare('SELECT * FROM games WHERE id = ?').get(gameId)
    if (!game) throw new Error('Game not found')

    let leg = db.prepare(`
      SELECT * FROM legs WHERE game_id = ?
      ORDER BY leg_number DESC LIMIT 1
    `).get(gameId)
    if (!leg) throw new Error('No leg found')

    const countTurns = id =>
      db.prepare('SELECT COUNT(*) AS n FROM turns WHERE leg_id = ?').get(id).n

    // Fresh, empty leg after a leg win → drop it and step back into the previous leg
    if (countTurns(leg.id) === 0 && leg.leg_number > 1) {
      db.prepare('DELETE FROM legs WHERE id = ?').run(leg.id)   // cricket_state cascades
      leg = db.prepare(`
        SELECT * FROM legs WHERE game_id = ? ORDER BY leg_number DESC LIMIT 1
      `).get(gameId)
    }

    const lastTurn = db.prepare(`
      SELECT * FROM turns WHERE leg_id = ?
      ORDER BY turn_number DESC LIMIT 1
    `).get(leg.id)
    if (!lastTurn) throw new Error('Nothing to undo')

    if (leg.status === 'completed') {
      db.prepare(`
        UPDATE legs SET status = 'in_progress', winner_id = NULL, completed_at = NULL
        WHERE id = ?
      `).run(leg.id)

      db.prepare(`
        UPDATE game_players SET legs_won = MAX(0, legs_won - 1)
        WHERE game_id = ? AND player_id = ?
      `).run(gameId, leg.winner_id)

      if (game.status === 'completed') {
        db.prepare(`
          UPDATE games SET status = 'in_progress', winner_id = NULL, completed_at = NULL
          WHERE id = ?
        `).run(gameId)
      }
    }

    db.prepare('DELETE FROM turns WHERE id = ?').run(lastTurn.id)   // darts cascade

    if (game.game_type === 'Cricket') replayCricketLeg(gameId, leg.id)

    return { undonePlayerId: lastTurn.player_id }
  })()
}
