import { test, expect, openSettings, openFilters, closeFilters } from './fixtures.js'

// #595: 3D on the map is the app's 3D. The canvas has no DOM to read, so the
// page's hooks answer what a layer is set to, where the camera is and what
// the terrain does; the button, the URL and the Settings control are DOM.
const vis = (page, id) => page.evaluate((l) => window.__layerVisible(l), id)
const pitch = (page) => page.evaluate(() => window.__mapPitch())
const bearing = (page) => page.evaluate(() => window.__mapBearing())
const mounted = (page) => page.waitForFunction(() => window.__layerVisible && window.__layerVisible('hex') !== undefined && !!window.__terrain)

test('the view button turns 3D on: pressed, tilted to 60, bars for the flat cells, ?view=3d in the URL, and back', async ({ page }) => {
  await page.goto('/')
  await mounted(page)
  await page.waitForFunction(() => window.__layerVisible('hex'))
  await expect(page.locator('#view-toggle')).toHaveAttribute('aria-pressed', 'false')
  expect(await vis(page, 'hex-3d')).toBe(false)

  await page.click('#view-toggle')
  await expect(page.locator('#view-toggle')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('#view-toggle')).toHaveAttribute('aria-label', 'View: 3D')
  await expect(page).toHaveURL(/[?&]view=3d/)
  // The cold mode is hex: in 3D the cells are bars, the flat fill and its outline go.
  expect(await vis(page, 'hex-3d')).toBe(true)
  expect(await vis(page, 'hex')).toBe(false)
  expect(await vis(page, 'hex-outline')).toBe(false)
  await page.waitForFunction(() => Math.round(window.__mapPitch()) === 60)
  await expect(page).toHaveURL(/[?&]pitch=60/)

  await page.click('#view-toggle')
  await expect(page.locator('#view-toggle')).toHaveAttribute('aria-pressed', 'false')
  await page.waitForFunction(() => Math.round(window.__mapPitch()) === 0)
  await expect(page).not.toHaveURL(/[?&]view=/)
  await expect(page).not.toHaveURL(/[?&]pitch=/)
  expect(await vis(page, 'hex')).toBe(true)
  expect(await vis(page, 'hex-3d')).toBe(false)
})

test('a shared link carries the view and the camera: ?view=3d&pitch=45&bearing=30 lands tilted and turned, and stays so in the URL', async ({ page }) => {
  await page.goto('/?view=3d&pitch=45&bearing=30')
  await mounted(page)
  await expect(page.locator('#view-toggle')).toHaveAttribute('aria-pressed', 'true')
  expect(Math.round(await pitch(page))).toBe(45)
  expect(Math.round(await bearing(page))).toBe(30)
  await page.waitForFunction(() => window.__layerVisible('hex-3d'))
  await expect(page).toHaveURL(/[?&]view=3d/)
  await expect(page).toHaveURL(/[?&]pitch=45/)
  await expect(page).toHaveURL(/[?&]bearing=30/)
})

test('?view=3d on its own takes the fixed tilt, as the button does', async ({ page }) => {
  await page.goto('/?view=3d')
  await mounted(page)
  expect(Math.round(await pitch(page))).toBe(60)
  expect(Math.abs(Math.round(await bearing(page)))).toBe(0) // -0 from MapLibre's wrap
  await expect(page).toHaveURL(/[?&]pitch=60/)
  await expect(page).not.toHaveURL(/[?&]bearing=/)
})

test('turning the map writes the bearing into the URL, and the compass puts north back', async ({ page }) => {
  await page.goto('/')
  await mounted(page)
  // MapLibre's keyboard handler turns the map 15 degrees on Shift+Arrow; a
  // deterministic gesture, unlike a right-drag measured in pixels.
  await page.locator('.maplibregl-canvas').focus()
  await page.keyboard.press('Shift+ArrowLeft')
  await page.waitForFunction(() => Math.abs(Math.round(window.__mapBearing())) === 15)
  await expect(page).toHaveURL(/[?&]bearing=-?15/)
  await page.click('#compass-btn')
  await page.waitForFunction(() => Math.round(window.__mapBearing()) === 0)
  await expect(page).not.toHaveURL(/[?&]bearing=/)
})

test('in 3D the receptions stand as pillars, collapsed where they coincide, and Auto holds them back to zoom 19', async ({ page }) => {
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: { role: 'member', username: 'alice' } }))
  const M = 1 / 111320
  await page.route('**/api/points*', (r) => r.fulfill({ json: { points: [
    { lat: 51, lon: 4, rssi: -60, rx_at: '2026-09-06T10:00:00Z', sender_id: 'aaaa' },
    { lat: 51 + 5 * M, lon: 4, rssi: -90, rx_at: '2026-09-06T10:00:01Z', sender_id: 'aaaa' },   // 5 m: one pillar with the first
    { lat: 51.002, lon: 4.002, rssi: -100, rx_at: '2026-09-06T10:00:02Z', sender_id: 'bbbb' },
  ] } }))
  await page.route('**/api/heatmap*', (r) => r.fulfill({ json: { features: [] } }))
  await page.goto('/?mode=points&view=3d&lat=51&lon=4&z=16')
  await mounted(page)
  await page.waitForFunction(() => window.__featureCount('points') === 3)
  expect(await page.evaluate(() => window.__featureCount('points-3d'))).toBe(2)
  expect(await vis(page, 'points-3d')).toBe(true)
  expect(await vis(page, 'points')).toBe(false)
  expect(await vis(page, 'hex-3d')).toBe(false)

  await openFilters(page)
  await page.click('#lm-auto')
  await closeFilters(page)
  // Auto in 3D (#634): the cells are bars, and no pillar is built until the
  // closest zoom, since a pillar per reception is what costs the most to draw.
  await expect.poll(() => vis(page, 'hex-3d')).toBe(true)
  expect(await vis(page, 'hex')).toBe(false)
  expect(await vis(page, 'points-3d')).toBe(true)
  await expect.poll(() => page.evaluate(() => window.__featureCount('points-3d'))).toBe(0)
  expect(await page.evaluate(() => window.__paint('points-3d', 'fill-extrusion-opacity'))).toEqual(['step', ['zoom'], 0, 18.999, 0, 19, 1])
  // MapLibre zoom 19 is z=20 in the URL's Leaflet units.
  await page.goto('/?mode=auto&view=3d&lat=51&lon=4&z=20')
  await mounted(page)
  await expect.poll(() => page.evaluate(() => window.__featureCount('points-3d'))).toBe(2)
  await page.goto('/?mode=points&view=3d&lat=51&lon=4&z=16')
  await mounted(page)
  await page.waitForFunction(() => window.__featureCount('points') === 3)

  // Back in 2D the pillars are not built at all.
  await page.click('#view-toggle')
  await expect.poll(() => page.evaluate(() => window.__featureCount('points-3d'))).toBe(0)
  expect(await vis(page, 'points')).toBe(true)
})

test('3D carries the terrain: hillshade on in 3D at the Settings exaggeration, off again in 2D', async ({ page }) => {
  await page.goto('/?view=3d')
  await mounted(page)
  await page.waitForFunction(() => window.__layerVisible('hillshade'))
  expect(await page.evaluate(() => window.__paint('hillshade', 'hillshade-exaggeration'))).toBeCloseTo(0.7, 5)
  expect(await page.evaluate(() => window.__terrain().on)).toBe(true)
  await expect(page).not.toHaveURL(/[?&]exag=/) // the default stays out of the URL

  await openSettings(page)
  await expect(page.locator('#ss-exag')).toHaveValue('7')
  await page.selectOption('#ss-exag', '4')
  await expect(page).toHaveURL(/[?&]exag=4/)
  await expect.poll(() => page.evaluate(() => window.__paint('hillshade', 'hillshade-exaggeration'))).toBeCloseTo(0.4, 5)
  await page.click('#ss-close')

  await page.click('#view-toggle')
  await page.waitForFunction(() => !window.__layerVisible('hillshade'))
  expect(await page.evaluate(() => window.__terrain().on)).toBe(false)
  await expect(page).toHaveURL(/[?&]exag=4/) // a Settings choice, kept

  // A reload restores it from storage, like the theme.
  await page.goto('/')
  await mounted(page)
  await openSettings(page)
  await expect(page.locator('#ss-exag')).toHaveValue('4')
})

// The map's error listener (terrain.js reportMapError, as in the app). Any
// listener takes MapLibre's own console line away, so the listener logs every
// error but a failed DEM tile, which only leaves the map flat. The DEM tiles
// answer 500 and so does the light basemap style, since MapLibre names the URL
// in the error only for an HTTP failure. The style is asked for after a DEM
// tile has failed, so its logged error comes after the DEM error went through.
test('a basemap style that fails to load reaches the console, a failed DEM tile does not', async ({ page }) => {
  const logged = []
  page.on('console', (m) => {
    if (m.type() === 'error' && m.args().length) logged.push(m.args()[0].evaluate((e) => String(e && e.message)))
  })
  const errorsFor = async (path) => (await Promise.all(logged)).filter((t) => t.includes(path))
  let demAnswered
  const demFailed = new Promise((resolve) => { demAnswered = resolve })
  await page.route('**/elevation-tiles-prod/**', async (r) => { await r.fulfill({ status: 500, body: '' }); demAnswered() })
  await page.route('**/tiles.openfreemap.org/styles/positron', (r) => r.fulfill({ status: 500, body: '' }))
  await page.goto('/?view=3d')
  await mounted(page)
  await demFailed

  await openSettings(page)
  await page.click('#theme-toggle')
  await expect.poll(async () => (await errorsFor('/styles/positron')).length).toBeGreaterThan(0)
  expect(await errorsFor('/elevation-tiles-prod/')).toEqual([])
})

// The ray layer hands MapLibre's matrix to its own shader, so an upgrade can
// move or lose the rays without an error. Drawn on a map of its own: a ray on
// the ground has to cover the spot where the map projects its middle.
test('a ray of the custom layer lands where the map projects it', async ({ page }) => {
  await page.goto('/')
  const seen = await page.evaluate(async () => {
    const { createRayLayer } = await import('/raylayer.js')
    const box = document.createElement('div')
    box.style.cssText = 'position:fixed;inset:0;width:600px;height:600px'
    document.body.append(box)
    const map = new window.maplibregl.Map({ container: box, center: [4, 51], zoom: 14, pitch: 60, bearing: 30, interactive: false, attributionControl: false, pixelRatio: 1,
      canvasContextAttributes: { preserveDrawingBuffer: true },
      style: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#000' } }] } })
    await map.once('load')
    const rays = createRayLayer('t', { toMerc: (lon, lat, alt) => window.maplibregl.MercatorCoordinate.fromLngLat([lon, lat], alt) })
    rays.addTo(map)
    rays.setData([{ type: 'Feature', geometry: { type: 'LineString', coordinates: [[3.995, 50.998], [4.005, 51.004]] }, properties: { color: '#ff0000', op: 1, w: 8, alt: 0 } }])
    await map.once('idle')
    const cv = document.createElement('canvas'); cv.width = cv.height = 600
    const ctx = cv.getContext('2d'); ctx.drawImage(map.getCanvas(), 0, 0)
    const at = (x, y) => ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data[0]
    const m = map.project([4, 51.001])
    return { on: at(m.x, m.y), beside: at(m.x, m.y + 60) }
  })
  expect(seen).toEqual({ on: 255, beside: 0 })
})
