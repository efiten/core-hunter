import { test, expect, openSettings, openFilters, closeFilters, DEM_500M } from './fixtures.js'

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
// the ground has to cover the spot where the map projects its middle, at sea
// level and on terrain of 500 m.
test('a ray of the custom layer lands where the map projects it, on terrain too', async ({ page }) => {
  await page.route('**/dem/*', (r) => r.fulfill({ status: 200, contentType: 'image/png', body: DEM_500M }))
  await page.goto('/')
  const seen = await page.evaluate(async () => {
    const { createRayLayer } = await import('/raylayer.js')
    const gl = window.maplibregl
    const box = document.createElement('div')
    box.style.cssText = 'position:fixed;inset:0;width:600px;height:600px'
    document.body.append(box)
    const map = new gl.Map({ container: box, center: [4, 51], zoom: 14, pitch: 60, bearing: 30, interactive: false, attributionControl: false, pixelRatio: 1,
      canvasContextAttributes: { preserveDrawingBuffer: true },
      style: { version: 8, sources: { dem: { type: 'raster-dem', encoding: 'terrarium', tileSize: 256, maxzoom: 10, tiles: [location.origin + '/dem/{z}-{x}-{y}'] } },
        layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#000' } }] } })
    await map.once('load')
    const rays = createRayLayer('t', { toMerc: (lon, lat, alt) => gl.MercatorCoordinate.fromLngLat([lon, lat], alt), lngLat: (lon, lat) => new gl.LngLat(lon, lat) })
    rays.addTo(map)
    rays.setData([{ type: 'Feature', geometry: { type: 'LineString', coordinates: [[3.995, 50.998], [4.005, 51.004]] }, properties: { color: '#ff0000', op: 1, w: 8, alt: 1 } }])
    const cv = document.createElement('canvas'); cv.width = cv.height = 600
    const ctx = cv.getContext('2d')
    const read = async () => {
      await map.once('idle')
      ctx.drawImage(map.getCanvas(), 0, 0)
      const at = (x, y) => ctx.getImageData(Math.round(x), Math.round(y), 1, 1).data[0]
      const m = map.project([4, 51.001])
      return { on: at(m.x, m.y), beside: at(m.x, m.y + 60) }
    }
    const flat = await read()
    map.setTerrain({ source: 'dem', exaggeration: 1 })
    const raised = await read()
    return { flat, raised, height: Math.round(map.queryTerrainElevation([4, 51.001])) }
  })
  expect(seen).toEqual({ flat: { on: 255, beside: 0 }, raised: { on: 255, beside: 0 }, height: 500 })
})

// A phone can take the WebGL context away. MapLibre restores its own style, not
// the ray layer, and until then it has no style to read.
const R = 'aa'.repeat(32)
// In 2D there is no terrain to wait for, which is what software GL is slow at.
async function reach(page, view = '3d') {
  await page.setViewportSize({ width: 960, height: 480 }) // terrain in software GL: a small map keeps up
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.route('**/api/auth/me', (r) => r.fulfill({ json: { role: 'member', username: 'm' } }))
  await page.route('**/api/heatmap*', (r) => r.fulfill({ json: { features: [] } }))
  await page.route('**/api/points*', (r) => r.fulfill({ json: { points: [1, 2, 3].map((n) => ({ lat: 51 + n / 1000, lon: 4, rssi: -70, snr: 5, sender_id: R,
    sender_kind: 'advert_pubkey', sender_role: 'Repeater', sender_label: '', hunter_name: 'H', packet_type: 'Advert', rx_at: '2026-09-06T10:00:00Z' })) } }))
  await page.route('**/api/nodes/positions*', (r) => r.fulfill({ json: { nodes: [{ pubkey: R, name: 'Z', lat: 51.0005, lon: 4.0005 }] } }))
  await page.route('**/s3.amazonaws.com/elevation-tiles-prod/**', (r) => r.fulfill({ status: 200, contentType: 'image/png', headers: { 'access-control-allow-origin': '*' }, body: DEM_500M }))
  await page.goto(`/?mode=points&view=${view}&nodepos=reach&lat=51&lon=4&z=14&from=2026-09-06T00:00&to=2026-09-07T00:00`)
  await expectWhole(page, view)
  return errors
}
const state = (page) => page.evaluate(() => ({ rays: window.__rayCount(), rayLayer: window.__layerVisible('reach-3d'), points: window.__featureCount('points'),
  pillars: window.__layerVisible('points-3d'), dots: window.__layerVisible('points'), mesh: window.__terrain().mesh }))
const expectWhole = (page, view = '3d') => expect.poll(() => state(page), { timeout: 15000 }).toEqual({ rays: 3, rayLayer: true, points: 3, pillars: view === '3d', dots: view !== '3d', mesh: view === '3d' })
const loseContext = (page) => page.evaluate(async () => {
  const cv = document.querySelector('#map canvas')
  window.__ctx = cv.getContext('webgl2').getExtension('WEBGL_lose_context')
  const lost = new Promise((done) => cv.addEventListener('webglcontextlost', done, { once: true }))
  window.__ctx.loseContext()
  await lost
})
const restoreContext = (page) => page.evaluate(() => window.__ctx.restoreContext())

test('a lost WebGL context without a network: the map comes back whole from memory', async ({ page }) => {
  test.slow() // 3D in software GL, on two cores in CI
  const errors = await reach(page)
  let asked = 0
  await page.route('**/tiles.openfreemap.org/**', (r) => { asked++; return r.abort() })
  await page.route('**/api/**', (r) => r.abort())
  await loseContext(page)
  await restoreContext(page)
  await expectWhole(page)
  expect(asked).toBe(0)
  expect(errors).toEqual([])
})

test('what is chosen while the WebGL context is lost holds once it is back: the view, the data and the theme', async ({ page }) => {
  test.slow() // 3D in software GL, on two cores in CI
  const errors = await reach(page)
  await loseContext(page)
  await page.click('#view-toggle')
  await page.evaluate(() => window.__refresh())
  await restoreContext(page)
  await expect.poll(() => vis(page, 'points'), { timeout: 8000 }).toBe(true)
  expect(await vis(page, 'points-3d')).toBe(false)
  expect((await state(page)).mesh).toBe(false)
  await page.click('#view-toggle')
  await expectWhole(page)

  const light = page.waitForRequest('**/styles/positron')
  await loseContext(page)
  await openSettings(page, 'settings')
  await page.click('#theme-toggle')
  await page.click('#ss-close')
  await restoreContext(page)
  await light
  await expectWhole(page)
  expect(errors).toEqual([])
})

test('switching the view while a new theme is still loading does not lose the layers', async ({ page }) => {
  test.slow() // 3D in software GL, on two cores in CI
  const errors = await reach(page, '2d')
  await page.route('**/styles/positron', async (r) => { await new Promise((done) => setTimeout(done, 1500)); await r.fallback() })
  const light = page.waitForResponse('**/styles/positron')
  await openSettings(page, 'settings')
  await page.click('#theme-toggle')
  await page.click('#ss-close')
  // Each changes the old style, which stays on the map until the new one is in.
  await page.click('#view-toggle')
  await page.click('#view-toggle')
  await light
  await page.waitForTimeout(500)
  await expectWhole(page, '2d')
  expect(errors).toEqual([])
})

// The document of the basemap: the fixtures answer every style with the same
// one, so these tests give each its own ground.
const styleOf = (color) => ({ json: { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': color } }] } })
// The fallback after 1 s instead of 12.
const shortRetry = (page) => page.route('**/basemapswap.js*', async (r) => {
  const res = await r.fetch()
  await r.fulfill({ response: res, body: (await res.text()).replace('STYLE_RETRY_MS = 12000', 'STYLE_RETRY_MS = 1000') })
})
const ground = (page) => page.evaluate(() => window.__paint('bg', 'background-color'))

test('a WebGL context restored in the background keeps its basemap, however long that takes', async ({ page }) => {
  await shortRetry(page)
  await page.route('**/styles/dark', (r) => r.fulfill(styleOf('#123456')))
  await reach(page, '2d')
  expect(await ground(page)).toBe('#123456')
  await loseContext(page)
  // A page in the background gets no frames, while its timers run.
  await page.evaluate(() => {
    const raf = window.requestAnimationFrame, held = []
    window.requestAnimationFrame = (cb) => held.push(cb)
    window.__show = () => { window.requestAnimationFrame = raf; held.forEach((cb) => raf(cb)) }
  })
  await restoreContext(page)
  await page.waitForTimeout(3000) // the retry and the bare fallback would both have run
  await page.evaluate(() => window.__show())
  await expectWhole(page, '2d')
  expect(await ground(page)).toBe('#123456')
})

test('a theme that arrives while the WebGL context is lost is the one that stands after it', async ({ page }) => {
  let answer
  const asked = new Promise((done) => { answer = done })
  await page.route('**/styles/positron', (r) => new Promise((done) => answer(async () => { await r.fulfill(styleOf('#fedcba')); done() })))
  await reach(page, '2d')
  await openSettings(page, 'settings')
  await page.click('#theme-toggle')
  await page.click('#ss-close')
  const reply = await asked
  await loseContext(page)
  await page.unroute('**/styles/positron')
  await page.route('**/styles/positron', (r) => r.fulfill(styleOf('#fedcba')))
  await reply()
  await page.waitForTimeout(500)
  await restoreContext(page)
  await expect.poll(() => ground(page), { timeout: 8000 }).toBe('#fedcba')
  await expectWhole(page, '2d')
})

test('a map on the bare fallback asks for its basemap again after a lost WebGL context', async ({ page }) => {
  await shortRetry(page)
  await page.route('**/styles/positron', (r) => r.abort())
  await reach(page, '2d')
  await openSettings(page, 'settings')
  await page.click('#theme-toggle')
  await page.click('#ss-close')
  await page.waitForTimeout(3000)
  await expectWhole(page, '2d')
  await page.unroute('**/styles/positron')
  await page.route('**/styles/positron', (r) => r.fulfill(styleOf('#fedcba')))
  await loseContext(page)
  await restoreContext(page)
  await expect.poll(() => ground(page), { timeout: 8000 }).toBe('#fedcba')
  await expectWhole(page, '2d')
})

test('a basemap whose sprite never answers still leaves the data on the bare fallback', async ({ page }) => {
  await shortRetry(page)
  await page.route('**/styles/dark', (r) => { const s = styleOf('#123456'); s.json.sprite = 'https://tiles.openfreemap.org/hang/sprite'; return r.fulfill(s) })
  await page.route('**/hang/**', () => {})
  await reach(page, '2d')
  expect(await ground(page)).not.toBe('#123456')
})
