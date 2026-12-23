// Training math over workout logs. All weights are canonical kg.

// Epley estimated one-rep max. For a single, the lift is its own max.
export function epley1RM(weightKg, reps) {
  const w = Number(weightKg)
  const r = Number(reps)
  if (!isFinite(w) || !isFinite(r) || w <= 0 || r <= 0) return 0
  return r === 1 ? w : w * (1 + r / 30)
}

const isWorkingSet = s => (s.set_type || 'working') !== 'warmup'

// Compare a just-finished workout's sets against each exercise's prior best
// estimated 1RM and return the exercises where a new best was hit.
// Expects WEIGHTED sets only (see utils/measurement.js) — the caller filters,
// since a bodyweight set's weight is added load rather than the load itself.
// `previousBestByExercise` maps exercise_id -> prior best e1rm (0/absent means
// no history, which never counts as a PR).
// Shape: [{ exercise_id, e1rm, weight, reps, previousBest }]
export function detectPRs(previousBestByExercise, newSets) {
  const bestNew = new Map()
  for (const s of newSets) {
    if (!isWorkingSet(s)) continue
    const e1rm = epley1RM(s.weight, s.reps)
    if (e1rm <= 0) continue
    const current = bestNew.get(s.exercise_id)
    if (!current || e1rm > current.e1rm) {
      bestNew.set(s.exercise_id, { exercise_id: s.exercise_id, e1rm, weight: Number(s.weight), reps: Number(s.reps) })
    }
  }

  const prs = []
  for (const [exerciseId, candidate] of bestNew) {
    const previousBest = Number(previousBestByExercise?.[exerciseId] ?? 0)
    if (previousBest > 0 && candidate.e1rm > previousBest) {
      prs.push({ ...candidate, previousBest })
    }
  }
  return prs
}
