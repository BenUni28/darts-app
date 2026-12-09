import { Router } from 'express'
import { getLeaderboard, getHeadToHead, getRecentGames, getHighlights } from '../db/queries/stats.js'

const router = Router()

// GET /api/stats/leaderboard — all active players, all completed games
router.get('/leaderboard', (req, res) => {
  res.json(getLeaderboard())
})

// GET /api/stats/head-to-head?player_a=1&player_b=2 — totals + full game history
router.get('/head-to-head', (req, res) => {
  const a = Number(req.query.player_a)
  const b = Number(req.query.player_b)
  if (!a || !b || a === b) {
    return res.status(400).json({ error: 'player_a and player_b must be two different player ids' })
  }
  res.json(getHeadToHead(a, b))
})

// GET /api/stats/recent-games?limit=15
router.get('/recent-games', (req, res) => {
  const limit = Math.min(Number(req.query.limit) || 15, 100)
  res.json(getRecentGames(limit))
})

// GET /api/stats/highlights?games=10 — top finishes / visits of the last N games
router.get('/highlights', (req, res) => {
  const games = Math.min(Number(req.query.games) || 10, 100)
  res.json(getHighlights({ games, top: 3 }))
})

export default router
