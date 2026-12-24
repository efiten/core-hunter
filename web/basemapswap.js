// The theme swap (#626). setStyle drops every overlay, so the signal layers
// have to be mounted again on the new style. Which moment that is was measured
// against MapLibre 4.7.1, in a browser, with a style whose sources never answer:
// the case this issue is actually about.
//
//   - 'style.load' does not fire on setStyle at all (since 5.16 it does, on a
//     diff too).
//   - Immediately after setStyle, isStyleLoaded() is still true, for the OLD
//     style, so anything reading it there gets the previous answer.
//   - Exactly one 'styledata' fires, at +23..31 ms, with isStyleLoaded() false.
//   - isStyleLoaded() then never goes true (polled 12 s) and 'idle' never
//     fires: both wait on the sources, not on the style document.
//   - addSource/addLayer at that 'styledata' moment succeed, and the layers are
//     still on the map three seconds later (on 5.24.2 too).
//
// So the overlays mount on 'styledata' and do not wait for tiles. 'idle' was
// the old hook, and waiting there for tiles it could not get is what left the
// map on a flat background for twelve seconds.
//
// Copied byte-for-byte into app/src/ and web/ (web/parity.test.js pins it):
// neither deploy path can ship a file outside its own directory, and both
// surfaces swap their basemap the same way.

// How long the safety net waits before deciding the style is not coming.
// Unchanged from the timer it replaces: it is a net, not a race.
export const STYLE_RETRY_MS = 12000

// What that timer does when it fires. The hosted style gets one more chance
// before the map gives up on it, because a style that was merely slow used to
// be discarded for the rest of the session. Past that the bare background
// stands and nothing re-swaps: it needs no network, so a further attempt would
// be a loop rather than a recovery.
export function nextStyleAttempt(attempt) {
  return Number.isFinite(attempt) && attempt >= 1 ? 'bare' : 'retry'
}

// The layer order is declared per surface (the two do not draw the same set)
// and applied by moving each present layer to the top in declared order — see
// LAYER_ORDER in huntmap.js and mapcore.js. That needs no helper here, so
// there is none: the stack is data, and one loop applies it.

// onNewStyle runs cb once the next style can take layers. That is a 'styledata'
// (above), but not just any: MapLibre keeps the old style on the map while it
// fetches the new one, and a paint change on the old one, by a drag that loads
// terrain for instance, fires 'styledata' too. Layers added then go away with
// the old style. So it waits until the map holds another style document.
// An earlier wait is not called off by a later one: a style that hangs halfway
// leaves the bare fallback with that wait alone to mount the layers.
export function onNewStyle(map, cb) {
  const doc = () => (map.style && map.style.stylesheet) || null
  const old = doc()
  const check = () => {
    if (!doc() || doc() === old) return
    map.off('styledata', check)
    cb()
  }
  map.on('styledata', check)
}

// A phone can take the WebGL context away, mostly in the background. MapLibre 5
// then drops the style, and until the context is back every read of a source or
// a layer throws, where it used to answer. So the map says what it says before
// its first style: no sources, no layers, not loaded. The callers know that
// state. The terrain goes too: it outlives its style, and a frame drawn before
// the next style is there fails on it. On the way back MapLibre puts its own
// style back from memory, but no custom layer.
export function onContextLoss(map, { lost, restored }) {
  const reads = { getSource: () => undefined, getLayer: () => undefined, isStyleLoaded: () => false }
  map.on('webglcontextlost', () => { Object.assign(map, reads); map.terrain = null; lost() })
  map.on('webglcontextrestored', () => {
    for (const name of Object.keys(reads)) delete map[name]
    restored()
  })
}
