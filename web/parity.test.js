// app/ and web/ carry duplicate copies of the locate maths (web/locate.js,
// app/src/geometry.js) and of names.js. #238 asked whether to extract them
// into one shared module; the answer (2026-08-15) is no — neither deploy path
// can ship a file outside its own directory, since the app image builds with
// `app/` as its Docker context and the website deploys as a flat file list.
// So the copies stay, and these assertions are what makes a silent drift
// impossible instead of merely unlikely. Since #538 the app copy is a strict
// subset: locate() itself and toLocatePoints live only on the map, where
// Locate stayed; the shared maths below is still pinned function-for-function.
//
// A parity suite is only worth what its fixtures reach. The first version of
// this file passed 9 of 10 deliberate one-constant drifts, because every
// tunable was masked: the outlier threshold was floor-dominated, the dedupe
// cell was only exercised by exactly-coincident points, and the id set had no
// value at either regex boundary. Every fixture below is chosen so that one
// constant is load-bearing — if you add a case, make it fail for a reason.
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import * as web from './locate.js'
import * as app from '../app/src/geometry.js'
import * as webNames from './names.js'
import * as appNames from '../app/src/names.js'
import * as webChangelog from './changelog.js'
import * as appChangelog from '../app/src/changelog.js'
import { FILTER_PACKET_TYPES as webTypes, packetTypeLabel as webPacketTypeLabel, SENDER_ID_CLASSES as webClasses, senderIdClass as webSenderIdClass } from './packettypes.js'
import { FILTER_PACKET_TYPES as appTypes, packetTypeLabel as appPacketTypeLabel, SENDER_ID_CLASSES as appClasses, senderIdClass as appSenderIdClass } from '../app/src/filters.js'
import { FILTER_GROUPS as appFilterGroups, APP_ONLY_GROUPS as appOnlyGroups, filterSheetMarkup as appFilterSheetMarkup, groupHeadings as appGroupHeadings } from '../app/src/filtersheet.js'
import * as webCallout from './calloutPosition.js'
import * as appCallout from '../app/src/calloutPosition.js'
import { initialSettingsTab as webInitialTab } from './settingssheet.js'
import { initialSettingsTab as appInitialTab } from '../app/src/settings.js'
import { setConfig } from '../app/src/config.js'
import { readFileSync } from 'node:fs'
// The changelog generator lives at the repo root, outside both surfaces, because
// it is the one thing that writes the two copies rather than being shipped by
// either (#509). Tests already reach across the boundary; deploys never do.
import { buildChangelog, readEntryFiles, isMain, isCurrent } from '../scripts/build-changelog.mjs'
import { fileURLToPath } from 'node:url'
import * as webLayer from './nodelayer.js'
import * as appLayer from '../app/src/nodelayer.js'
import * as attrRule from './attribution.js'
import * as webNotice from './nodeposnotice.js'
import * as appNotice from '../app/src/nodeposnotice.js'
import * as webTicker from './receptionticker.js'
import * as webLabels from './nodelabels.js'
import * as appLabels from '../app/src/nodelabels.js'
import * as webGlyphs from './nodeglyphs.js'
import * as appGlyphs from '../app/src/nodeglyphs.js'
import * as appTicker from '../app/src/receptionlog.js'
import * as webSky from './sky.js'
import * as appSky from '../app/src/sky.js'

// ~15 m and ~70 m north of the origin point: the first collapses under the
// 10 m default dedupe cell only if that default is still 10 m-ish, the second
// never does. Without a pair in this range, any cell size passes.
const M = 1 / 111320 // degrees latitude per metre
const POINTS = [
  { lat: 51.0000, lon: 4.0000, rssi: -52 },
  { lat: 51.0000 + 15 * M, lon: 4.0000, rssi: -55 }, // ~15 m: dedupe-cell sensitive
  { lat: 51.0000 + 70 * M, lon: 4.0000, rssi: -60 }, // ~70 m: never deduped
  { lat: 51.0004, lon: 4.0006, rssi: -58 },
  { lat: 51.0009, lon: 3.9994, rssi: -71 },
  { lat: 50.9993, lon: 4.0011, rssi: -84 },
  { lat: 51.0021, lon: 4.0025, rssi: -97 },
  { lat: 50.9975, lon: 3.9968, rssi: -113 },
  { lat: 51.0000, lon: 4.0000, rssi: -55 }, // exact duplicate of the first
]
// Straddles the 20 km outlier floor: one just inside, one just outside. With
// only a 70 km stray, any floor between 20 and 70 km passes unnoticed.
const NEAR_FLOOR = { lat: 51.0 + 19000 * M, lon: 4.0, rssi: -101 }
const PAST_FLOOR = { lat: 51.0 + 21000 * M, lon: 4.0, rssi: -101 }
const SPREAD = [...POINTS, NEAR_FLOOR, PAST_FLOOR]
// Even length, so median() takes its two-element branch.
const EVEN = SPREAD.slice(0, 10)
// Spread over tens of km, so the DEFAULT outlier threshold is factor-dominated
// rather than floor-dominated: the 60 km point is an outlier at factor 4 and an
// inlier at 12. Any tighter fixture leaves OUTLIER_FACTOR dead code.
const km = (n, rssi) => ({ lat: 51 + n * 1000 * M, lon: 4, rssi })
const WIDE = [km(0, -60), km(5, -70), km(10, -80), km(15, -90), km(20, -100), km(60, -101)]
// The mirror of WIDE, pinning the factor from BELOW: an even cluster out to
// 40 km with one stray at 60 km, which factor 4 keeps and factor 3 rejects.
// WIDE alone only catches a factor that grew.
const DOWN = [...[0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40].map((n) => km(n, -80)), km(60, -80)]

describe('locate — parity between the app and web copies', () => {
  // Asserted as a literal, not just set-equal: two copies that gain the same
  // untested function are "at parity" by construction, which is the false
  // confidence this whole file exists to avoid.
  it('exports exactly this set of names, all of it covered below', () => {
    const shared = ['dedupeSpatial', 'densityGrid', 'geometryStats', 'haversineM',
      'pathlossFit', 'rejectOutliers', 'rssiWeight', 'weightedCentroid']
    // web keeps the two composed entry points the app dropped in #538; the
    // maths under them stays shared and is what the rest of this file pins.
    expect(Object.keys(web).sort()).toEqual([...shared, 'locate', 'toLocatePoints'].sort())
    expect(Object.keys(app).sort()).toEqual(shared)
  })

  it('measures distance identically', () => {
    for (const p of SPREAD) {
      expect(web.haversineM(SPREAD[0], p)).toBeCloseTo(app.haversineM(SPREAD[0], p), 9)
    }
  })

  // The weighting is the capped-power model behind every estimate; a drift
  // here moves centroids without changing anything visible in the code.
  it('weights RSSI identically across the scale, including the cap', () => {
    for (let rssi = -130; rssi <= -20; rssi++) {
      expect(web.rssiWeight(rssi)).toBe(app.rssiWeight(rssi))
    }
    expect(web.rssiWeight(null)).toBe(app.rssiWeight(null))
    expect(web.rssiWeight(NaN)).toBe(app.rssiWeight(NaN))
    // 0 dBm is a real reading (19 of them in production) and the one value a
    // `!rssi` "simplification" of the null guard would silently zero out.
    expect(web.rssiWeight(0)).toBe(app.rssiWeight(0))
    expect(web.rssiWeight(0)).toBeGreaterThan(0)
  })

  it('computes the same weighted centroid', () => {
    expect(web.weightedCentroid(SPREAD)).toEqual(app.weightedCentroid(SPREAD))
    expect(web.weightedCentroid([])).toEqual(app.weightedCentroid([]))
  })

  it('dedupes identically, at the same default cell size', () => {
    expect(web.dedupeSpatial(POINTS)).toEqual(app.dedupeSpatial(POINTS)) // default cell
    expect(web.dedupeSpatial(POINTS, 10)).toEqual(app.dedupeSpatial(POINTS, 10))
    expect(web.dedupeSpatial(POINTS, 50)).toEqual(app.dedupeSpatial(POINTS, 50))
  })

  // Both tunables are pinned: an explicit tight threshold makes the factor
  // load-bearing (the default is floor-dominated for any realistic fixture),
  // and the two points straddling 20 km make the floor itself load-bearing.
  it('rejects outliers identically, at the same factor and floor', () => {
    expect(web.rejectOutliers(SPREAD, {})).toEqual(app.rejectOutliers(SPREAD, {}))
    expect(web.rejectOutliers(WIDE, {})).toEqual(app.rejectOutliers(WIDE, {})) // a grown factor keeps the 60 km stray
    expect(web.rejectOutliers(DOWN, {})).toEqual(app.rejectOutliers(DOWN, {})) // a shrunk factor rejects it
    // Each copy's DEFAULTS against the other's EXPLICIT values: this pins the
    // constants themselves, not merely that the two agree with each other.
    expect(web.rejectOutliers(DOWN, {})).toEqual(app.rejectOutliers(DOWN, { factor: 4, floorM: 20000 }))
    expect(app.rejectOutliers(DOWN, {})).toEqual(web.rejectOutliers(DOWN, { factor: 4, floorM: 20000 }))
    expect(web.dedupeSpatial(POINTS)).toEqual(app.dedupeSpatial(POINTS, 10))
    expect(web.rejectOutliers(SPREAD, { factor: 2, floorM: 100 })).toEqual(app.rejectOutliers(SPREAD, { factor: 2, floorM: 100 }))
    expect(web.rejectOutliers(EVEN, {})).toEqual(app.rejectOutliers(EVEN, {})) // even-length median branch
  })

  it('produces the same density grid and geometry stats, empty input included', () => {
    expect(web.densityGrid(SPREAD, {})).toEqual(app.densityGrid(SPREAD, {}))
    expect(web.densityGrid([], {})).toEqual(app.densityGrid([], {}))
    expect(web.densityGrid([SPREAD[0]], {})).toEqual(app.densityGrid([SPREAD[0]], {})) // single-point bounds fallback
    const c = app.weightedCentroid(SPREAD)
    expect(web.geometryStats(SPREAD, c)).toEqual(app.geometryStats(SPREAD, c))
    expect(web.geometryStats([], null)).toEqual(app.geometryStats([], null))
  })

  it('fits the same transmitter position from the same field', () => {
    // The estimator both copies now lead with (#454). A drift in the exponent
    // or in the search would move the answer by hundreds of metres on one
    // surface and not the other, which is the kind of divergence that only
    // shows up in the field.
    const w = web.pathlossFit(WIDE)
    const a = app.pathlossFit(WIDE)
    expect(w).toEqual(a)
    expect(w).not.toBeNull()
    expect(web.pathlossFit(POINTS.slice(0, 2))).toEqual(app.pathlossFit(POINTS.slice(0, 2)))
    expect(web.pathlossFit(POINTS.slice(0, 2))).toBeNull()
  })
})

// nodelabels.js is a verbatim copy on both sides (#539): the app's node
// layer has the same screen-space overlap problem the map solved in #425.
describe('nodelabels — parity between the app and web copies', () => {
  it('exports exactly the same names', () => {
    expect(Object.keys(appLabels).sort()).toEqual(Object.keys(webLabels).sort())
  })
  it('keeps and drops the same labels for the same screen items', () => {
    // Two overlapping at the same y, one clear below, one empty name: the
    // greedy walk must agree on every branch (kept, dropped, skipped).
    const items = [
      { id: 'a', x: 100, y: 200, label: 'NL-DR-GTN-OBS01' },
      { id: 'b', x: 140, y: 205, label: 'ON8AR' },
      { id: 'c', x: 100, y: 260, label: 'nl-dr-gtn-rp02' },
      { id: 'd', x: 300, y: 200, label: '' },
    ]
    expect(appLabels.unclutteredLabels(items)).toEqual(webLabels.unclutteredLabels(items))
    expect(appLabels.unclutteredLabels(items)).toEqual(['a', 'c'])
    expect(appLabels.labelBox(items[0])).toEqual(webLabels.labelBox(items[0]))
  })
  it('agrees on the fallback metrics', () => {
    expect(appLabels.LABEL_CHAR_PX).toBe(webLabels.LABEL_CHAR_PX)
    expect(appLabels.LABEL_HEIGHT_PX).toBe(webLabels.LABEL_HEIGHT_PX)
    expect(appLabels.LABEL_OFFSET_PX).toBe(webLabels.LABEL_OFFSET_PX)
  })
})

// nodeglyphs.js is a verbatim copy on both sides (#632): the node layer's ▲
// and ● are the same GL features on both maps.
describe('nodeglyphs — parity between the app and web copies', () => {
  it('is the same file, byte for byte', () => {
    expect(readFileSync(new URL('./nodeglyphs.js', import.meta.url), 'utf8'))
      .toBe(readFileSync(new URL('../app/src/nodeglyphs.js', import.meta.url), 'utf8'))
  })
  it('builds the same features and layers', () => {
    const adv = { key: 'AB', lon: 5.8, lat: 51.8, label: 'X', color: '#fff', selected: true }
    expect(appGlyphs.advertFeature(adv)).toEqual(webGlyphs.advertFeature(adv))
    const theme = { bg: '#0b0e14', surface: '#121721' }
    expect(appGlyphs.nodeGlyphLayers(theme)).toEqual(webGlyphs.nodeGlyphLayers(theme))
  })
})

// names.js is deliberately NOT identical: the app queries its configured
// resolvers directly, the website proxies through /api/resolve. Only the
// matching and caching core is shared, and only that is pinned here — the
// resolution strategy is allowed to differ, which is exactly why the shared
// half needs the guard.
describe('names — parity of the shared matching core', () => {
  // Values AT both regex boundaries. Without 3/63/65-hex ids, {4,64} -> {3,64}
  // and {64} -> {63,64} both pass, which is the drift most likely to happen.
  const IDS = [
    'a1', 'aaa', 'aa11', 'aa11bb22', 'aa11bb22cc33dd44',
    'f'.repeat(63), 'f'.repeat(64), 'f'.repeat(65),
    'A1B2C3D4', 'not-hex', '', 'zz11', null, undefined, 42,
  ]

  it('agrees on what is a full pubkey, at the length boundary', () => {
    for (const id of IDS) expect(webNames.isFullPubkey(id)).toBe(appNames.isFullPubkey(id))
    expect(webNames.isFullPubkey('f'.repeat(64))).toBe(true)
    expect(webNames.isFullPubkey('f'.repeat(63))).toBe(false)
  })

  it('agrees on what is resolvable at all, at both length boundaries', () => {
    for (const id of IDS) expect(webNames.isResolvableId(id)).toBe(appNames.isResolvableId(id))
    expect(webNames.isResolvableId('aa11')).toBe(true)
    expect(webNames.isResolvableId('aaa')).toBe(false)
    expect(webNames.isResolvableId('f'.repeat(65))).toBe(false)
  })

  it('keeps the shared core present on both sides', () => {
    for (const name of ['isFullPubkey', 'isResolvableId', 'cachedName', 'cachedPosition', 'resolveName',
                        'resolvableKey', 'isHashIdKind']) {
      expect(webNames).toHaveProperty(name)
      expect(appNames).toHaveProperty(name)
    }
  })

  // Which kinds carry a 1-byte id as their own label. Drift here is silent and
  // ugly: one side marks "77" as an id, the other prints it as a name. The
  // false cases are what stop a `=> true` from passing.
  it('agrees on which sender kinds carry a hash as their label', () => {
    for (const k of ['direct_hash', 'path_hash', 'relay', 'advert_pubkey', 'discover_pubkey',
                     'channel_name', null, undefined, '']) {
      expect(webNames.isHashIdKind(k)).toBe(appNames.isHashIdKind(k))
    }
    expect(webNames.isHashIdKind('path_hash')).toBe(true)
    expect(webNames.isHashIdKind('direct_hash')).toBe(true)
    expect(webNames.isHashIdKind('relay')).toBe(false)
  })

  // resolvableKey is fill-only on both sides: a row that already has a name is
  // never looked up again, and a 1-byte id never at all.
  it('agrees on which receptions are worth resolving', () => {
    const recs = [
      { sender_id: 'aa11bb22cc33', sender_label: '' },
      { sender_id: 'aa11bb22cc33', sender_label: 'NEO7HI' },
      { sender_id: 'AA11', sender_label: null },
      { sender_id: '77', sender_label: '77' },
      { sender_id: null, sender_label: null },
      null,
    ]
    for (const r of recs) expect(webNames.resolvableKey(r)).toBe(appNames.resolvableKey(r))
    expect(webNames.resolvableKey(recs[0])).toBe('aa11bb22cc33')
    expect(webNames.resolvableKey(recs[1])).toBeNull()
    expect(webNames.resolvableKey(recs[2])).toBe('aa11')
    expect(webNames.resolvableKey(recs[3])).toBeNull()
  })

  describe('the cache contract, exercised rather than assumed', () => {
    beforeEach(() => {
      webNames._resetNameCache()
      setConfig({ resolvers: [{ url: 'https://resolver.test/resolve' }] })
      // A definitive miss: the resolver answered, and it has no unique name.
      vi.stubGlobal('fetch', async () => ({ ok: true, json: async () => ({ name: '', ambiguous: false }) }))
    })
    afterEach(() => { vi.unstubAllGlobals(); setConfig(null) })

    it('reports an unseen key as undefined on both sides', () => {
      expect(webNames.cachedName('deadbeef')).toBeUndefined()
      expect(appNames.cachedName('deadbeef')).toBeUndefined()
      expect(webNames.cachedPosition('deadbeef')).toBeUndefined()
      expect(appNames.cachedPosition('deadbeef')).toBeUndefined()
    })

    // The distinction that matters to callers: `cachedName(id) === undefined`
    // is what map.js and app.js use to decide whether to fire a lookup, so a
    // key that resolved to nothing must NOT read as unseen — otherwise every
    // unknown id is refetched on every draw pass. The two copies store
    // different falsy sentinels ('' in the app, null in web); that difference
    // is invisible to every consumer, and pinned here as allowed.
    it('reports a resolved-but-unknown key as resolved, not unseen', async () => {
      const key = 'aa11bb22'
      await webNames.resolveName(key)
      await appNames.resolveName(key)
      expect(webNames.cachedName(key)).not.toBeUndefined()
      expect(appNames.cachedName(key)).not.toBeUndefined()
      expect(webNames.cachedName(key)).toBeFalsy()
      expect(appNames.cachedName(key)).toBeFalsy()
      expect(webNames.cachedPosition(key)).toBeNull()
      expect(appNames.cachedPosition(key)).toBeNull()
      // Case-folded on both sides: ids reach the cache from the API, the URL
      // and the packet decoder, which do not agree on case.
      expect(webNames.cachedName(key.toUpperCase())).toBe(webNames.cachedName(key))
      expect(appNames.cachedName(key.toUpperCase())).toBe(appNames.cachedName(key))
    })
  })
})

// changelog.js (#284, rewritten for #422) is the third duplicated module. It
// stopped being a markdown parser and became the seen-state logic over a
// hand-written changelog.json, so parity is checked on the four decisions that
// have to agree — and the shipped data files are compared to each other too,
// since "one shared changelog" is physically two copies.

// web/packettypes.js and app/src/filters.js carry the same chip list on purpose
// (#142): filters.js has top-level DOM side effects, so web cannot import it.
// The list is what both surfaces filter by, and the server takes the values
// verbatim as ?types= — so a chip only one side knows is a filter that works
// on one map and silently returns nothing on the other. Nothing pinned this
// until #454 added a type to both copies.
describe('packet-type chips — parity between the app and web copies', () => {
  it('ships the same values in the same order', () => {
    expect(webTypes.map((t) => t.value)).toEqual(appTypes.map((t) => t.value))
  })

  it('labels each value identically, so one chip does not read as two things', () => {
    for (const { value } of appTypes) {
      expect(webPacketTypeLabel(value)).toBe(appPacketTypeLabel(value))
    }
  })

  it('falls back to the raw type identically for a value neither list knows', () => {
    expect(webPacketTypeLabel('NotAType')).toBe(appPacketTypeLabel('NotAType'))
  })

  // Sender-id classes (#475) travel the same way: the app buckets its own
  // records, the map sends the values verbatim as ?idclass= and the server
  // buckets in SQL. Three implementations of one rule, so a reception that
  // lands in different chips on two surfaces is the failure to guard against.
  it('ships the same sender-id classes, values and labels', () => {
    expect(webClasses.map((c) => c.value)).toEqual(appClasses.map((c) => c.value))
    expect(webClasses.map((c) => c.label)).toEqual(appClasses.map((c) => c.label))
  })

  it('buckets the same reception the same way, at every boundary', () => {
    const RECS = [
      { sender_id: '77', sender_kind: 'path_hash' },
      { sender_id: '4a', sender_kind: 'direct_hash' },
      { sender_id: 'a2a2', sender_kind: 'relay' },
      { sender_id: 'efef79', sender_kind: 'relay' },
      { sender_id: '7b0e24700e0c0d3e', sender_kind: 'discover_pubkey' },
      { sender_id: 'ab'.repeat(32), sender_kind: 'advert_pubkey' },
      // A channel whose id is 2 hex: the case that separates "kind first" from
      // "length first". Without it either order passes.
      { sender_id: 'ab', sender_kind: 'channel_name' },
      { sender_id: '', sender_kind: '' },
      { sender_id: null },
      {},
      null,
    ]
    for (const r of RECS) expect(webSenderIdClass(r)).toBe(appSenderIdClass(r))
    // Pinned absolutely too, so a matching drift on both sides still fails.
    expect(webSenderIdClass(RECS[0])).toBe('1b')
    expect(webSenderIdClass(RECS[2])).toBe('2b')
    expect(webSenderIdClass(RECS[3])).toBe('3b')
    expect(webSenderIdClass(RECS[4])).toBe('pubkey')
    expect(webSenderIdClass(RECS[6])).toBe('channel')
    expect(webSenderIdClass(RECS[7])).toBe('unnamed')
  })

  // Every value the chips can produce must be one the server accepts, or the
  // chip filters on one surface and returns nothing on the other.
  it('uses only values the server ?idclass= whitelist knows', () => {
    const SERVER_ACCEPTS = ['unnamed', '1b', '2b', '3b', 'pubkey', 'channel']
    expect(appClasses.map((c) => c.value).sort()).toEqual([...SERVER_ACCEPTS].sort())
  })
})

describe('changelog — parity between the app and web copies', () => {
  const ENTRIES = [
    { id: '2026-08-21-c', date: '2026-08-21', where: 'map', title: 'C', body: 'c' },
    { id: '2026-08-20-b', date: '2026-08-20', where: 'both', title: 'B', body: 'b' },
    { id: '2026-08-19-a', date: '2026-08-19', where: 'app', title: 'A', body: 'a' },
  ]

  it('exports exactly this set of names, all of it covered below', () => {
    const expected = ['hasUnseenEntries', 'migratedSeenId', 'unseenEntryCount', 'whereLabel']
    expect(Object.keys(webChangelog).sort()).toEqual(expected)
    expect(Object.keys(appChangelog).sort()).toEqual(expected)
  })

  it('agrees on the badge and the new-entry count', () => {
    // 'gone' is the case where the two answers deliberately differ, so a copy
    // that defined one in terms of the other would be caught here too.
    for (const seen of [null, '', '2026-08-19-a', '2026-08-21-c', 'gone']) {
      expect(webChangelog.hasUnseenEntries(ENTRIES, seen), String(seen))
        .toBe(appChangelog.hasUnseenEntries(ENTRIES, seen))
      expect(webChangelog.unseenEntryCount(ENTRIES, seen), String(seen))
        .toBe(appChangelog.unseenEntryCount(ENTRIES, seen))
    }
    // The values themselves, not just their agreement — two copies that both
    // returned 0 and false would "agree" perfectly.
    expect(webChangelog.unseenEntryCount(ENTRIES, '2026-08-19-a')).toBe(2)
    expect(webChangelog.hasUnseenEntries(ENTRIES, '2026-08-19-a')).toBe(true)
    expect(webChangelog.hasUnseenEntries(ENTRIES, null)).toBe(false)
  })

  it('agrees on the surface label, including a value neither knows', () => {
    for (const where of ['app', 'map', 'both', 'nonsense', undefined]) {
      expect(webChangelog.whereLabel(where), String(where)).toBe(appChangelog.whereLabel(where))
    }
    expect(webChangelog.whereLabel('both')).toBe('App and map')
    expect(webChangelog.whereLabel('nonsense')).toBe('')
  })

  it('agrees on the migration, which is the one that can only run once', () => {
    const newest = '2026-08-21-c'
    const CASES = [['2026-08-19-a', '1.9.0'], [null, '1.9.0'], [null, null], [null, '']]
    for (const [stored, legacy] of CASES) {
      expect(webChangelog.migratedSeenId(stored, legacy, newest), `${stored}/${legacy}`)
        .toBe(appChangelog.migratedSeenId(stored, legacy, newest))
    }
    // A reader from the old scheme must get the dot; a brand-new one must not.
    // Asserted through the composition, because that is where the two copies
    // could agree on a value that produces the wrong badge.
    const migrated = webChangelog.migratedSeenId(null, '1.9.0', newest)
    expect(webChangelog.hasUnseenEntries(ENTRIES, migrated)).toBe(true)
    expect(webChangelog.unseenEntryCount(ENTRIES, migrated)).toBe(0)
    expect(webChangelog.hasUnseenEntries(ENTRIES, webChangelog.migratedSeenId(null, null, newest))).toBe(false)
  })

  // The two changelog.json copies ship the same entries, for the same reason
  // the modules do: neither deploy path can read a file outside its own
  // directory, so "one shared changelog" is physically two files.
  it('ships the same entries on both surfaces', () => {
    const app = JSON.parse(readFileSync(new URL('../app/changelog.json', import.meta.url), 'utf8'))
    const web = JSON.parse(readFileSync(new URL('./changelog.json', import.meta.url), 'utf8'))
    expect(web).toEqual(app)
    // Newest first, and every entry carries what the panel renders. An entry
    // without an id is the case unseenEntryCount has to guard against, so it
    // must not reach a shipped file.
    expect(app.length).toBeGreaterThan(0)
    for (const e of app) {
      expect(e.id, JSON.stringify(e)).toMatch(/^\d{4}-\d{2}-\d{2}-/)
      expect(e.date).toMatch(/^\d{4}-\d{2}-\d{2}$/)
      expect(['app', 'map', 'both']).toContain(e.where)
      expect(typeof e.title).toBe('string')
      expect(e.title.length).toBeGreaterThan(0)
      expect(typeof e.body).toBe('string')
      expect(e.body.length).toBeGreaterThan(0)
    }
    const ids = app.map((e) => e.id)
    expect(new Set(ids).size, 'ids must be unique').toBe(ids.length)
    // "Newest first" is a claim about dates, not about slugs. A release lands
    // several notes on one day and the order inside that day is the author's —
    // the one a reader most needs goes on top. Sorting the ids would hand that
    // choice to the alphabet instead. So: each id's prefix must be its own
    // date (which is what makes the next check mean anything), and the dates
    // must not increase down the file.
    for (const e of app) expect(e.id.slice(0, 10), JSON.stringify(e)).toBe(e.date)
    const dates = app.map((e) => e.date)
    expect([...dates].sort().reverse()).toEqual(dates)
  })

  // Both shipped files are generated from `changelog.d/` (#509). A PR adds one
  // file there and touches neither copy, which is what stops two release notes
  // from conflicting: they never write the same line. The generator is then the
  // only thing allowed to produce these two, so what is committed has to be
  // exactly what it builds — a hand-edit of either copy, an entry file that
  // never reached them, or a stale copy after a merge fails here instead of
  // shipping a set the other surface does not have.
  it('ships exactly what the generator builds from changelog.d', () => {
    const built = buildChangelog(readEntryFiles(new URL('../changelog.d/', import.meta.url)))
    const appRaw = readFileSync(new URL('../app/changelog.json', import.meta.url), 'utf8')
    const webRaw = readFileSync(new URL('./changelog.json', import.meta.url), 'utf8')
    expect(JSON.parse(appRaw)).toEqual(built)
    expect(JSON.parse(webRaw)).toEqual(built)
    // Byte-identical, not merely equal: AGENTS.md §6 says the two copies are
    // the same file twice, and one generator writing both is what makes that
    // true rather than hoped for.
    expect(webRaw).toBe(appRaw)
  })
})

// `node scripts/build-changelog.mjs` has to know it was run, not imported. The
// check compares URLs, so it holds for a Windows path as well as a POSIX one:
// a `file://${path}` string match never fired on Windows, where the CLI and
// `--check` then did nothing and exited 0.
describe('changelog generator: run as a script', () => {
  const script = new URL('../scripts/build-changelog.mjs', import.meta.url)
  it('recognises its own path on this platform', () => {
    expect(isMain(script.href, fileURLToPath(script))).toBe(true)
  })
  it('is not main when another file was run, or none', () => {
    expect(isMain(script.href, fileURLToPath(import.meta.url))).toBe(false)
    expect(isMain(script.href, undefined)).toBe(false)
  })
  it('reads a CRLF checkout of a current copy as current', () => {
    expect(isCurrent('[\r\n  1\r\n]\r\n', '[\n  1\n]\n')).toBe(true)
    expect(isCurrent('[\n  2\n]\n', '[\n  1\n]\n')).toBe(false)
    expect(isCurrent(null, '[]\n')).toBe(false)
  })
})

// ---------------------------------------------------------------------------
// Receptions ticker CSS (#322)
// ---------------------------------------------------------------------------
// The ticker is two hand-kept copies (app/src/styles/app.css and web/style.css)
// of the same block, and nothing caught drift between them: the assertions
// above only reach .js modules. The row height now lives in one variable per
// stylesheet with the rest of the geometry derived from it, so these tests pin
// two different things:
//
//   1. the two stylesheets agree — the drift guard #238 left unbuilt for CSS
//   2. the geometry is *derived*, not restated — a literal `height: 260px`
//      would satisfy (1) and still rot the moment the row height changes
//
// and the last one closes the loop the variable exists for: the JS copies read
// the same number the CSS ships.
const APP_CSS = readFileSync(new URL('../app/src/styles/app.css', import.meta.url), 'utf8')
const WEB_CSS = readFileSync(new URL('./style.css', import.meta.url), 'utf8')
const APP_TOKENS = readFileSync(new URL('../app/src/styles/tokens.css', import.meta.url), 'utf8')

// Comments are stripped before any of this parses: these blocks are heavily
// commented, and a comment that names a selector or a property (this file's own
// ".rx-tm is 4ch, not 3" note did exactly that) otherwise satisfies a match and
// returns the neighbouring rule's value.
const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')

// The ticker block only — matching over the whole file would let a value from
// an unrelated rule satisfy an assertion.
function tickerBlock(rawCss) {
  const css = stripComments(rawCss)
  const start = css.indexOf('#rx-log')
  expect(start).toBeGreaterThan(-1)
  const end = css.indexOf('.rx-ln.act .rx-tm', start)
  expect(end).toBeGreaterThan(start)
  return css.slice(start, end)
}

// Every declaration of the rule whose selector is exactly `selector`, as a map,
// so two surfaces can be compared whole rather than property by property. Exact
// match on purpose: `.rx-hd` must not be answered by `#rx-log.rx-empty .rx-hd`.
const declBlock = (block, selector) => {
  for (const chunk of block.split('}')) {
    const i = chunk.indexOf('{')
    if (i < 0) continue
    const sel = chunk.slice(0, i).replace(/\/\*[\s\S]*?\*\//g, '').trim().split('\n').pop().trim()
    if (sel !== selector) continue
    const out = {}
    for (const d of chunk.slice(i + 1).split(';')) {
      const c = d.indexOf(':')
      if (c < 0) continue
      const k = d.slice(0, c).replace(/\/\*[\s\S]*?\*\//g, '').trim()
      if (!k || k.startsWith('/*')) continue
      out[k] = d.slice(c + 1).replace(/\/\*[\s\S]*?\*\//g, '').trim()
    }
    return out
  }
  return null
}

const decl = (block, selector, prop) => {
  const rule = new RegExp('(^|\\})[^{}]*\\' + selector + '\\b[^{}]*\\{([^}]*)\\}', 'm').exec(block)
  if (!rule) return null
  const m = new RegExp('(?:^|;)\\s*' + prop + '\\s*:\\s*([^;]+)', 'm').exec(rule[2])
  return m ? m[1].trim() : null
}

describe('receptions ticker CSS parity (#322)', () => {
  const app = tickerBlock(APP_CSS)
  const web = tickerBlock(WEB_CSS)

  // Both modules read the variable with
  // getComputedStyle(document.documentElement).getPropertyValue(), so a
  // declaration scoped to #rx-log resolves to '' at runtime and the module
  // silently takes its fallback — the layout still looks right, which is what
  // makes it worth a test. The first shipped version of this block had exactly
  // that bug: declared on #rx-log, read from :root, never once succeeding.
  // Split on the closing brace rather than matching rules with a global regex:
  // a pattern anchored on the *previous* rule's '}' consumes that brace, so two
  // adjacent :root rules (which is exactly how style.css declares --ch-bar-h and
  // this one) only ever yield the first.
  const rootDecl = (rawCss, name = '--ch-rx-line-h') => {
    for (const chunk of stripComments(rawCss).split('}')) {
      const i = chunk.indexOf('{')
      if (i < 0) continue
      const head = chunk.slice(0, i)
      const m = new RegExp(`${name}:\\s*([^;]+);`).exec(chunk.slice(i + 1))
      if (m && /(^|,)\s*(:root|html)\b/.test(head)) return m[1].trim()
    }
    return null
  }

  // The plate the ticker floats on (#424). It was declared in the app's tokens
  // by #539 and nowhere on the map, so the map's card resolved to
  // rgba(0,0,0,0): a border and a blur with nothing behind them. Measured in
  // the browser, not spotted by reading.
  // The two tickers are meant to be one design (#424), and up to now only the
  // behaviour was guarded: the map kept a header with no height and no rule
  // under it, rows flush to the plate's edge, and a text glyph where the app
  // has a drawn button. None of that is visible to a test that only checks
  // lane counts, so it drifted until someone looked at the two side by side.
  // This pins the chrome itself. What is deliberately per-surface is #rx-log's
  // own box, which is placed and draggable on a wide map and centred in the app
  // (and on a map below 768px, #643).
  it('draws the same card on both surfaces', () => {
    const decls = (block, selector) => {
      const found = declBlock(block, selector)
      expect(found, `${selector} exists`).toBeTruthy()
      return found
    }
    for (const selector of ['.rx-hd', '.rx-list', '.rx-ln', '.rx-tm', '.rx-rs', '.rx-gt', '.rx-id']) {
      expect(decls(web, selector), selector).toEqual(decls(app, selector))
    }
    // The fold button's box, which the app declares alongside its close button.
    for (const prop of ['width', 'height', 'display', 'align-items', 'justify-content']) {
      expect(decl(web, '.rx-fold', prop), `.rx-fold ${prop}`).toBe(decl(app, '.rx-close, .rx-fold', prop))
    }
    // And it is a drawn chevron on both, not a glyph on one of them.
    expect(WEB_CSS).not.toMatch(/\.rx-fold(\[[^\]]*\])?::before\s*\{\s*content/)
    expect(declBlock(WEB_CSS, '.rx-fold[data-dir="up"] svg'), 'the map rotates the drawn chevron')
      .toEqual(declBlock(APP_CSS, '.rx-fold[data-dir="up"] svg'))
  })

  it('declares the ticker plate on both surfaces, with the same values', () => {
    const thin = (css) => [...css.matchAll(/--ch-surface-thin\s*:\s*([^;]+);/g)].map((m) => m[1].replace(/\s+/g, ''))
    const appThin = thin(APP_TOKENS)
    const webThin = thin(WEB_CSS)
    expect(appThin.length, 'app declares it for both themes').toBe(2)
    expect(webThin, 'map matches the app, dark and light').toEqual(appThin)
  })

  it('declares the row height where the modules actually read it', () => {
    const appVar = rootDecl(APP_TOKENS)
    const webVar = rootDecl(WEB_CSS)
    expect(appVar, 'tokens.css must declare --ch-rx-line-h on :root').not.toBeNull()
    expect(webVar, 'style.css must declare --ch-rx-line-h on :root').not.toBeNull()
    expect(appVar).toBe(webVar)
    // and it must not also be shadowed by a scoped copy in the ticker block,
    // which is where it started and where the read cannot see it. Matches a
    // declaration only — var(--ch-rx-line-h) references are the point of it.
    const redeclares = (block) => /(^|[;{\s])--ch-rx-line-h\s*:/.test(block)
    expect(redeclares(app), 'app ticker block must not re-declare it').toBe(false)
    expect(redeclares(web), 'web ticker block must not re-declare it').toBe(false)
    // The fallback baked into both modules must be the value the CSS ships,
    // so a stylesheet that fails to load still lays out at the right pitch.
    expect(appTicker.rxLineHeight('')).toBe(appTicker.rxLineHeight(appVar))
    expect(webTicker.rxLineHeight('')).toBe(webTicker.rxLineHeight(webVar))
    expect(appTicker.rxLineHeight(appVar)).toBe(webTicker.rxLineHeight(webVar))
  })

  // The other half of the card's geometry. map.js adds the two to work out
  // whether there is room for a full card, at a moment when the card does not
  // exist yet, so a surface that fails to declare this does not lay out wrong:
  // it computes NaN and decides nothing. --ch-surface-thin was the same shape
  // of miss and took a browser to find.
  it('declares the header height on both surfaces, with the same value', () => {
    const appVar = rootDecl(APP_TOKENS, '--ch-rx-head-h')
    const webVar = rootDecl(WEB_CSS, '--ch-rx-head-h')
    expect(appVar, 'tokens.css must declare --ch-rx-head-h on :root').not.toBeNull()
    expect(webVar, 'style.css must declare --ch-rx-head-h on :root').not.toBeNull()
    expect(appVar).toBe(webVar)
    // And the header must take its height from it rather than restating 36px,
    // or the token is decorative and the computed card is wrong.
    // declBlock, not decl: `#rx-log.rx-empty .rx-hd` comes first in the map's
    // block and has no height, and decl() answers with the first rule that
    // mentions the class.
    for (const [css, name] of [[web, 'map'], [app, 'app']]) {
      expect(declBlock(css, '.rx-hd').height, `${name} .rx-hd height`).toBe('var(--ch-rx-head-h)')
    }
  })

  it('derives the list geometry from the variable rather than restating it', () => {
    // The invariant is the pitch: both surfaces multiply the row-height
    // variable instead of baking a pixel number, so changing the row height
    // moves the whole card. What differs since #560 is where the multiplier
    // comes from. The map still writes the full-card literals; the app
    // publishes a lane count per render, because its card is one lane, three
    // or full. #424 brings the map onto the same model, and the assertions
    // below keep the two agreeing on the full card in the meantime.
    const fromLinePitch = (v) => /var\(--ch-rx-line-h\)/.test(v) && !/\d+px/.test(v)
    for (const [name, block] of [['app', app], ['web', web]]) {
      const height = decl(block, '.rx-list', 'height')
      const padTop = decl(block, '.rx-list', 'scroll-padding-top')
      expect(fromLinePitch(height), name + ': .rx-list height is a multiple of the row pitch').toBe(true)
      expect(fromLinePitch(padTop), name + ': .rx-list scroll-padding-top is a multiple of the row pitch').toBe(true)
      // 6 lanes above the playhead and 3 below is what rxFade's divisors
      // encode; the padding is the same geometry expressed in CSS.
      expect(decl(block, '.rx-ln', 'height')).toBe('var(--ch-rx-line-h)')
    }
    // Both surfaces publish the same lane counts from their own module now
    // (#560, #424), with the same fallbacks in the CSS for the render before
    // the first rebuild.
    for (const [name, block] of [['app', app], ['web', web]]) {
      expect(decl(block, '.rx-list', 'height'), name).toMatch(/var\(--rx-lanes,\s*10\)/)
      expect(decl(block, '.rx-list', 'scroll-padding-top'), name).toMatch(/var\(--rx-playhead,\s*6\)/)
      expect(decl(block, '.rx-list', 'padding'), name + ': nothing under the last row')
        .toMatch(/var\(--rx-pad-bottom,\s*0\)/)
    }
  })

  // #424 brought the map onto #560's model, so the geometry is no longer a
  // difference to pin but an agreement to hold. Compared by running both
  // copies rather than by reading their constants: two modules that happen to
  // declare the same numbers can still disagree on what they do with them.
  it('sizes the card identically on both surfaces', () => {
    for (let count = 0; count <= 60; count++) {
      expect(webTicker.rxLanes(count, 0), `${count} receptions`).toBe(appTicker.rxLanes(count, 0))
    }
    for (const lanes of [0, 1, 3, 5, 10]) {
      expect(webTicker.rxPlayhead(lanes), `${lanes} lanes`).toBe(appTicker.rxPlayhead(lanes))
      expect(webTicker.rxBelow(lanes), `${lanes} lanes`).toBe(appTicker.rxBelow(lanes))
      expect(webTicker.rxPadBottom(lanes), `${lanes} lanes`).toBe(appTicker.rxPadBottom(lanes))
    }
    expect(webTicker.RX_FULL_LANES).toBe(appTicker.RX_FULL_LANES)
    expect(webTicker.RX_FADE_FLOOR).toBe(appTicker.RX_FADE_FLOOR)
    for (const [above, below] of [[6, 3], [3, 1], [1, 1]]) {
      for (let d = -above; d <= below; d++) {
        expect(webTicker.rxFade(d, above, below), `d=${d}`).toBeCloseTo(appTicker.rxFade(d, above, below), 10)
      }
    }
  })

  // #619: which row the marker can be put on is the same question on both
  // surfaces, because both clamp their scroll the same way. Run rather than
  // read, for the reason above: the lane the marker lands on is what a reader
  // sees, and two copies can agree on the constants and still disagree here.
  it('puts the marker on the same lane on both surfaces, including past the clamp', () => {
    for (const count of [1, 2, 3, 5, 9, 10, 60, 200]) {
      const lanes = appTicker.rxLanes(count, 0)
      expect(webTicker.rxMaxScroll(count, lanes), `${count} receptions`).toBe(appTicker.rxMaxScroll(count, lanes))
      for (let i = 0; i < count; i++) {
        expect(webTicker.rxScrollLane(i, count, lanes), `row ${i} of ${count}`).toBe(appTicker.rxScrollLane(i, count, lanes))
        expect(webTicker.rxMarkerLane(i, count, lanes), `row ${i} of ${count}`).toBe(appTicker.rxMarkerLane(i, count, lanes))
      }
    }
    for (const lanes of [1, 3, 5, 10]) {
      for (let lane = 0; lane < lanes; lane++) {
        expect(webTicker.rxBelow(lanes, lane), `lane ${lane} of ${lanes}`).toBe(appTicker.rxBelow(lanes, lane))
      }
    }
  })

  // #638: the header's count reads the same on both surfaces, including the
  // mark for a total that is only a lower bound. What each surface can count
  // differs — the app has its own store, the map has the page the server sent
  // — but how the number is written must not.
  it('writes the header count identically on both surfaces', () => {
    for (const total of [0, 7, 200, 1483, 20000]) {
      for (const truncated of [false, true]) {
        expect(webTicker.rxCountLabel(total, truncated), `${total}/${truncated}`)
          .toBe(appTicker.rxCountLabel(total, truncated))
      }
    }
  })

  // The stops are the same set on both surfaces, and putting the ticker away is
  // the cross on both. The map used to fold to its header instead, because it
  // had no button in the bar to come back from; it has one now (#424).
  it('offers the same collapse stops on both surfaces', () => {
    expect(webTicker.RX_COLLAPSE_STOPS).toEqual(appTicker.RX_COLLAPSE_STOPS)
    for (let count = 0; count <= 60; count++) {
      expect(webTicker.collapseLevels(count), `${count} receptions`).toEqual(appTicker.collapseLevels(count))
    }
  })

  // #451: each module carries its own rule for what fills the id column, and
  // the .rx-id declarations above say nothing about it. The two disagreed on a
  // channel_name sender, whose id and label are one decrypted string: the app
  // printed "Spamme" beside "Spammer", the map did not. Run both copies over a
  // sender for every branch of the rule. No label here comes from the map's
  // name cache, which the app does not read.
  it('fills the id column by the same rule on both surfaces', () => {
    webNames._resetNameCache()
    const senders = [
      { sender_kind: 'relay', sender_id: 'a1b2f3c4d5e6', sender_label: 'repeater-3' },
      { sender_kind: 'relay', sender_id: 'a1b2f3c4d5e6', sender_label: '' },
      { sender_kind: 'relay', sender_id: null, sender_label: null },
      { sender_kind: 'channel_name', sender_id: 'Spammer', sender_label: 'Spammer' },
      { sender_kind: 'path_hash', sender_id: '77', sender_label: '77' },
      { sender_kind: 'direct_hash', sender_id: '4a', sender_label: 'Repeater-Zuid' },
      // #663: a name on a short prefix wears the guess mark, and the
      // attribution by reach decides a relay's name first, on both surfaces.
      { sender_kind: 'relay', sender_id: 'a1b2', sender_label: 'repeater-3' },
      { sender_kind: 'relay', sender_id: 'a1b2', sender_label: 'repeater-3', _attr: { rule: 'node', node: { pubkey: 'a1b2' + '0'.repeat(60), name: 'Mast Noord' } } },
      { sender_kind: 'relay', sender_id: 'a1b2', sender_label: 'repeater-3', _attr: { rule: 'collision', count: 2 } },
      { sender_kind: 'relay', sender_id: 'a1b2', sender_label: 'repeater-3', _attr: { rule: 'estimate', prefixKnown: true } },
      { sender_kind: 'relay', sender_id: 'a1b2', sender_label: 'repeater-3', _attr: { rule: 'estimate', prefixKnown: false } },
      { sender_kind: 'path_hash', sender_id: '77', sender_label: '77', _attr: { rule: 'node', node: { pubkey: '77' + '0'.repeat(62), name: 'Mast Noord' } } },
      { sender_kind: 'path_hash', sender_id: '77', sender_label: '77', _attr: { rule: 'node', node: { pubkey: '77' + '0'.repeat(62), name: '' } } },
    ]
    for (const s of senders) {
      expect(webTicker.senderCell(s), JSON.stringify(s)).toEqual(appTicker.senderCell(s))
    }
  })

  it('scales the fixed columns with the type instead of pinning them to pixels', () => {
    // At 12px the shipped 26px/32px held "15m" and "-105" with a few px spare.
    // At 15px they do not, and the RSSI value collides with the sender beside
    // it — so the widths are expressed in characters.
    for (const [name, block] of [['app', app], ['web', web]]) {
      // 4ch, not 3: relTime's hours bucket is unbounded and the widest quick
      // range (Last 30 days) reaches "720h".
      expect(decl(block, '.rx-tm', 'width'), name + ': .rx-tm').toBe('4ch')
      expect(decl(block, '.rx-rs', 'width'), name + ': .rx-rs').toBe('4ch')
      expect(decl(block, '.rx-gt', 'width'), name + ': .rx-gt').toBe('2ch')
    }
  })

  it('keeps the row hit area to its own text so the band passes drags to the map', () => {
    // A full-width row is a full-width click target. content-visibility must
    // stay off the row: with contain-intrinsic-size's zero width, max-content
    // resolves to zero and the row never paints at all.
    for (const [name, block] of [['app', app], ['web', web]]) {
      expect(decl(block, '.rx-ln', 'width'), name + ': .rx-ln width').toBe('max-content')
      expect(decl(block, '.rx-ln', 'content-visibility'), name + ': .rx-ln content-visibility').toBeNull()
      expect(decl(block, '.rx-list', 'pointer-events'), name + ': .rx-list').toBe('none')
    }
  })
})

// calloutPosition.js is the fourth duplicated module (#316 gave web an
// onboarding overlay built on the app's spotlight geometry). Pure maths, so
// parity is checked by running the cases where a constant is load-bearing: each
// side, the align variants, and a target close enough to an edge that the
// clamp — not the requested position — decides the answer.
describe('calloutPosition — parity between the app and web copies', () => {
  const viewport = { width: 400, height: 800 }
  const size = { width: 150, height: 60 }
  const target = { left: 100, top: 200, right: 260, bottom: 240 }
  const CASES = [
    ['below/left', target, { side: 'below', align: 'left' }],
    ['below/right', target, { side: 'below', align: 'right' }],
    ['above', target, { side: 'above' }],
    ['left', target, { side: 'left' }],
    ['right', target, { side: 'right' }],
    // Clamped on every edge: without these, the margin and the viewport terms
    // are dead code and any of them could drift unnoticed.
    ['clamped top-left', { left: 2, top: 2, right: 20, bottom: 20 }, { side: 'above' }],
    ['clamped bottom-right', { left: 380, top: 780, right: 398, bottom: 798 }, { side: 'right' }],
    ['custom gap/margin', target, { side: 'below', gap: 24, margin: 40 }],
  ]
  it.each(CASES)('agrees on %s', (_label, rect, opts) => {
    expect(webCallout.calloutPosition(rect, viewport, size, opts))
      .toEqual(appCallout.calloutPosition(rect, viewport, size, opts))
  })

  it('agrees on sliding a box clear of the ones already placed', () => {
    const vp = { width: 1280, height: 800 }
    const b = (top, left, width = 200, height = 100) => ({ top, left, width, height })
    // Ordered so the far blocker is checked before the near one: the box is
    // pushed into a blocker it has already passed, which only the repeat pass
    // resolves. A single-sweep copy answers 188 here.
    for (const blockers of [[], [b(80, 0)], [b(250, 0), b(80, 0)], [b(100, 400)]]) {
      expect(webCallout.avoidOverlap(b(100, 0), blockers, vp))
        .toEqual(appCallout.avoidOverlap(b(100, 0), blockers, vp))
    }
    expect(webCallout.avoidOverlap(b(100, 0), [b(250, 0), b(80, 0)], vp)).toEqual({ top: 358, left: 0 })
  })

  it('agrees on the union of a control cluster', () => {
    const rects = [
      { left: 10, top: 10, right: 40, bottom: 30 },
      { left: 30, top: 50, right: 90, bottom: 70 },
    ]
    expect(webCallout.unionRect(rects)).toEqual(appCallout.unionRect(rects))
    expect(webCallout.unionRect(rects)).toEqual({ left: 10, top: 10, right: 90, bottom: 70, width: 80, height: 60 })
  })
})

// nodelayer.js is the third duplicated module, and until #376 it was the one
// with no parity block at all — the file both copies of the node-position layer
// read on every draw. The two are a partial duplicate on purpose: each side has
// functions the other has no use for, and only the shared core is pinned here.
describe('nodelayer — parity of the shared core', () => {
  const SHARED = ['TIGHT_DRIFT_M', 'TRUSTED_ENCIRCLEMENT', 'circleRing', 'drawableNodes',
    'driftPresentation', 'estimateFor', 'groupSenderPointsForNodes', 'inBounds',
    'isRegistryIdKind', 'nodesInView', 'registryMatcher', 'senderIdMatches']

  it('keeps the shared core present on both sides, and the divergence deliberate', () => {
    const names = (m) => Object.keys(m).sort()
    for (const n of SHARED) {
      expect(webLayer[n], `web is missing ${n}`).toBeDefined()
      expect(appLayer[n], `app is missing ${n}`).toBeDefined()
    }
    // Named, so growing a copy is a decision and not an accident: a new export
    // on one side lands here or in SHARED, and either way this test says so.
    expect(names(appLayer).filter((n) => !SHARED.includes(n))).toEqual([])
    expect(names(webLayer).filter((n) => !SHARED.includes(n))).toEqual(['nodeRows', 'padBounds'])
  })

  // #661 retires the map's own pairing rule (#296): both layers pair a
  // reception with a registry node the same way. An advert by its whole key, a
  // discover prefix from 2 bytes when it starts one key only, and a relay, path
  // or direct hash through its attribution by reach, never by comparing keys.
  // #723: the reach stars pair by the same matcher, so one surface cannot
  // hang a Discover star from its node while the other hangs it from an
  // estimate.
  it('names the same registry node for a reception on both surfaces', () => {
    const key = (head, fill) => head + fill.repeat((64 - head.length) / 2)
    const A = { pubkey: key('db11db', '11'), lat: 51.84, lon: 5.84 }
    const B = { pubkey: key('db11aa', '22'), lat: 51.9, lon: 5.9 }
    const cases = [['db11db', 'discover_pubkey'], ['db11', 'discover_pubkey'], [A.pubkey, 'advert_pubkey'], ['db', 'path_hash']]
    const web = webLayer.registryMatcher([A, B]), app = appLayer.registryMatcher([A, B])
    for (const [id, kind] of cases) {
      const r = { sender_id: id, sender_kind: kind }
      expect(web(r), `${kind} ${id}`).toBe(app(r))
    }
    expect(web({ sender_id: 'db11db', sender_kind: 'discover_pubkey' })).toBe(A)
  })

  it('attributes relays through attribution and refuses an ambiguous discover prefix the same way on both surfaces', () => {
    const key = (head, fill) => head + fill.repeat((64 - head.length) / 2)
    const P = { pubkey: key('cc', 'cc'), name: 'Advertiser', lat: 51.01, lon: 4 }
    const D1 = { pubkey: key('dd00ee', '11'), name: 'Discover-1', lat: 51.02, lon: 4 }
    const D2 = { pubkey: key('dd00ff', '22'), name: 'Discover-2', lat: 51.03, lon: 4 }
    const Q = { pubkey: key('4a', '33').toUpperCase(), name: 'Heumensoord-RPT', lat: 51.0004, lon: 4 }
    const R1 = { pubkey: key('7b7b01', '44'), name: 'Relay-1', lat: 51, lon: 4 + 2000 * M }
    const R2 = { pubkey: key('7b7b02', '55'), name: 'Relay-2', lat: 51, lon: 4 - 2000 * M }
    const nodes = [P, D1, D2, Q, R1, R2]
    const rec = (sender_id, sender_kind, rssi = -90) => ({ sender_id, sender_kind, rssi, lat: 51, lon: 4 })
    const recs = [
      rec(P.pubkey, 'advert_pubkey'),
      rec('CCCC', 'discover_pubkey'),       // 2 bytes, starts P only
      rec('dd00ee11', 'discover_pubkey'),   // starts D1 only
      rec('dd00', 'discover_pubkey'),       // starts D1 and D2: neither
      rec('4a', 'path_hash'),               // Q is the one 4a node in reach
      rec('7b7b', 'relay'),                 // R1 and R2 both in reach: a collision
      rec(key('7b7b01', '44'), 'relay'),    // a 32-byte relay id is not attributed, nor matched
    ]
    const index = attrRule.registryIndex(nodes)
    const attributionOf = (r) => attrRule.attributeReception(r, { index })
    const webOut = webLayer.groupSenderPointsForNodes(recs, nodes, { attributionOf })
    expect([...webOut]).toEqual([...appLayer.groupSenderPointsForNodes(recs, nodes, { attributionOf })])
    const count = (n) => webOut.get(n.pubkey.toLowerCase()).length
    expect([P, D1, D2, Q, R1, R2].map(count)).toEqual([2, 1, 0, 1, 0, 0])
  })

  it('agrees on the drift threshold, at the boundary', () => {
    // ~99 m and ~101 m north of the estimate: one each side of TIGHT_DRIFT_M,
    // so a copy whose threshold moved by 2 m fails here. A 500 m fixture would
    // pass whatever the threshold became.
    const est = { centroid: { lat: 51, lon: 4 }, stats: { encirclement: 0.75, searchRadiusM: 300 } }
    for (const m of [99, 101]) {
      const advertised = { lat: 51 + m * M, lon: 4 }
      expect(webLayer.driftPresentation({ advertised, estimate: est }))
        .toEqual(appLayer.driftPresentation({ advertised, estimate: est }))
    }
    expect(webLayer.driftPresentation({ advertised: { lat: 51 + 99 * M, lon: 4 }, estimate: est }).kind).toBe('tight')
    expect(webLayer.driftPresentation({ advertised: { lat: 51 + 101 * M, lon: 4 }, estimate: est }).kind).toBe('drifted')
    expect(webLayer.TIGHT_DRIFT_M).toBe(appLayer.TIGHT_DRIFT_M)
  })

  it('agrees on when the geometry may be trusted, at the boundary', () => {
    // 0.5 is the gate: at it the search radius is claimed, a hair under it the
    // presentation falls back to an untrusted drift circle.
    const advertised = { lat: 51 + 400 * M, lon: 4 }
    const withEnc = (encirclement, searchRadiusM = 300) =>
      ({ centroid: { lat: 51, lon: 4 }, stats: { encirclement, searchRadiusM } })
    for (const e of [0.49, 0.5]) {
      expect(webLayer.driftPresentation({ advertised, estimate: withEnc(e) }))
        .toEqual(appLayer.driftPresentation({ advertised, estimate: withEnc(e) }))
    }
    expect(webLayer.driftPresentation({ advertised, estimate: withEnc(0.5) }).kind).toBe('drifted')
    expect(webLayer.driftPresentation({ advertised, estimate: withEnc(0.49) }).kind).toBe('unverified')
    // A searchRadiusM that is not a number must not be trusted either, however
    // well encircled — otherwise a circle gets drawn from a NaN radius.
    expect(webLayer.driftPresentation({ advertised, estimate: withEnc(1, null) }).kind).toBe('unverified')
    expect(webLayer.TRUSTED_ENCIRCLEMENT).toBe(appLayer.TRUSTED_ENCIRCLEMENT)
  })

  it('agrees on the three degenerate presentations', () => {
    const estimate = { centroid: { lat: 51, lon: 4 }, stats: { encirclement: 1, searchRadiusM: 100 } }
    const advertised = { lat: 51, lon: 4 }
    for (const args of [{}, { advertised }, { estimate },
      { advertised: { lat: 51, lon: null }, estimate: null }]) {
      expect(webLayer.driftPresentation(args)).toEqual(appLayer.driftPresentation(args))
    }
    expect(webLayer.driftPresentation({}).kind).toBe('none')
    expect(webLayer.driftPresentation({ advertised }).kind).toBe('advertised-only')
    expect(webLayer.driftPresentation({ estimate }).kind).toBe('estimate-only')
  })

  it('agrees on which registry rows can be drawn, and which ids may name one', () => {
    const rows = [
      { pubkey: 'aa', lat: 51, lon: 4 },
      { pubkey: 'bb', lat: 51 },                 // half a position
      { pubkey: 'cc', lat: '51', lon: '4' },     // strings are not coordinates
      { lat: 51, lon: 4 },                       // nothing to attribute it to
      { pubkey: 'dd', lat: NaN, lon: 4 },
      null,
    ]
    expect(webLayer.drawableNodes(rows)).toEqual(appLayer.drawableNodes(rows))
    expect(webLayer.drawableNodes(rows)).toHaveLength(1)
    expect(webLayer.drawableNodes('nope')).toEqual(appLayer.drawableNodes('nope'))
    for (const kind of ['advert_pubkey', 'discover_pubkey', 'relay', 'direct_hash', 'channel_name', undefined]) {
      expect(webLayer.isRegistryIdKind(kind), kind).toBe(appLayer.isRegistryIdKind(kind))
    }
    expect(webLayer.isRegistryIdKind('advert_pubkey')).toBe(true)
    expect(webLayer.isRegistryIdKind('relay')).toBe(false)
  })

  it('agrees on the viewport test, edges included', () => {
    const bounds = { minLat: 50, minLon: 3, maxLat: 52, maxLon: 5 }
    const pts = [
      { lat: 50, lon: 3 }, { lat: 52, lon: 5 },          // exactly on both corners
      { lat: 49.999, lon: 4 }, { lat: 51, lon: 5.001 },  // a hair outside each
      { lat: 51, lon: 4 }, { lat: null, lon: 4 },
    ]
    for (const p of pts) expect(webLayer.inBounds(p, bounds), JSON.stringify(p)).toBe(appLayer.inBounds(p, bounds))
    expect(webLayer.inBounds({ lat: 50, lon: 3 }, bounds)).toBe(true)   // inclusive, not exclusive
    expect(webLayer.nodesInView(pts, bounds)).toEqual(appLayer.nodesInView(pts, bounds))
    expect(webLayer.nodesInView(pts, bounds)).toHaveLength(3)
    expect(webLayer.nodesInView(pts, null)).toEqual(appLayer.nodesInView(pts, null))
  })

  it('estimates identically, including the too-few-inliers floor', () => {
    // Two points is below the 3-inlier floor; the third crosses it. A fixture
    // with only a big cluster would pass whatever the floor became.
    const ring = [
      { lat: 51, lon: 4, rssi: -60 },
      { lat: 51 + 300 * M, lon: 4, rssi: -70 },
      { lat: 51, lon: 4 + 300 * M, rssi: -80 },
      { lat: 51 - 300 * M, lon: 4, rssi: -90 },
    ]
    expect(webLayer.estimateFor(ring.slice(0, 2))).toEqual(appLayer.estimateFor(ring.slice(0, 2)))
    expect(webLayer.estimateFor(ring.slice(0, 2))).toBeNull()
    expect(webLayer.estimateFor(ring)).toEqual(appLayer.estimateFor(ring))
    expect(webLayer.estimateFor(ring).n).toBe(4)
    expect(webLayer.estimateFor([])).toEqual(appLayer.estimateFor([]))
  })

  it('draws the same circle ring, and refuses the same degenerate ones', () => {
    const centre = { lat: 51, lon: 4 }
    expect(webLayer.circleRing(centre, 500)).toEqual(appLayer.circleRing(centre, 500))
    expect(webLayer.circleRing(centre, 500)).toHaveLength(49)          // 48 steps, closed
    expect(webLayer.circleRing(centre, 500, 6)).toEqual(appLayer.circleRing(centre, 500, 6))
    for (const bad of [0, -1, null]) {
      expect(webLayer.circleRing(centre, bad)).toEqual(appLayer.circleRing(centre, bad))
      expect(webLayer.circleRing(centre, bad)).toEqual([])
    }
    expect(webLayer.circleRing(null, 500)).toEqual(appLayer.circleRing(null, 500))
  })
})

// nodeposnotice.js is a partial port (#376): web needs states the app cannot
// have (an unconfigured server, a role the server refuses), so only the line
// both surfaces show is shared. It explains why the layer drew nothing, and
// the same state must not read as two different problems.
describe('nodeposnotice: parity of the shared line', () => {
  it('shows the same empty-registry line', () => {
    expect(webNotice.NODEPOS_EMPTY_TEXT).toBe(appNotice.NODEPOS_EMPTY_TEXT)
  })

  it('chooses what the on-map line says the same way', () => {
    for (const args of [undefined, {}, { registryEmpty: false }, { registryEmpty: true }]) {
      expect(webNotice.nodePosKeyText(args)).toBe(appNotice.nodePosKeyText(args))
    }
    expect(webNotice.nodePosKeyText({ registryEmpty: true })).toBe(webNotice.NODEPOS_EMPTY_TEXT)
    // And nothing over the map when there are markers to explain (#631): the
    // popup is where the meaning went, on both surfaces.
    expect(webNotice.nodePosKeyText({ registryEmpty: false })).toBe('')
  })

  it('keeps web a strict superset — the app has no server to be unconfigured', () => {
    for (const n of ['NODEPOS_EMPTY_TEXT', 'nodePosKeyText']) {
      expect(appNotice[n], n).toBeDefined()
      expect(webNotice[n], n).toBeDefined()
    }
    expect(Object.keys(webNotice).filter((n) => !(n in appNotice)).sort())
      .toEqual(['NODEPOS_GLANCE_MS', 'NODEPOS_GUEST_TEXT', 'NODEPOS_NONE_IN_VIEW_TEXT', 'NODEPOS_SERVER_UNREACHABLE_TEXT', 'NODEPOS_STALE_TEXT',
        'NODEPOS_UNAVAILABLE_TEXT', 'NODEPOS_UNCONFIGURED_TEXT', 'nextNotice', 'nodePosPresentation', 'registryStatusFor'])
  })
})

// initialSettingsTab is the fifth duplicated decision (#421 gave the app a
// What's new tab, #420 gives web the same sheet). Only this function is
// copied, not the module around it: the app's settings.js also loads the
// attenuator, the sound mode and the view index, none of which web has. So
// parity is asserted on the behaviour that must agree rather than on an
// export set, and the cases are the two branches plus the shapes a caller can
// actually pass — a missing flag is what a first visit hands it.
describe('initialSettingsTab — parity between the app and web copies', () => {
  // The shared decision is "unread notes win once"; the read fallback is each
  // surface's own first tab (#539 gave the app a Status tab, web opens on
  // Settings), so only the notes branch is compared cross-copy.
  it('sends an unread reader to the notes, on both surfaces', () => {
    expect(webInitialTab({ unseenChangelog: true })).toBe('whatsnew')
    expect(appInitialTab({ unseenChangelog: true })).toBe('whatsnew')
  })

  it('falls back to its surface-first tab once the notes are read', () => {
    for (const input of [{ unseenChangelog: false }, {}, undefined]) {
      expect(webInitialTab(input)).toBe('settings')
      expect(appInitialTab(input)).toBe('status')
    }
  })
})

// timewindows.js is a byte-identical copy (#557), not an equivalent one: the
// map's quick ranges and the app's "Plot last" select are both built from it,
// and the issue was filed because the two lists had drifted apart in length
// and in wording. A byte comparison also catches what a behaviour test cannot:
// a comment on one side explaining a rule the other side no longer follows.
describe('the time windows are one file on both surfaces (#557)', () => {
  it('timewindows.js is identical in app/src', () => {
    const web = readFileSync(new URL('./timewindows.js', import.meta.url), 'utf8')
    const app = readFileSync(new URL('../app/src/timewindows.js', import.meta.url), 'utf8')
    expect(app, 'app/src/timewindows.js has drifted from web/timewindows.js').toBe(web)
  })
})

// #383: the app's About tab and the map's About tab both link pages on the
// landing site, and nothing checked that the pages exist: the landing's own
// test only reaches links inside landing/. A renamed or removed page there
// would leave both surfaces pointing at a 404. The FAQ is the case that
// prompted this, so it is also asserted to be reachable from both.
describe('links from the app and the map into the landing site', () => {
  const app = readFileSync(new URL('../app/src/app.js', import.meta.url), 'utf8')
  const web = readFileSync(new URL('./index.html', import.meta.url), 'utf8')
  const pagesOf = (src) => [...src.matchAll(/href="https:\/\/mesh-hunter\.eu\/([^"#?]+)"/g)].map((m) => m[1])

  it.each([['app', app], ['map', web]])('%s links the FAQ', (_, src) => {
    expect(pagesOf(src)).toContain('faq.html')
  })

  it('points only at pages the landing site has', () => {
    const pages = [...new Set([...pagesOf(app), ...pagesOf(web)])]
    expect(pages.length).toBeGreaterThan(0)
    for (const p of pages) {
      expect(() => readFileSync(new URL(`../landing/${p}`, import.meta.url)), `no landing/${p}`).not.toThrow()
    }
  })
})

// #536: a link that leaves the app opens, on Android, in a tab painted in the
// app's own colour, so nothing said you were leaving. The About and What's
// new links carry the external marker from one CSS rule per stylesheet, keyed
// on target="_blank", with the alt text a screen reader gets instead of the
// glyph. Two things keep it honest: the rule is the same on both surfaces,
// and every off-origin link in those panels carries the attribute the rule
// keys on.
describe('external links in About and What\'s new (#536)', () => {
  const SELECTOR = '.ss-about-links a[target="_blank"] .ss-link-title::after, .wn-feedback[target="_blank"]::after, .wn-more[target="_blank"]::after'
  const ruleBody = (css) => {
    const at = stripComments(css).indexOf(SELECTOR)
    if (at === -1) return null
    const open = stripComments(css).indexOf('{', at)
    return stripComments(css).slice(open + 1, stripComments(css).indexOf('}', open)).replace(/\s+/g, ' ').trim()
  }
  it('marks them with the same rule on both surfaces, arrow and alt text', () => {
    const app = ruleBody(APP_CSS)
    const web = ruleBody(WEB_CSS)
    expect(app, 'app rule').toBeTruthy()
    expect(web).toEqual(app)
    expect(app).toMatch(/2197/)
    expect(app).toMatch(/opens outside the app/)
  })
  it('gives every off-origin About link the attribute the rule keys on', () => {
    const appJs = readFileSync(new URL('../app/src/app.js', import.meta.url), 'utf8')
    const webHtml = readFileSync(new URL('./index.html', import.meta.url), 'utf8')
    const nav = (src) => { const at = src.indexOf('class="ss-about-links"'); return src.slice(at, src.indexOf('</nav>', at)) }
    for (const [name, src] of [['app', nav(appJs)], ['map', nav(webHtml)]]) {
      const anchors = [...src.matchAll(/<a\s[^>]*href="https?:\/\/[^"]+"[^>]*>/g)].map((m) => m[0])
      expect(anchors.length, name + ' has external About links').toBeGreaterThan(0)
      for (const a of anchors) expect(a, name + ': ' + a).toMatch(/target="_blank"/)
    }
  })
  it('builds the What\'s new links with the attribute on both surfaces', () => {
    const appJs = readFileSync(new URL('../app/src/app.js', import.meta.url), 'utf8')
    const webJs = readFileSync(new URL('./whatsnew.js', import.meta.url), 'utf8')
    for (const [name, src] of [['app', appJs], ['map', webJs]]) {
      const built = [...src.matchAll(/className = '(wn-feedback|wn-more)'[\s\S]{0,160}?\.target = '_blank'/g)]
      expect(built.length, name + ' builds its What\'s new links with target=_blank').toBeGreaterThanOrEqual(2)
    }
  })
})

// ---------------------------------------------------------------------------
// The picker block and the shared tokens (#407): the two stylesheets carry
// deliberate copies of each other beyond the ticker, and only the ticker had
// a guard. A stopgap until #238 puts the tokens in one file both ship; while
// they are two files, this is what stops the next port coming from whichever
// copy was open.
//
// rulesOf splits on '}' (the fix from #404, eb404d9): a global regex anchored
// on the previous rule's '}' consumes that brace, so two adjacent :root rules
// only ever yielded the first, and comments are stripped first, since a
// comment naming a selector otherwise satisfies a match.
function rulesOf(rawCss) {
  const out = []
  for (const chunk of stripComments(rawCss).split('}')) {
    const i = chunk.indexOf('{')
    if (i < 0) continue
    const selector = chunk.slice(0, i).trim().replace(/\s+/g, ' ')
    const decls = new Map()
    for (const d of chunk.slice(i + 1).split(';')) {
      const j = d.indexOf(':')
      if (j < 0) continue
      decls.set(d.slice(0, j).trim(), d.slice(j + 1).trim().replace(/\s+/g, ' '))
    }
    out.push({ selector, decls })
  }
  return out
}
// One selector's declarations, merged in cascade order when it appears twice.
function ruleDecls(rules, selector) {
  const merged = new Map()
  for (const r of rules) if (r.selector === selector) for (const [k, v] of r.decls) merged.set(k, v)
  return merged
}

describe('picker CSS parity (#407)', () => {
  const app = rulesOf(APP_CSS)
  const web = rulesOf(WEB_CSS)
  // The row anatomy the two surfaces share: the checkbox, the name, the meta
  // line and its three cells, the list and its items. A change to any of them
  // is a change to how a target reads, and it has to land on both.
  const SHARED = ['.tl-check', '.tl-row.active .tl-check', '.tl-row.active .tl-check::after',
    '.tl-name', '.tl-row.active .tl-name', '.tl-meta', '.tl-prefix', '.tl-rssi', '.tl-time',
    '.tl-list', '.tl-pinned', '.tl-item', '.tl-item:first-child']
  it('keeps the row anatomy identical, declaration for declaration', () => {
    for (const sel of SHARED) {
      const a = ruleDecls(app, sel), w = ruleDecls(web, sel)
      expect(a.size, `${sel} in app.css`).toBeGreaterThan(0)
      expect(Object.fromEntries(w), sel).toEqual(Object.fromEntries(a))
    }
  })
  // .tl-row is shared except for its density: the app is a sheet under a
  // thumb (10px rows), the web a popover under a mouse (8px rows, and its
  // own 13px size since the popover does not inherit the sheet's). Listed
  // here so the guard cannot be read as "the two rows must be identical".
  const PER_SURFACE_ROW = ['padding', 'font-size']
  it('keeps .tl-row identical apart from its per-surface density', () => {
    const a = ruleDecls(app, '.tl-row'), w = ruleDecls(web, '.tl-row')
    for (const k of PER_SURFACE_ROW) { a.delete(k); w.delete(k) }
    expect(a.size).toBeGreaterThan(5)
    expect(Object.fromEntries(w)).toEqual(Object.fromEntries(a))
  })
  it('states the colours through tokens, never as literals', () => {
    // The whole point of the copies is that a theme switch reaches both; a
    // literal colour in either row block would survive one and not the other.
    for (const [name, rules] of [['app', app], ['web', web]]) {
      for (const sel of [...SHARED, '.tl-row']) {
        for (const [k, v] of ruleDecls(rules, sel)) {
          if (/color|background|border(?!-radius|-width)/.test(k) && v !== 'transparent' && v !== '0') {
            expect(v, `${name} ${sel} ${k}`).toMatch(/var\(--ch-|^solid var\(--ch-|^1(\.5)?px solid var\(--ch-|^0 /)
          }
        }
      }
    }
  })
  // Deliberately per-surface, and not pinned: .tl-panel and .tl-scroll are the
  // popover (fixed, placed from JS, 40vh cap); .tl-search and .tl-clear are the
  // sheet's; .tl-empty is a line in a list on one and in a popover on the other;
  // .tl-pinned-label's top margin is 12px under a sheet heading and 0 at the top
  // of a popover.
})

// The token sets. Both files say they carry the same values; this is the
// set that must, and the list of what each surface owns alone.
function tokensOf(rawCss, theme) {
  const out = new Map()
  for (const r of rulesOf(rawCss)) {
    const dark = /(^|,)\s*:root\b/.test(r.selector) && !r.selector.includes('light')
    const light = r.selector.includes('[data-theme="light"]')
    if (!(theme === 'dark' ? dark : light)) continue
    for (const [k, v] of r.decls) if (k.startsWith('--ch-')) out.set(k, v.replace(/\s+/g, ''))
  }
  return out
}
describe('--ch-* token parity (#407)', () => {
  // Shared by construction: a reception has one colour in the field and on
  // the shared map, the selection accent is one accent, and the ground, the
  // text, the surfaces and their borders are one design (Kasper, 2026-09-06:
  // the web took the app's border, surface and muted values rather than
  // keeping its own).
  const SHARED = ['--ch-accent', '--ch-accent-2', '--ch-bg', '--ch-text', '--ch-muted', '--ch-surface', '--ch-border',
    '--ch-sig-hot', '--ch-sig-warm', '--ch-sig-mid', '--ch-sig-cool', '--ch-sig-cold', '--ch-sig-faint', '--ch-sig-none',
    // The buildings (#595) and the repeater hues (#603) reached the web as the
    // app's values, on purpose: the same repeater is the same colour on both
    // maps, and a building is the same ground.
    '--ch-building',
    ...Array.from({ length: 12 }, (_, i) => `--ch-hue-${i}`)]
  // Owned by one surface: the app's basemap flag, its bar track, its thin
  // surface and (with #596) its buildings; the web's bar height, input
  // ground and (#630) the width the FAB rail's column takes from the right
  // edge, which the readouts beside it keep clear. Named so an addition to
  // either list is a decision, not drift.
  // The noise bands (#410) are the app's while the noise layer is: it is
  // measured by the companion, and the map has no noise data yet.
  // The bottom edge (#705) is the app's: its viewport covers the whole screen
  // (viewport-fit=cover), so its HUD, FAB stack and splash close keep clear
  // of the navigation bar themselves. The web's viewport does not cover it:
  // the page ends above the bar.
  const APP_ONLY = ['--ch-basemap', '--ch-bar-track', '--ch-bottom-edge', ...Array.from({ length: 4 }, (_, i) => `--ch-noise-${i + 1}`)]
  const WEB_ONLY = ['--ch-bar-h', '--ch-input-bg', '--ch-rail-clear']
  for (const theme of ['dark', 'light']) {
    it(`${theme}: the shared tokens carry one value`, () => {
      const a = tokensOf(APP_TOKENS, theme), w = tokensOf(WEB_CSS, theme)
      for (const k of SHARED) {
        expect(a.get(k), `${k} in tokens.css`).toBeDefined()
        expect(w.get(k), `${k} in style.css`).toBe(a.get(k))
      }
    })
    it(`${theme}: every token is either shared, listed as one surface's own, or a per-surface value named below`, () => {
      const a = tokensOf(APP_TOKENS, theme), w = tokensOf(WEB_CSS, theme)
      const known = new Set([...SHARED, ...APP_ONLY, ...WEB_ONLY, ...PER_SURFACE_TOKENS])
      for (const k of [...a.keys(), ...w.keys()]) expect(known.has(k), `${k} is not accounted for`).toBe(true)
      for (const k of APP_ONLY) expect(w.has(k), `${k} is the app's alone`).toBe(false)
      for (const k of WEB_ONLY) expect(a.has(k), `${k} is the web's alone`).toBe(false)
    })
  }
})
// Pinned elsewhere: the ticker's three, above, with the card's geometry.
const PER_SURFACE_TOKENS = ['--ch-rx-line-h', '--ch-rx-head-h', '--ch-surface-thin']

// The node-position layer colours a drift by its kind through cssVar() on
// both sides (driftColor in huntmap.js, driftColorVar in map.js), and
// neither function is importable here: both modules are DOM-bound. The
// source text is what can be read, so this pins that the two name the same
// tokens in the same order: tight is the accent, drifted outside its circle
// the second accent, anything else muted. The function body is read up to
// its closing brace at the function's own indentation.
describe('node-position drift colours (#407)', () => {
  const tokensNamed = (src, name) => {
    const fn = new RegExp('( *)function ' + name + '\\(p\\) \\{[\\s\\S]*?\\n\\1\\}').exec(src)
    expect(fn, name + ' found').not.toBeNull()
    return [...fn[0].matchAll(/--ch-[a-z0-9-]+/g)].map((m) => m[0])
  }
  it('names the same tokens for the same kinds', () => {
    const app = tokensNamed(readFileSync(new URL('../app/src/huntmap.js', import.meta.url), 'utf8'), 'driftColor')
    const web = tokensNamed(readFileSync(new URL('./map.js', import.meta.url), 'utf8'), 'driftColorVar')
    expect(app).toEqual(['--ch-accent', '--ch-accent-2', '--ch-muted'])
    expect(web).toEqual(app)
  })
})

// #465: the map's sky is the app's sky, copied whole (the deploy paths cannot
// share a file, the #238 rule). Pinned export for export and value for value
// at the palette's stops, so a change to one copy shows up here.
describe('sky.js — parity between the app and web copies', () => {
  it('exports the same set', () => {
    expect(Object.keys(webSky).sort()).toEqual(Object.keys(appSky).sort())
  })
  it('paints the same sky for the same hour and theme', () => {
    for (const hour of [0, 5, 6.5, 8, 12, 18.5, 20, 23]) for (const theme of ['dark', 'light']) {
      expect(webSky.skyForHour(hour, theme)).toEqual(appSky.skyForHour(hour, theme))
    }
    expect(webSky.SKY_STOPS).toEqual(appSky.SKY_STOPS)
  })
})

// #595: 3D on the map is the app's 3D, and the modules that decide it are the
// app's files whole, not a subset: which layers a view shows (maplayers.js),
// the pillar footprint (pointmarker.js), the terrain plan (terrain.js), and
// signal.js, which the web copy used to carry only half of. Byte for byte,
// since the deploy paths cannot share a file (#238) and a hand-kept copy is
// what drifts.
describe('files copied whole from the app (#595)', () => {
  // coverage.js and raylayer.js (#603) join the list: the stars, the hues
  // and the 3D ray buffers are one rule on both maps. fabring.js and
  // nodeposmode.js (#630) join it too: the map's node-positions button is the
  // app's FAB, with the same stops, labels and ring. attribution.js (#661)
  // joins it: which node a relay id belongs to is one rule on both surfaces. zoomfade.js (#634) joins it: what a zoom shows.
  // hexgrid.js (#666) joins it: the export's mapped cells are the app's grid.
  for (const name of ['signal.js', 'maplayers.js', 'pointmarker.js', 'terrain.js', 'coverage.js', 'raylayer.js', 'fabring.js', 'nodeposmode.js', 'attribution.js', 'zoomfade.js', 'hexgrid.js']) {
    it(`web/${name} is app/src/${name}`, () => {
      const web = readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')
      const app = readFileSync(new URL(`../app/src/${name}`, import.meta.url), 'utf8')
      expect(web).toBe(app)
    })
  }
})

// chiprow.js and barfilters.js are byte-identical copies (#564), not merely
// equivalent ones: the rule for what a chip row does and the count of narrowed
// dimensions have to be one thing, or the two panels start answering the same
// question differently — which is what this issue was filed about.
//
// A byte comparison rather than a behaviour comparison, because these are small
// enough for it and because it catches the case a behaviour test cannot: a
// comment on one side explaining a rule the other side no longer follows.
describe('the filter modules are one file on both surfaces (#564)', () => {
  // namerules.js since #663: how a sender's name is printed, the guess mark
  // included, is one rule on both surfaces.
  for (const name of ['chiprow.js', 'barfilters.js', 'basemapswap.js', 'namerules.js']) {
    it(`${name} is identical in app/src`, () => {
      const web = readFileSync(new URL(`./${name}`, import.meta.url), 'utf8')
      const app = readFileSync(new URL(`../app/src/${name}`, import.meta.url), 'utf8')
      expect(app, `app/src/${name} has drifted from web/${name}`).toBe(web)
    })
  }
})

// #595: the buildings take --ch-building, the app's token. Undefined here it
// was '', which MapLibre rejects as a paint value and then skips the whole
// layer without throwing: a 3D view with no buildings and nothing in the
// console. Pinned per theme, since the two blocks are edited separately.
describe('--ch-building matches the app in both themes (#595)', () => {
  const stripComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, '')
  const block = (css, light) => {
    const c = stripComments(css)
    const start = c.indexOf(light ? '[data-theme="light"]' : ':root')
    return c.slice(start, c.indexOf('}', start))
  }
  const value = (b) => { const m = /--ch-building\s*:\s*([^;]+);/.exec(b); return m ? m[1].trim() : undefined }
  for (const light of [false, true]) {
    it(`${light ? 'light' : 'dark'}`, () => {
      const app = value(block(APP_TOKENS, light)), web = value(block(WEB_CSS, light))
      expect(app).toBeDefined()
      expect(web).toBe(app)
    })
  }
})

// The two filter panels hold the same groups in the same order (#564). Before
// this the app opened with two checkboxes and reached the chips third while the
// map opened with the chips and reached the checkboxes third, and one said
// "Types" where the other said "Traffic types".
//
// The map adds View after the shared five, and Hunters and Time carry the
// controls the bar hands over below 768px (#561). Those are the deliberate
// difference: analysis is map-only, because the map is the superset. Overlays
// went with #630: node positions, its one control, is a button in the map's FAB
// rail now, as it is in the app's.
describe('the filter panels are one panel (#564)', () => {
  const MAP_ONLY = ['View', 'Hunters']

  const mapGroups = () => {
    const html = readFileSync(new URL('./index.html', import.meta.url), 'utf8')
    const panel = html.slice(html.indexOf('id="bar-filters"'), html.indexOf('class="bf-foot"'))
    return [...panel.matchAll(/<div class="bf-group-head"[^>]*>([\s\S]*?)<\/div>/g)]
      .map((m) => m[1].replace(/<[^>]+>[\s\S]*?<\/[^>]+>/g, '').replace(/<[^>]+>/g, '').trim())
  }

  it('names the same groups in the same order', () => {
    const shared = mapGroups().filter((g) => !MAP_ONLY.includes(g))
    expect(shared, 'the map, minus what is map-only').toEqual(appFilterGroups)
  })

  it('agrees with the markup each surface actually renders', () => {
    // Not just the two lists: the app's list is checked against its own markup
    // in app/src/__tests__/filtersheet.test.js, and the map's comes from
    // index.html above, so neither can claim an order it does not render.
    // Minus Map, the app's own after the shared groups (#410): its noise layer
    // is measured by the companion, which the map has no data from.
    expect(appGroupHeadings(appFilterSheetMarkup({ types: appTypes, idClasses: appClasses })))
      .toEqual([...appFilterGroups, ...appOnlyGroups])
  })

  it('keeps View after the shared groups, not among them', () => {
    const groups = mapGroups()
    const lastShared = Math.max(...groups.map((g, i) => (MAP_ONLY.includes(g) ? -1 : i)))
    expect(groups.indexOf('View'), 'View comes after the shared groups').toBeGreaterThan(lastShared - 1)
    expect(groups.indexOf('View')).toBeGreaterThan(groups.indexOf('Ignored senders'))
  })
})
