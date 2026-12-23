// The auth flows had no E2E coverage at all — which is precisely why the S18
// verification change silently broke every other spec in this repo for six
// sessions. The register test below is the one that would have caught it.
//
// These specs drive the auth endpoints, which are rate-limited per IP. The whole
// run comes from one IP, so the suite raises AUTH_RATE_LIMIT on the API it boots
// (see playwright.config.js) — the app's default stays 5/min.
import { test, expect, mintUser, applySession, verifyPathFor } from './support/auth.js'

// Must satisfy the app's password policy: min 8, mixed case, number, symbol.
const NEW_PASSWORD = 'E2e-Changed-456!'
const REGISTER_PASSWORD = 'E2e-Register-123!'

test('an existing user can log in', async ({ page }) => {
  const account = mintUser()

  await page.goto('/login')
  await page.fill('#email', account.email)
  await page.fill('#password', account.password)
  await page.click('button[type=submit]')

  await page.waitForURL('**/')
  // Home's "Hello, <name>" banner was removed as redundant — the signed-in
  // user's name now only appears in the top nav, so that's the proof we're in
  // the authenticated shell.
  await expect(page.locator('.user-menu-name')).toHaveText(account.user.name)
})

test('registering lands on the verification screen, not the app', async ({ page }) => {
  // Email verification is a hard requirement (S18): a new account must NOT reach
  // the app until it verifies. The old fixture assumed the opposite and hung.
  const email = `e2e-register-${Date.now()}@example.test`

  await page.goto('/register')
  await page.fill('#name', 'E2E Register')
  await page.fill('#email', email)
  await page.fill('#password', REGISTER_PASSWORD)
  await page.fill('#password_confirmation', REGISTER_PASSWORD)
  await page.click('button[type=submit]')

  await page.waitForURL('**/verify-email')
  await expect(page.getByRole('heading', { name: 'Verify your email' })).toBeVisible()
})

test('a signed-in user can correct a mistyped email and then verify it', async ({ page }) => {
  const typo = `e2e-typo-${Date.now()}@example.test`
  const fixed = `e2e-fixed-${Date.now()}@example.test`

  await page.goto('/register')
  await page.fill('#name', 'E2E Typo')
  await page.fill('#email', typo)
  await page.fill('#password', REGISTER_PASSWORD)
  await page.fill('#password_confirmation', REGISTER_PASSWORD)
  await page.click('button[type=submit]')
  await page.waitForURL('**/verify-email')

  await page.getByRole('button', { name: 'Wrong email? Change it' }).click()
  await page.getByLabel('Correct email address').fill(fixed)
  await page.getByRole('button', { name: 'Send link to this address' }).click()
  await expect(page.getByText(fixed)).toBeVisible()

  await page.goto(verifyPathFor(fixed))
  await page.waitForURL('**/')
  await expect(page.locator('.user-menu-name')).toHaveText('E2E Typo')
})

test('changing the email sends the user back to verification', async ({ page }) => {
  const account = mintUser()
  const newEmail = `e2e-changed-${Date.now()}@example.test`
  await applySession(page, account)

  await page.goto('/profile')
  // Let the page's own requests finish first: one still in flight would hit the
  // verification gate and redirect by accident, hiding a missing redirect.
  await page.waitForLoadState('networkidle')
  await page.fill('#profile-email', newEmail)
  await page.getByRole('button', { name: 'Save Changes' }).click()

  await page.waitForURL('**/verify-email')
  await expect(page.getByText(newEmail)).toBeVisible()
})

test('a filled honeypot blocks registration', async ({ page }) => {
  // The test above is the other half of this pair: it drives the real form with
  // the honeypot left empty, so it fails if the trap ever catches real people.
  await page.goto('/register')
  await page.fill('#name', 'Spam Bot')
  await page.fill('#email', `e2e-bot-${Date.now()}@example.test`)
  await page.fill('#password', REGISTER_PASSWORD)
  await page.fill('#password_confirmation', REGISTER_PASSWORD)

  // Set it the way automation would — the field is off-screen, so a normal
  // fill() isn't representative. The input event is what v-model listens for.
  await page.locator('#website').evaluate(el => {
    el.value = 'http://spam.example.com'
    el.dispatchEvent(new Event('input', { bubbles: true }))
  })

  await page.click('button[type=submit]')

  await expect(page.getByText('Registration could not be completed.')).toBeVisible()
  await expect(page).toHaveURL(/\/register$/)
})

test('the honeypot is hidden from assistive tech and the keyboard', async ({ page }) => {
  await page.goto('/register')

  // If either of these regresses, the trap starts catching real people: a
  // screen-reader user would be told to fill it in, or Tab would land on it.
  await expect(page.locator('.honeypot-field')).toHaveAttribute('aria-hidden', 'true')
  await expect(page.locator('#website')).toHaveAttribute('tabindex', '-1')

  // It must also never be a required field, or the form can't submit empty.
  await expect(page.locator('#website')).not.toHaveAttribute('required', /.*/)
})

test('forgot password accepts an email address', async ({ page }) => {
  const account = mintUser()

  await page.goto('/forgot-password')
  await page.fill('#email', account.email)
  await page.click('button[type=submit]')

  // Deliberately enumeration-safe: the same confirmation regardless of whether
  // the address exists, so this asserts the message, not a per-account outcome.
  await expect(page.locator('.toast')).toContainText(/reset link/i)
})

test('a reset token sets a new password that can log in', async ({ page }) => {
  // Reset tokens are stored hashed, so the token can't be read back out of the
  // database — it's minted through the same broker the mail would use.
  const account = mintUser({ resetToken: true })

  await page.goto(`/reset-password/${account.reset_token}?email=${encodeURIComponent(account.email)}`)
  await page.fill('#password', NEW_PASSWORD)
  await page.fill('#password_confirmation', NEW_PASSWORD)
  await page.click('button[type=submit]')

  await page.waitForURL('**/login')
  // Wait for the Login view itself, not just the URL. The reset form has its own
  // #email, and it's still mounted for a tick after the route changes — filling
  // too early types into the dying form and submits an empty login.
  await expect(page.getByRole('heading', { name: 'Welcome Back' })).toBeVisible()

  // The real proof the reset landed: the new password actually authenticates.
  await page.fill('#email', account.email)
  await page.fill('#password', NEW_PASSWORD)
  await page.click('button[type=submit]')

  await page.waitForURL('**/')
  // See the note in the log-in test: the name lives in the top nav now.
  await expect(page.locator('.user-menu-name')).toHaveText(account.user.name)
})
