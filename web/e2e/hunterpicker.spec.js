import { test, expect, openPicker, clickClearFilters } from './fixtures.js'

// Hunter picker (#290) — generalizes the #223 target-list picker pattern to
// #f-hunter's role: browsable multi-select parity, replacing the native
// <select multiple>.

test.beforeEach(async ({ page }) => {
  // The picker's selection is a persisted filter (urlstate -> localStorage), so
  // a pick made in one navigation is restored on the next. Start every test from
  // a clean store, otherwise assertions depend on whether save() happened to run
  // before the following goto.
  //
  // The urlstate key only, not localStorage.clear(): this runs on every
  // navigation, after the fixture's own init script, so a blanket clear also
  // wipes the onboarding flag fixtures.js sets — and the first-run tour is a
  // scrim that swallows the very clicks these tests make (#316).
  await page.addInitScript(() => { try { localStorage.removeItem('ch-state') } catch (_) {} })
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: { role: 'member', username: 'm' } }))
  await page.route('**/api/heatmap*', (r) => r.fulfill({ json: { features: [] } }))
})

const H1 = { hunter_pubkey: 'abc123def456', hunter_name: 'ON8AR', count: 42 }
const H2 = { hunter_pubkey: 'def456abc123', hunter_name: 'ON7BE', count: 7 }

test('opening the picker lists hunters from /api/hunters', async ({ page }) => {
  await page.route('**/api/hunters*', (r) => r.fulfill({ json: { hunters: [H1, H2] } }))
  await page.route('**/api/points*', (r) => r.fulfill({ json: { points: [] } }))
  await page.goto('/?mode=points')
  await openPicker(page, '#hp-toggle', '#hunter-picker')
  await expect(page.locator('#hunter-picker')).toBeVisible()
  await expect(page.locator('#hp-list .tl-row')).toHaveCount(2)
  await expect(page.locator('#hp-list')).toContainText('ON8AR (42)')
  await expect(page.locator('#hp-list')).toContainText('ON7BE (7)')
})

const hunterOf = (u) => new URL(u).searchParams.get('hunter')

test('a picked selection reaches the server as a comma-separated hunter= param', async ({ page }) => {
  await page.route('**/api/hunters*', (r) => r.fulfill({ json: { hunters: [H1, H2] } }))
  const urls = []
  await page.route('**/api/points*', (r) => { urls.push(r.request().url()); return r.fulfill({ json: { points: [] } }) })
  await page.goto('/?mode=points')
  await openPicker(page, '#hp-toggle', '#hunter-picker')
  await expect(page.locator('#hp-list .tl-row')).toHaveCount(2)

  await page.locator('#hp-list .tl-row', { hasText: 'ON8AR' }).click()
  await expect.poll(() => urls.some((u) => hunterOf(u) === 'abc123def456')).toBe(true)

  await page.locator('#hp-list .tl-row', { hasText: 'ON7BE' }).click()
  await expect.poll(() => urls.some((u) => hunterOf(u) === 'abc123def456,def456abc123')).toBe(true)
  await expect(page).toHaveURL(/hunter=abc123def456%2Cdef456abc123/)
})

test('the picker keeps listing every candidate hunter after one is picked', async ({ page }) => {
  // Regression guard, mirrors the sender picker's #288 precedent: the Top
  // section's candidate query must drop the hunter filter, so an already-
  // picked hunter doesn't hide a newly-relevant one from the ranking, and the
  // main list must stay the full roster regardless of selection.
  await page.route('**/api/hunters*', (r) => r.fulfill({ json: { hunters: [H1, H2] } }))
  await page.route('**/api/points*', (r) => r.fulfill({ json: { points: [] } }))
  await page.goto('/?mode=points')
  await openPicker(page, '#hp-toggle', '#hunter-picker')
  await expect(page.locator('#hp-list .tl-row')).toHaveCount(2)

  await page.locator('#hp-list .tl-row', { hasText: 'ON8AR' }).click()
  await expect(page.locator('#hp-list .tl-row', { hasText: 'ON8AR' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#hp-list .tl-row')).toHaveCount(2)
  await page.locator('#hp-list .tl-row', { hasText: 'ON7BE' }).click()
  await expect(page.locator('#hp-list .tl-row', { hasText: 'ON7BE' })).toHaveAttribute('aria-pressed', 'true')
})

test('the Top section ranks by most recent activity, not highest count', async ({ page }) => {
  // Both hunters have candidate-point activity, so both get pinned (the
  // default pin count is 3) -- the point of this test is the ORDER: Fresh
  // (count 1, heard moments ago) must rank ahead of Stale (count 999, heard
  // years ago), since a hunter has no signal-strength concept to rank by.
  const stale = { hunter_pubkey: 'stale111111', hunter_name: 'Stale', count: 999 }
  const fresh = { hunter_pubkey: 'fresh222222', hunter_name: 'Fresh', count: 1 }
  await page.route('**/api/hunters*', (r) => r.fulfill({ json: { hunters: [stale, fresh] } }))
  await page.route('**/api/points*', (r) => r.fulfill({ json: { points: [
    { lat: 51, lon: 4, rssi: -80, hunter_pubkey: 'stale111111', rx_at: '2020-01-01T00:00:00Z' },
    { lat: 51, lon: 4, rssi: -80, hunter_pubkey: 'fresh222222', rx_at: new Date().toISOString() },
  ] } }))
  await page.goto('/?mode=points')
  await openPicker(page, '#hp-toggle', '#hunter-picker')
  await expect(page.locator('#hp-pinned .tl-row')).toHaveCount(2, { timeout: 10000 })
  const pinnedNames = await page.locator('#hp-pinned .tl-name').allTextContents()
  expect(pinnedNames[0]).toContain('Fresh')
  expect(pinnedNames[1]).toContain('Stale')
})

test('a shared URL with multiple hunters restores the selection (#196)', async ({ page }) => {
  await page.route('**/api/hunters*', (r) => r.fulfill({ json: { hunters: [H1, H2] } }))
  await page.route('**/api/points*', (r) => r.fulfill({ json: { points: [] } }))
  await page.goto('/?mode=points&hunter=abc123def456,def456abc123')
  await openPicker(page, '#hp-toggle', '#hunter-picker')
  await expect(page.locator('#hp-list .tl-row')).toHaveCount(2)
  await expect(page.locator('#hp-list .tl-row', { hasText: 'ON8AR' })).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#hp-list .tl-row', { hasText: 'ON7BE' })).toHaveAttribute('aria-pressed', 'true')
})

test('Clear also clears the hunter selection', async ({ page }) => {
  const urls = []
  await page.route('**/api/hunters*', (r) => r.fulfill({ json: { hunters: [H1] } }))
  await page.route('**/api/points*', (r) => { urls.push(r.request().url()); return r.fulfill({ json: { points: [] } }) })
  await page.goto('/?mode=points')
  await openPicker(page, '#hp-toggle', '#hunter-picker')
  await expect(page.locator('#hp-list .tl-row')).toHaveCount(1)
  await page.locator('#hp-list .tl-row', { hasText: 'ON8AR' }).click()
  await expect.poll(() => urls.some((u) => hunterOf(u) === 'abc123def456')).toBe(true)

  await page.keyboard.press('Escape')
  await expect(page.locator('#hunter-picker')).toBeHidden()
  // What Clear has to produce is a map that no longer asks for the hunter, so
  // this reads the newest request, not every request since a mark. "None of
  // them carries it" cannot be made true: a refresh issued a moment before the
  // press is recorded after it and still carries the filter it was issued
  // with, and one such entry makes every() false for the rest of the run.
  // Opening the panel is one source of those (Clear lives in it since #539),
  // and it was measured 4 times in 6 at 4 workers; moving the mark past the
  // panel left 1 in 4, since the app can refresh at any moment before the
  // press. The newest request settles instead of accumulating.
  const mark = urls.length
  await clickClearFilters(page) // Clear lives in the filter panel (#539)
  await expect.poll(() => urls.length > mark && !hunterOf(urls[urls.length - 1])).toBe(true)
  await expect(page).not.toHaveURL(/hunter=/)
})

test('closes on outside click and on Escape', async ({ page }) => {
  await page.route('**/api/hunters*', (r) => r.fulfill({ json: { hunters: [H1] } }))
  await page.route('**/api/points*', (r) => r.fulfill({ json: { points: [] } }))
  await page.goto('/?mode=points')

  await openPicker(page, '#hp-toggle', '#hunter-picker')
  await expect(page.locator('#hunter-picker')).toBeVisible()
  await page.mouse.click(10, 300) // well outside the popover
  await expect(page.locator('#hunter-picker')).toBeHidden()

  await openPicker(page, '#hp-toggle', '#hunter-picker')
  await expect(page.locator('#hunter-picker')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('#hunter-picker')).toBeHidden()
})

test('opening the hunter picker closes an already-open sender picker (distinct .ms-wrap wrappers)', async ({ page }) => {
  // Regression guard: both pickers share the .ms-wrap wrapper class (#290).
  // wirePopover's outside-click check must scope to each control's own wrap
  // element, not just any element matching the shared class -- otherwise a
  // click inside one picker would be misread as "inside" the other picker's
  // wrap too, and neither would ever close on the other's clicks.
  await page.route('**/api/hunters*', (r) => r.fulfill({ json: { hunters: [H1] } }))
  await page.route('**/api/points*', (r) => r.fulfill({ json: { points: [] } }))
  await page.goto('/?mode=points')

  await openPicker(page, '#sp-toggle', '#sender-picker')
  await expect(page.locator('#sender-picker')).toBeVisible()
  await openPicker(page, '#hp-toggle', '#hunter-picker')
  await expect(page.locator('#hunter-picker')).toBeVisible()
  await expect(page.locator('#sender-picker')).toBeHidden()
})

test('hunters past the first page are reachable on a tall viewport (#290)', async ({ page }) => {
  // The counterpart to targetpicker.spec.js's #298 test, and the reason the px
  // cap lives on .tl-scroll rather than #tp-list. A hunter row carries no
  // secondary text and no meta, so its second grid row collapses and the row is
  // ~36px against the sender picker's ~49px -- 12 x 36 = 432px, so a vh-only cap
  // stops overflowing at a viewport around 1080px, a LOWER threshold than the
  // sender picker's. The scroll handler then never fires, and with #f-hunter
  // gone there is no prefix-search fallback to reach the missing rows by.
  await page.setViewportSize({ width: 1280, height: 1600 })
  const many = Array.from({ length: 30 }, (_, i) => ({
    hunter_pubkey: 'ab' + String(i).padStart(10, '0'),
    hunter_name: 'Hunter-' + String(i).padStart(2, '0'),
    count: 30 - i,
  }))
  await page.route('**/api/hunters*', (r) => r.fulfill({ json: { hunters: many } }))
  await page.route('**/api/points*', (r) => r.fulfill({ json: { points: [] } }))
  await page.goto('/?mode=points')
  await openPicker(page, '#hp-toggle', '#hunter-picker')
  await expect(page.locator('#hp-list .tl-row')).toHaveCount(12, { timeout: 10000 })

  const list = page.locator('#hp-list')
  const overflows = await list.evaluate((el) => el.scrollHeight > el.clientHeight)
  expect(overflows).toBe(true)   // the precondition the lazy load depends on

  await list.evaluate((el) => { el.scrollTop = el.scrollHeight })
  await expect(page.locator('#hp-list .tl-row')).toHaveCount(24, { timeout: 10000 })
})

// #463: /api/hunters answers as the role the server sees, and it was fetched
// once, before /api/auth/me had answered, so a login kept the guest's
// pseudonyms on screen and a logout kept the real names.
test('the roster follows the role: pseudonyms as a guest, names after login, pseudonyms again after logout, and a pick that the new roster does not name is dropped (#463)', async ({ page }) => {
  const G1 = { hunter_pubkey: 'h1', hunter_name: 'Hunter 1', count: 42 }
  const G2 = { hunter_pubkey: 'h2', hunter_name: 'Hunter 2', count: 7 }
  let member = false
  await page.route('**/api/hunters*', (r) => r.fulfill({ json: { hunters: member ? [H1, H2] : [G1, G2] } }))
  await page.route('**/api/points*', (r) => r.fulfill({ json: { points: [] } }))
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: member ? { role: 'member', username: 'alice' } : { role: 'guest' } }))
  await page.route('**/api/auth/login', (r) => r.fulfill({ json: { ok: true } }))
  await page.route('**/api/auth/logout', (r) => r.fulfill({ status: 204 }))
  await page.goto('/?mode=hex')

  await openPicker(page, '#hp-toggle', '#hunter-picker')
  await expect(page.locator('#hp-list')).toContainText('Hunter 1 (42)')
  await page.locator('#hp-list .tl-row', { hasText: 'Hunter 1' }).click()
  await expect(page.locator('#hp-toggle')).toHaveText('Hunters (1) ▾')
  await expect(page).toHaveURL(/hunter=h1/)
  // One other hunter is served for 24 h only, and the range label says so.
  await expect(page.locator('#tr-label')).toHaveText('Last 30 days (this hunter: 24 h)')
  await page.keyboard.press('Escape')

  // Log in without a reload. The pick was a pseudonym token the member roster
  // does not name, so it goes with the roster; the label and the URL follow.
  member = true
  await page.click('#auth-btn')
  await page.fill('#login-user', 'alice')
  await page.fill('#login-pass', 'correcthorse')
  await page.click('#login-submit')
  await expect(page.locator('#auth-btn')).toHaveText(/alice/i)
  await expect(page.locator('#hp-toggle')).toHaveText('Hunters ▾')
  await expect(page).not.toHaveURL(/hunter=/)
  await openPicker(page, '#hp-toggle', '#hunter-picker')
  await expect(page.locator('#hp-list')).toContainText('ON8AR (42)')
  await expect(page.locator('#hp-list')).not.toContainText('Hunter 1')
  await page.locator('#hp-list .tl-row', { hasText: 'ON8AR' }).click()
  await expect(page).toHaveURL(/hunter=abc123def456/)
  await page.keyboard.press('Escape')

  // And back: a logged-out page must not keep the names it is no longer
  // allowed to see, nor a pubkey filter a guest cannot send.
  member = false
  await page.click('#auth-btn')
  await expect(page.locator('#auth-btn')).toHaveText(/log in/i)
  await expect(page.locator('#hp-toggle')).toHaveText('Hunters ▾')
  await openPicker(page, '#hp-toggle', '#hunter-picker')
  await expect(page.locator('#hp-list')).toContainText('Hunter 1 (42)')
  await expect(page.locator('#hp-list')).not.toContainText('ON8AR')
})

// #463: applyRole starts the roster fetch without awaiting it, so a login and
// then a logout put two in flight. When the member roster is the slower one it
// lands after the guest roster the logout asked for, and a logged-out page
// shows real names again. The member response is held open so the order is
// the one a slow network produces, not parallel-load luck.
test('a member roster that lands after the logout does not bring the names back (#463)', async ({ page }) => {
  let member = false
  let guestCount = 42
  let release, asked, served
  const held = new Promise((res) => { release = res })
  const memberAsked = new Promise((res) => { asked = res })
  const memberServed = new Promise((res) => { served = res })
  await page.route('**/api/hunters*', async (r) => {
    if (!member) return r.fulfill({ json: { hunters: [{ hunter_pubkey: 'h1', hunter_name: 'Hunter 1', count: guestCount }] } })
    asked()
    await held
    await r.fulfill({ json: { hunters: [H1, H2] } })
    served()
  })
  await page.route('**/api/points*', (r) => r.fulfill({ json: { points: [] } }))
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: member ? { role: 'member', username: 'alice' } : { role: 'guest' } }))
  await page.route('**/api/auth/login', (r) => r.fulfill({ json: { ok: true } }))
  await page.route('**/api/auth/logout', (r) => r.fulfill({ status: 204 }))
  await page.goto('/?mode=hex')
  await openPicker(page, '#hp-toggle', '#hunter-picker')
  await expect(page.locator('#hp-list')).toContainText('Hunter 1 (42)')
  await page.keyboard.press('Escape')

  member = true
  await page.click('#auth-btn')
  await page.fill('#login-user', 'alice')
  await page.fill('#login-pass', 'correcthorse')
  await page.click('#login-submit')
  await expect(page.locator('#auth-btn')).toHaveText(/alice/i)
  await memberAsked

  // Log out while the member roster is still in flight. The count moved, so
  // the guest roster the logout asked for is told apart from the boot one.
  member = false
  guestCount = 43
  await page.click('#auth-btn')
  await expect(page.locator('#auth-btn')).toHaveText(/log in/i)
  await openPicker(page, '#hp-toggle', '#hunter-picker')
  await expect(page.locator('#hp-list')).toContainText('Hunter 1 (43)')

  release()
  await memberServed
  await page.waitForTimeout(600)
  const list = await page.locator('#hp-list').textContent()
  expect(list, 'the newest roster stays').toContain('Hunter 1 (43)')
  expect(list, 'a logged-out page shows no real names').not.toContain('ON8AR')
})

// #679. The panel sits inside #bar, and `#bar select, #bar input, #bar button`
// (1,0,1) outranked the bare `.tl-row` (0,1,0): the rows wore the bar's border,
// fill, radius and padding on top of their own separator. Read off the
// computed style, since the markup and the classes were right all along.
test('a picker row is a bare row, not a bar button (#679)', async ({ page }) => {
  await page.route('**/api/hunters*', (r) => r.fulfill({ json: { hunters: [H1, H2] } }))
  await page.route('**/api/points*', (r) => r.fulfill({ json: { points: [] } }))
  await page.goto('/?mode=points')
  await openPicker(page, '#hp-toggle', '#hunter-picker')
  const row = await page.locator('#hp-list .tl-row').first().evaluate((el) => {
    const c = getComputedStyle(el)
    return { border: c.borderTopWidth, bg: c.backgroundColor, radius: c.borderTopLeftRadius, padding: c.padding }
  })
  expect(row).toEqual({ border: '0px', bg: 'rgba(0, 0, 0, 0)', radius: '0px', padding: '8px 4px' })
})

// #628. A roster of dozens and one tap per row. One control above the list: it
// says what a tap does, selects every hunter when none is picked, and clears
// the pick otherwise. Every hunter means the roster, not the page of 12 rows
// the list has rendered so far.
test('one control above the list selects every hunter, then clears them (#628)', async ({ page }) => {
  const many = Array.from({ length: 30 }, (_, i) => ({
    hunter_pubkey: `${String(i).padStart(2, '0')}aa11bb22cc`, hunter_name: `HUNTER-${String(i).padStart(2, '0')}`, count: 30 - i,
  }))
  await page.route('**/api/hunters*', (r) => r.fulfill({ json: { hunters: many } }))
  const urls = []
  await page.route('**/api/points*', (r) => { urls.push(r.request().url()); return r.fulfill({ json: { points: [] } }) })
  await page.goto('/?mode=points')
  await openPicker(page, '#hp-toggle', '#hunter-picker')
  const bulk = page.locator('#hp-bulk')
  await expect(bulk).toHaveText('Select all')

  await bulk.click()
  await expect(page.locator('#hp-toggle')).toHaveText('Hunters (30) ▾')
  await expect(bulk).toHaveText('Clear selection')
  await expect(page.locator('#hp-list .tl-row[aria-pressed="true"]')).toHaveCount(12)
  await expect.poll(() => urls.some((u) => (hunterOf(u) || '').split(',').length === 30)).toBe(true)

  // With a partial pick it still clears: the label names the one thing it does.
  await page.locator('#hp-list .tl-row').first().click()
  await expect(page.locator('#hp-toggle')).toHaveText('Hunters (29) ▾')
  await expect(bulk).toHaveText('Clear selection')
  await bulk.click()
  await expect(page.locator('#hp-toggle')).toHaveText('Hunters ▾')
  await expect(bulk).toHaveText('Select all')
  await expect(page.locator('#hp-list .tl-row[aria-pressed="true"]')).toHaveCount(0)
  await expect(page).not.toHaveURL(/[?&]hunter=/)
})

// Below member the list is who was out in the last 24 h, so it can be empty.
test('an empty roster says so', async ({ page }) => {
  await page.route('**/api/hunters*', (r) => r.fulfill({ json: { hunters: [] } }))
  await page.route('**/api/points*', (r) => r.fulfill({ json: { points: [] } }))
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: { role: 'guest' } }))
  await page.goto('/?mode=hex')
  await openPicker(page, '#hp-toggle', '#hunter-picker')
  await expect(page.locator('#hp-empty')).toHaveText('Nobody was out in the last 24 hours.')
  await expect(page.locator('#hp-top')).toBeHidden()
})

// The server ignores a pubkey the caller does not own, so it is not served in full.
test('a guest who opens a link with a pubkey still reads that the ticker is cut', async ({ page }) => {
  await page.route('**/api/hunters*', (r) => r.fulfill({ json: { hunters: [{ hunter_pubkey: 'h1', hunter_name: 'Hunter 1', count: 1 }] } }))
  await page.route('**/api/points*', (r) => r.fulfill({ json: { points: [] } }))
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: { role: 'guest' } }))
  await page.goto('/?mode=hex&hunter=' + 'ab'.repeat(32))
  await expect(page.locator('#hp-toggle')).toHaveText('Hunters (1) ▾')
  await expect(page.locator('#tr-label')).toHaveText('Last 30 days (ticker: 24 h)')
  await openPicker(page, '#hp-toggle', '#hunter-picker')
  await expect(page.locator('#hp-empty')).toBeHidden()
})

test('a hunter who opens their own companion reads no note: it is served in full', async ({ page }) => {
  const own = 'ab'.repeat(32)
  await page.route('**/api/hunters*', (r) => r.fulfill({ json: { hunters: [{ hunter_pubkey: own, hunter_name: 'Me', count: 1 }, { hunter_pubkey: 'h2', hunter_name: 'Hunter 2', count: 1 }] } }))
  await page.route('**/api/points*', (r) => r.fulfill({ json: { points: [] } }))
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: { role: 'hunter' } }))
  await page.goto('/?mode=hex&hunter=' + own)
  await expect(page.locator('#tr-label')).toHaveText('Last 30 days')
})

test('the note goes when the owner of the picked companion logs in', async ({ page }) => {
  const own = 'ab'.repeat(32)
  let role = 'guest'
  await page.route('**/api/hunters*', (r) => r.fulfill({ json: { hunters: [{ hunter_pubkey: role === 'guest' ? 'h1' : own, hunter_name: 'Me', count: 1 }] } }))
  await page.route('**/api/points*', (r) => r.fulfill({ json: { points: [] } }))
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: role === 'guest' ? { role } : { role, username: 'alice' } }))
  await page.route('**/api/auth/login', (r) => { role = 'hunter'; return r.fulfill({ json: { ok: true } }) })
  await page.goto('/?mode=hex&hunter=' + own)
  await expect(page.locator('#tr-label')).toHaveText('Last 30 days (ticker: 24 h)')
  await page.click('#auth-btn')
  await page.fill('#login-user', 'alice')
  await page.fill('#login-pass', 'correcthorse')
  await page.click('#login-submit')
  // Sooner than the 10 s refresh of a live range, which corrects the label too.
  await expect(page.locator('#tr-label')).toHaveText('Last 30 days', { timeout: 3000 })
})
