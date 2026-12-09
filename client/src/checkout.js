// ─── Checkout suggestions for X01 ────────────────────────────────────────────
//
// Rules (WDF / PDC playing rules):
//   • Segments 1–20 as Single (S), Double (D) or Treble (T); Outer Bull = 25, Bull = 50.
//   • Double-out: the leg must end on exactly 0 with a Double — the Bull (50)
//     counts as a Double. Landing on 1 or below 0 is a bust.
//   • Max 3 darts per visit → highest checkout is 170 (T20 T20 Bull).
//   • Bogey numbers (no 3-dart double-out possible): 169 168 166 165 163 162 159.
//
// There is no single "official" PDC chart for WHICH route to take — the table
// below is the standard route used on the pro circuit / common checkout charts
// (prefer T20/T19, leave D20/D16/D8 etc.). Every entry is validated against the
// rules at load time, so a typo can never show an illegal finish.
//
// Notation: S20 = single 20, D16 = double 16, T19 = treble 19,
//           25 = outer bull (single bull), BULL = bullseye (50, counts as double)

const STANDARD = {
  170:'T20 T20 BULL', 167:'T20 T19 BULL', 164:'T20 T18 BULL', 161:'T20 T17 BULL',
  160:'T20 T20 D20',  158:'T20 T20 D19',  157:'T20 T19 D20',  156:'T20 T20 D18',
  155:'T20 T19 D19',  154:'T20 T18 D20',  153:'T20 T19 D18',  152:'T20 T20 D16',
  151:'T20 T17 D20',  150:'T20 T18 D18',  149:'T20 T19 D16',  148:'T20 T16 D20',
  147:'T20 T17 D18',  146:'T20 T18 D16',  145:'T20 T15 D20',  144:'T20 T20 D12',
  143:'T20 T17 D16',  142:'T20 T14 D20',  141:'T20 T19 D12',  140:'T20 T20 D10',
  139:'T20 T13 D20',  138:'T20 T18 D12',  137:'T20 T19 D10',  136:'T20 T20 D8',
  135:'T20 T17 D12',  134:'T20 T14 D16',  133:'T20 T19 D8',   132:'T20 T16 D12',
  131:'T20 T13 D16',  130:'T20 T20 D5',   129:'T19 T16 D12',  128:'T18 T14 D16',
  127:'T20 T17 D8',   126:'T19 T19 D6',   125:'25 T20 D20',   124:'T20 T16 D8',
  123:'T19 T16 D9',   122:'T18 T20 D4',   121:'T20 T11 D14',  120:'T20 S20 D20',
  119:'T19 T12 D13',  118:'T20 S18 D20',  117:'T20 S17 D20',  116:'T20 S16 D20',
  115:'T20 S15 D20',  114:'T20 S14 D20',  113:'T20 S13 D20',  112:'T20 S12 D20',
  111:'T20 S19 D16',  110:'T20 BULL',     109:'T20 S9 D20',   108:'T20 S16 D16',
  107:'T19 BULL',     106:'T20 S10 D18',  105:'T20 S13 D16',  104:'T18 BULL',
  103:'T19 S10 D18',  102:'T20 S10 D16',  101:'T17 BULL',     100:'T20 D20',
   99:'T19 S10 D16',   98:'T20 D19',       97:'T19 D20',       96:'T20 D18',
   95:'T19 D19',       94:'T18 D20',       93:'T19 D18',       92:'T20 D16',
   91:'T17 D20',       90:'T20 D15',       89:'T19 D16',       88:'T20 D14',
   87:'T17 D18',       86:'T18 D16',       85:'T15 D20',       84:'T20 D12',
   83:'T17 D16',       82:'BULL D16',      81:'T19 D12',       80:'T20 D10',
   79:'T19 D11',       78:'T18 D12',       77:'T19 D10',       76:'T20 D8',
   75:'T17 D12',       74:'T14 D16',       73:'T19 D8',        72:'T16 D12',
   71:'T13 D16',       70:'T18 D8',        69:'T19 D6',        68:'T20 D4',
   67:'T17 D8',        66:'T10 D18',       65:'T19 D4',        64:'T16 D8',
   63:'T13 D12',       62:'T10 D16',       61:'T15 D8',        60:'S20 D20',
   59:'S19 D20',       58:'S18 D20',       57:'S17 D20',       56:'S16 D20',
   55:'S15 D20',       54:'S14 D20',       53:'S13 D20',       52:'S12 D20',
   51:'S11 D20',       50:'BULL',          49:'S9 D20',        48:'S16 D16',
   47:'S15 D16',       46:'S6 D20',        45:'S13 D16',       44:'S4 D20',
   43:'S3 D20',        42:'S10 D16',       41:'S9 D16',        39:'S7 D16',
   37:'S5 D16',        35:'S3 D16',        33:'S1 D16',        31:'S15 D8',
   29:'S13 D8',        27:'S11 D8',        25:'S9 D8',         23:'S7 D8',
   21:'S5 D8',         19:'S3 D8',         17:'S1 D8',         15:'S7 D4',
   13:'S5 D4',         11:'S3 D4',          9:'S1 D4',          7:'S3 D2',
    5:'S1 D2',          3:'S1 D1',
}
// Even numbers 2–40 finish directly on the matching double
for (let n = 2; n <= 40; n += 2) STANDARD[n] = `D${n / 2}`

// ─── Dart model ──────────────────────────────────────────────────────────────
function parseDart(label) {
  if (label === 'BULL') return { score: 50, isDouble: true }
  if (label === '25')   return { score: 25, isDouble: false }
  const m = /^([SDT])(\d{1,2})$/.exec(label)
  if (!m) return null
  const n = Number(m[2])
  if (n < 1 || n > 20) return null
  const mult = { S: 1, D: 2, T: 3 }[m[1]]
  return { score: n * mult, isDouble: mult === 2 }
}

function isValidRoute(remaining, darts, doubleOut) {
  if (darts.length < 1 || darts.length > 3) return false
  const parsed = darts.map(parseDart)
  if (parsed.some(d => !d)) return false
  if (parsed.reduce((s, d) => s + d.score, 0) !== remaining) return false
  if (doubleOut && !parsed.at(-1).isDouble) return false
  // No intermediate dart may already finish / bust the leg
  let rest = remaining
  for (const d of parsed.slice(0, -1)) {
    rest -= d.score
    if (rest <= (doubleOut ? 1 : 0)) return false
  }
  return true
}

// Self-check: drop (and report) anything in the table that breaks the rules.
for (const [rem, route] of Object.entries(STANDARD)) {
  if (!isValidRoute(Number(rem), route.split(' '), true)) {
    console.error(`[checkout] invalid standard route for ${rem}: ${route}`)
    delete STANDARD[rem]
  }
}

// ─── Fallback solver (fewer darts left, or straight-out games) ───────────────
// Preference order for "setup" darts and for finishing doubles.
const SETUP = [
  'T20','T19','T18','T17','T16','T15','T14','T13','T12','T11','T10',
  ...Array.from({ length: 20 }, (_, i) => `S${20 - i}`),
  '25','BULL',
  'T9','T8','T7','T6','T5','T4','T3','T2','T1',
]
const FINISH_DOUBLES = [
  'D20','D16','D18','D12','D10','D8','D19','D14','D17','D15','D13','D11',
  'D9','D6','D4','D2','D7','D5','D3','D1','BULL',
]
const FINISH_ANY = [...SETUP, ...FINISH_DOUBLES]

function solve(remaining, dartsLeft, doubleOut) {
  const finishers = doubleOut ? FINISH_DOUBLES : FINISH_ANY
  const value = l => parseDart(l).score
  // Fewest darts first
  for (let n = 1; n <= dartsLeft; n++) {
    if (n === 1) {
      const f = finishers.find(l => value(l) === remaining)
      if (f) return [f]
    } else if (n === 2) {
      for (const f of finishers) {
        const s = SETUP.find(l => value(l) === remaining - value(f))
        if (s && isValidRoute(remaining, [s, f], doubleOut)) return [s, f]
      }
    } else {
      for (const a of SETUP) {
        const r = solve(remaining - value(a), 2, doubleOut)
        if (r && isValidRoute(remaining, [a, ...r], doubleOut)) return [a, ...r]
      }
    }
  }
  return null
}

/**
 * Suggested checkout route, or null if no finish is possible.
 *
 * @param {number}  remaining  score left
 * @param {number}  dartsLeft  darts still available this visit (1–3)
 * @param {boolean} doubleOut  game requires a double to finish
 * @returns {string[]|null}    e.g. ['T20', 'T20', 'BULL']
 */
export function getCheckout(remaining, dartsLeft = 3, doubleOut = true) {
  if (!Number.isInteger(remaining) || dartsLeft < 1) return null
  if (doubleOut && (remaining < 2 || remaining > 170)) return null
  if (!doubleOut && (remaining < 1 || remaining > 180)) return null

  if (doubleOut) {
    const std = STANDARD[remaining]?.split(' ')
    if (std && std.length <= dartsLeft) return std
  }
  return solve(remaining, Math.min(dartsLeft, 3), doubleOut)
}

export { isValidRoute }
