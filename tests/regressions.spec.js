// Bugs found in the code audit. Each test states the behaviour that was broken.
//
// Every test mints its own account: several assert on "everything this user has"
// (queued workouts, program days), which the shared worker account can't offer.
import { test, expect, api, mintUser, applySession, finishWorkout } from './support/auth.js'

async function freshAccount(page) {
  const account = mintUser()
  await applySession(page, account)
  return account
}

async function exerciseNamed(request, token, name) {
  const found = (await api(request, token, 'GET', `/exercises?search=${encodeURIComponent(name)}`)).data
  return found.find(exercise => exercise.name === name)
}

/** A one-day program built from seeded exercises, one set each. */
async function seedProgram(request, token, name, exerciseNames, active = true) {
  const exercises = []
  for (const exerciseName of exerciseNames) {
    const { id } = await exerciseNamed(request, token, exerciseName)
    exercises.push({ exercise_id: id, target_sets: 1 })
  }
  return (await api(request, token, 'POST', '/programs', {
    name, is_active: active, days: [{ day_name: name, display_order: 1, exercises }]
  })).data
}

/** Put one finished-offline workout in the outbox before the app boots. */
async function queueWorkout(page, userId) {
  await page.addInitScript(owner => {
    if (localStorage.getItem('sync')) return
    localStorage.setItem('sync', JSON.stringify({
      queue: [{ client_uuid: '11111111-1111-4111-8111-111111111111', date_timestamp: new Date().toISOString(), sets: [], _user_id: owner }],
      failed: []
    }))
  }, userId)
}

const syncState = page => page.evaluate(() => JSON.parse(localStorage.getItem('sync')))

test('a timed set on its own counts as unsaved work', async ({ page, request }) => {
  const { token } = await freshAccount(page)
  await seedProgram(request, token, 'Plank Day', ['Plank'])
  await page.goto('/')
  await page.click('.showcase-start-btn')
  await page.getByLabel('Set 1 duration in seconds').fill('60')
  await expect(page.locator('.builder-save-btn')).toBeEnabled()
})

test('a typed but unticked timed set is saved with the workout', async ({ page, request }) => {
  const { token } = await freshAccount(page)
  await seedProgram(request, token, 'Mixed Day', ['Pull-Up', 'Plank'])
  await page.goto('/')
  await page.click('.showcase-start-btn')
  await page.getByLabel('Set 1 reps').fill('8')
  await page.locator('button[title="Save Set"]').first().click()
  await page.getByLabel('Set 1 duration in seconds').fill('60')
  await finishWorkout(page)
  const logs = (await api(request, token, 'GET', '/workout-logs')).data
  expect(logs[0].sets).toHaveLength(2)
})

test('a set the server would refuse cannot be ticked', async ({ page, request }) => {
  const { token } = await freshAccount(page)
  await seedProgram(request, token, 'Pull Day', ['Pull-Up'])
  await page.goto('/')
  await page.click('.showcase-start-btn')
  const tick = page.locator('button[title="Save Set"]').first()
  await page.getByLabel('Set 1 reps').fill('100')
  await expect(tick).toBeEnabled()
  await page.getByLabel('Set 1 reps').fill('101')
  await expect(tick).toBeDisabled()

  // Saving the workout must say so rather than leave the set out.
  await page.locator('.builder-save-btn').click()
  await expect(page.getByText("a typed set can't be saved")).toBeVisible()
})

test('opening another day keeps the workout in progress', async ({ page, request }) => {
  const { token } = await freshAccount(page)
  await seedProgram(request, token, 'First', ['Pull-Up'])
  const second = await seedProgram(request, token, 'Second', ['Pull-Up'], false)
  await page.goto('/')
  await page.click('.showcase-start-btn')
  await page.getByLabel('Set 1 reps').fill('8')
  await page.locator('button[title="Save Set"]').first().click()

  const logged = () => page.evaluate(() => JSON.parse(localStorage.getItem('workout')).activeWorkoutSets.length)
  await expect.poll(logged).toBe(1)

  await page.goto(`/workout/${second.days[0].id}`)
  await expect(page.getByRole('dialog')).toContainText('in progress')
  expect(await logged()).toBe(1)

  // Choosing to discard is still possible.
  await page.getByRole('button', { name: 'Discard & Start New' }).click()
  await expect.poll(logged).toBe(0)
})

test('saving a workout again after a server error cannot duplicate it', async ({ page, request }) => {
  const { token } = await freshAccount(page)
  await seedProgram(request, token, 'Pull Day', ['Pull-Up'])
  const sent = []
  await page.route('**/api/workout-logs', async route => {
    if (route.request().method() !== 'POST') return route.continue()
    sent.push(route.request().postDataJSON().client_uuid)
    // The server stored it, but the gateway answered for it.
    if (sent.length === 1) {
      await route.fetch()
      return route.fulfill({ status: 502, body: '' })
    }
    return route.continue()
  })
  await page.goto('/')
  await page.click('.showcase-start-btn')
  await page.getByLabel('Set 1 reps').fill('8')
  await page.locator('button[title="Save Set"]').first().click()
  await page.locator('.builder-save-btn').click()
  await expect.poll(() => sent.length).toBe(1)
  await expect(page.locator('.builder-save-btn')).toBeEnabled()
  await finishWorkout(page)
  expect(sent[1]).toBe(sent[0])
  expect((await api(request, token, 'GET', '/workout-logs')).data).toHaveLength(1)
})

test('an unreachable server at startup does not sign the user out', async ({ page }) => {
  await freshAccount(page)
  await page.route('**/api/user', route => route.fulfill({ status: 503, body: '' }))
  const asked = page.waitForResponse(response => response.url().endsWith('/api/user'))
  await page.goto('/')
  await asked
  await page.waitForTimeout(500)
  expect(await page.evaluate(() => localStorage.getItem('auth_token'))).not.toBeNull()
})

for (const [reason, status] of [['rate-limited', 429], ['signed-out', 401]]) {
  test(`a ${reason} offline sync keeps the workout queued`, async ({ page }) => {
    const account = await freshAccount(page)
    await queueWorkout(page, account.user.id)
    // Only the first attempt is answered. A 401 reloads the app, and a second
    // refusal there would send it round the sign-in redirect again and again.
    let attempts = 0
    await page.route('**/api/workout-logs', route => {
      if (++attempts > 1) return
      return route.fulfill({ status, contentType: 'application/json', body: '{"message":"Refused."}' })
    })
    const tried = page.waitForResponse(response => response.url().endsWith('/api/workout-logs'))
    await page.goto('/')
    await tried
    await page.waitForTimeout(1500)
    const { queue, failed } = await syncState(page)
    expect(queue).toHaveLength(1)
    expect(failed).toHaveLength(0)
  })
}

/** Slow down the requests matching `isSlow`, and record what was asked for. */
async function watchRequests(page, pattern, parameter, isSlow) {
  const asked = []
  await page.route(pattern, async route => {
    const value = new URL(route.request().url()).searchParams.get(parameter)
    asked.push(value || 'all')
    if (isSlow(value)) await new Promise(done => setTimeout(done, 1500))
    await route.continue()
  })
  return asked
}

test('a history filter picked while another is loading is applied', async ({ page, request }) => {
  const { token } = await freshAccount(page)
  await api(request, token, 'POST', '/workout-logs', { date_timestamp: new Date().toISOString(), sets: [] })
  const asked = await watchRequests(page, '**/api/workout-logs?**', 'from', from => !!from)
  await page.goto('/history')
  await page.getByRole('button', { name: '30d' }).click()
  await page.getByRole('button', { name: '7d' }).click()
  await expect.poll(() => asked.length).toBe(3)
})

test('a Discover search typed while another is loading is applied', async ({ page }) => {
  await freshAccount(page)
  const asked = await watchRequests(page, '**/api/programs/discover**', 'search', search => search === 'first')
  await page.goto('/discover')
  await expect.poll(() => asked.length).toBe(1)
  const search = page.getByPlaceholder(/search/i)
  await search.fill('first')
  await expect.poll(() => asked.at(-1)).toBe('first')
  await search.fill('second')
  await expect.poll(() => asked.at(-1)).toBe('second')
})

test('an exercise search typed while another is loading is applied', async ({ page, request }) => {
  const { token } = await freshAccount(page)
  const program = await seedProgram(request, token, 'Search', ['Pull-Up'])
  const asked = await watchRequests(page, '**/api/exercises?**', 'search', search => search === 'squat')
  await page.goto(`/builder/${program.id}`)
  await page.getByRole('button', { name: /add exercise/i }).click()
  const dialog = page.getByRole('dialog')
  const search = dialog.getByPlaceholder(/search/i)
  await search.fill('squat')
  await expect.poll(() => asked.at(-1)).toBe('squat')
  await search.fill('plank')
  await expect.poll(() => asked.at(-1)).toBe('plank')
  // The slow, older answer must not overwrite the newer one.
  await page.waitForTimeout(2000)
  await expect(dialog).toContainText('Plank')
  await expect(dialog).not.toContainText('Squat')
})

test('saving the builder twice keeps the same days', async ({ page, request }) => {
  const { token } = await freshAccount(page)
  const program = await seedProgram(request, token, 'Builder', ['Pull-Up'])
  await page.goto(`/builder/${program.id}`)
  await page.locator('.builder-add-day-btn').click()
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  const dayIds = async () => (await api(request, token, 'GET', `/programs/${program.id}`)).data.days.map(day => day.id)
  await page.locator('.builder-save-btn').click()
  await expect(page.locator('.builder-save-btn')).toHaveText(/Saved/)
  const first = await dayIds()
  expect(first).toHaveLength(2)
  await page.locator('.builder-visibility-btn').click()
  await page.locator('.builder-save-btn').click()
  await expect(page.locator('.builder-save-btn')).toHaveText(/Saved/)
  expect(await dayIds()).toEqual(first)
})

test('long unbroken names never widen a page on a phone', async ({ page, request }) => {
  test.setTimeout(90000)
  const { token } = await freshAccount(page)
  const long = 'AnteriorPosterior'.repeat(8)

  const { id: exerciseId } = await exerciseNamed(request, token, 'Pull-Up')
  const days = [{ day_name: long, display_order: 1, exercises: [{ exercise_id: exerciseId, target_sets: 1 }] }]
  const saved = (await api(request, token, 'POST', '/programs', { name: long, days })).data
  const active = (await api(request, token, 'POST', '/programs', { name: long, is_active: true, days })).data

  await page.setViewportSize({ width: 360, height: 800 })
  const tooWide = {}
  const measure = async label => {
    await page.waitForLoadState('networkidle')
    await page.waitForTimeout(600)
    const extra = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
    if (extra > 0) tooWide[label] = extra
  }

  const pages = [['home', '/'], ['builder', `/builder/${saved.id}`], ['workout', `/workout/${active.days[0].id}`]]
  for (const [label, path] of pages) {
    await page.goto(path)
    await measure(label)
  }
  await page.goto('/')
  await page.locator('.programs-list .Program-card-header').first().click()
  await measure('home with a saved card open')

  expect(tooWide).toEqual({})
})
