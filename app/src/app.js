// core-hunter orchestrator — wires BLE → capture → IndexedDB queue → MQTT,
// renders the map FROM the IndexedDB store (resilient to BLE/MQTT drops),
// drives the HUD and controls.
//
// Pipeline per 0x88 frame:
//   parseFrame → code check → decodePacket → classifyReception
//   → GPS fix (drop if none, or if it is too inaccurate to place — #274)
//   → buildRecord → queue.add → updateHud
//
// Render tick (1s): non-destructive queue.takeAll() → makeFilter → map.render
// Drain tick (5s):  non-destructive queue.takeAll() → publish unpublished rows
//                   → add id to state.published Set (no queue.remove ever)

import './maplibre.js'
import { WebBluetoothTransport } from './transport.js'
import { parseFrame, PUSH_CODE_LOG_RX_DATA } from './frames.js'
import { initDecoder, decodePacket, channelNameFor, bytesToHex, verifyAdvertSignature } from './decode.js'
import { classifyReception, carriesSignedIdentity, stripIdentity, undecodableReception, traceTagOf, heardUsSnr } from './meshpacket.js'
import { rememberPing, matchTraceTarget } from './tracetag.js'
import { buildRecord, shouldCapture } from './capture.js'
import { Queue, RETENTION_MS, shouldContinueDraining, nextWatermark, DEFAULT_BROKER } from './queue.js'
import { pruneFloor, owedLegs, liveBrokers, dotState, mergeBrokers, validateBroker, probeBroker, brokerStatus, mqttSummary, presetsFrom, legsOf, foldLegs, hostOf, sharedWith } from './brokers.js'
import { createBrokerSheet } from './brokersheet.js'
import { createTrackWindow } from './wardrive.js'
import { createSigner, buildBrokerToken, brokerUsername, brokerAudience, tokenUsable } from './companionsign.js'
import { backlogState } from './backlog.js'
import { mqttShouldRun, mqttAction } from './mqttlifecycle.js'
import { Publisher } from './publisher.js'
import { Gps, shouldNoticePoorFix, accuracyLabel, GPS_MAX_ACC_M, isUsableFix } from './gps.js'
import { buildStatsRadioRequest, parseStatsRadio, shouldSampleNoise, noiseSample, noiseReadout } from './noise.js'
import { requestSelfInfo, radioSummary, radioString } from './selfinfo.js'
import { requestStatsCore, mvToPercent, isLowBattery } from './battery.js'
import { senderReadout } from './hudsender.js'
import { hudShows, hiddenAfter, hudToggleText, hudActions, sameReadout } from './hudmode.js'
import { createFloatReadout, floatModel, floatSupported, fullscreenFirst } from './floatreadout.js'
import { arrowFor, arrowTarget, arrowChanged, headingFor } from './arrow.js'
import { loadConfig, getConfig } from './config.js'
import { createHuntMap } from './huntmap.js'
import { VIEW_STATES, VIEW_LABELS, nextViewIndex, viewKey } from './maplayers.js'
import { makeFilter, isFilterActive, DEFAULT_FILTER, FILTER_PACKET_TYPES, SENDER_ID_CLASSES, mapFilterOpts } from './filters.js'
import { nextChipSelection, hiddenChipCount, ALL, CHIP_CAP } from './chiprow.js'
import { filterSheetMarkup } from './filtersheet.js'
import { activeFilterCount } from './barfilters.js'
import { connectButton, connectFailureMessage } from './connectstate.js'
import { isSettingsActive, hasNews, settingsButtonLabel, initialSettingsTab, loadAttenuator, loadSoundMode, loadViewIndex, loadChangelogSeen, saveChangelogSeen, loadLegacyChangelogAck, loadThemePref, loadShareName, loadExaggeration, loadBrokerPrefs, saveBrokerPrefs, loadBrokerTokens, saveBrokerTokens } from './settings.js'
import { buildSelfAdvertFrame, announceThisCycle } from './announce.js'
import { buildGetContactByKey, parseContactReply, askAtZeroHop, replayPendingRestores, RESP_CODE_OK, RESP_CODE_ERR } from './contactpath.js'
import { buildTelemetryRequest, parseSentAck, parseTelemetryResponse, rememberAsk, matchTelemetryTarget, nextTelemetryTarget, pruneAsks, ASK_TTL_MS } from './telemetryreq.js'
import { buildAnonRequest, parseBinaryResponse, readRegionsReply, readOwnerReply, nextAnonAsk, directedAskKind, ANON_REQ_TYPE_REGIONS } from './anonreq.js'
import { THEME_PREFS, resolveTheme } from './theme.js'
import { whereLabel, hasUnseenEntries, unseenEntryCount, migratedSeenId } from './changelog.js'
import { sinceLabel } from './elapsed.js'
import { effectivePlotOffset, rssiToPct, rssiTier, tierColorVar } from './signal.js'
import { createReceptionLog, tickerState, tickerStored, nextRxMode, outsideWindow, rxView } from './receptionlog.js'
import { TIME_WINDOWS, windowMs as windowMsOf, widerWindowMs } from './timewindows.js'
import { createTargetList } from './targetlist.js'
import { resolveName, cachedName, resolvableKey, displayName } from './names.js'
import { buildDiscoverFrame, buildTracePathFrame } from './discover.js'
import { selectedRepeaterIds, selectedCompanionIds, heardRepeaterIds, senderList, expandSelection, idPrefix, selectionKeyFor, rememberTargetName, refreshTargetNames } from './feed.js'
import { shouldAutoFire, staggerTargets, autoPingCadenceText } from './autoping.js'
import { nextSweepBatch, noteAsk } from './sweep.js'
import { minPeriodMs, advertBytes, DISCOVER_BYTES, TRACE_BYTES, TELEMETRY_REQ_BYTES, ANON_REQ_BYTES } from './airtime.js'
import { createWakeLock } from './wakelock.js'
import { planResume } from './lifecycle.js'
import { splashState, splashRows, dismissBanner, SPLASH_ERRORS, SPLASH_DISCLAIMER, SPLASH_DISCLAIMER_SHORT, SPLASH_CALLOUTS, SPLASH_FAB_IDS, COACH_MARKS, APP_NAME } from './splash.js'
import { nodePosNotice, nodePosKeyText, registryKnownEmpty } from './nodeposnotice.js'
import { NODEPOS_MODES, NODEPOS_LABELS, nextNodePosMode, parseNodePosMode } from './nodeposmode.js'
import { drawableNodes } from './nodelayer.js'
import { positionsUrl, nodesPageUrl, normalizeNodes, morePages, candidateNodes, registryLoadPlan, mergeRegistryLists, REGISTRY_PAGE, MAX_REGISTRY_PAGES } from './noderegistry.js'
import { registryIndex, attributeReception } from './attribution.js'
import { rowCache } from './rendercache.js'
import { calloutPosition, unionRect, avoidOverlap, overlapsAny } from './calloutPosition.js'
import { EXAGGERATION_STEPS, DEFAULT_EXAGGERATION } from './terrain.js'
import { compassHeading, bearingForHeading, nextCompassState, compassGlyph, compassRingIndex, COMPASS_RING_STOPS, resolveCourseHeading, autoSource, orientedToTravel, lookAheadPadding } from './rotation.js'
import { fabRingSvg } from './fabring.js'
import { SOUND_MODES, nextSoundMode, receptionCue, createSoundEngine } from './sound.js'
import { parseVersion, isUpdateAvailable } from './update.js'
import { fetchMe, postAuth, validateRegistration, buildRegisterBody, buildLoginBody, buildLinkBody, accountDisplayState, submitLabelForMode, companionProof } from './auth.js'
import { closeSheet } from './sheetfocus.js'

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

// Load persisted ignore-list (lowercase pubkeys). Non-fatal if missing/corrupt.
function loadIgnore() {
  try {
    const raw = localStorage.getItem('core-hunter-ignore')
    if (raw) return new Set(JSON.parse(raw))
  } catch (_) {}
  return new Set()
}

function saveIgnore(set) {
  try {
    localStorage.setItem('core-hunter-ignore', JSON.stringify([...set]))
  } catch (_) {}
}

// Attenuator setting (dB, non-positive: 0/-10/-20/-30). Persisted; added back to
// plotted RSSI so the picture stays consistent when an external attenuator is on.
// Loader lives in settings.js (guarded + unit-tested, #338).
function saveAttenuator(db) {
  try { localStorage.setItem('core-hunter-attenuator', String(db)) } catch (_) {}
}

// Terrain exaggeration (#396), persisted like the attenuator; loader in
// settings.js. Terrain itself has no switch of its own: the 3D view raises
// it (Kasper, 2026-09-06), so there is nothing else to persist.
function saveExaggeration(x) {
  try { localStorage.setItem('core-hunter-exaggeration', String(x)) } catch (_) {}
}

// Introduce my node to targets (#576, named Share my node name until #636). Stored as '1' or removed, so loadShareName's
// exact-match read has one on-value and everything else is off.
function saveShareName(on) {
  try {
    if (on) localStorage.setItem('core-hunter-share-name', '1')
    else localStorage.removeItem('core-hunter-share-name')
  } catch (_) {}
}

// Sound mode (#145): off / rxtx / full, cycled by the sound FAB. Persisted
// like the attenuator; loader lives in settings.js (guarded + unit-tested, #338).
function saveSoundMode(mode) {
  try { localStorage.setItem('core-hunter-sound', mode) } catch (_) {}
}

// Theme preference (#563): system / dark / light. Persisted like the two above;
// loader and validation live in settings.js, the resolution rule in theme.js.
function saveThemePref(pref) {
  try { localStorage.setItem('core-hunter-theme', pref) } catch (_) {}
}

// The device's own setting, as one query reused by both readers below. Absent
// where matchMedia is (jsdom, an old WebView); resolveTheme reads the
// undefined that leaves as "unknown" and paints dark, which is what
// index.html already shows.
const darkQuery = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: dark)') : null

// applyTheme paints the resolved theme and lets the basemap follow. Called on
// boot, on a choice, and when the device flips while the preference is system.
function applyTheme() {
  document.documentElement.dataset.theme = resolveTheme(state.themePref, darkQuery ? darkQuery.matches : undefined)
  if (state.map) state.map.applyBasemap()
}

// Marks the chosen segment. The sheet is rebuilt on open, so this runs both
// there and after a click.
function syncThemeSeg() {
  const seg = el('ss-theme')
  if (!seg) return
  for (const b of seg.querySelectorAll('[data-theme-pref]')) {
    b.setAttribute('aria-pressed', String(b.dataset.themePref === state.themePref))
  }
}

// Labels are UI copy, not the stored values, so they live here rather than in
// theme.js, which the storage layer imports.
const THEME_LABELS = { system: 'System', dark: 'Dark', light: 'Light' }

// "What's new" (#284, #422). The entry id acknowledged *before* this session,
// read once at boot: opening the panel acknowledges the newest entry, and this
// has to keep pointing at where the reader was so the panel can still mark
// which entries are new to them.
//
// migratedSeenId decides what a boot stores. A first run records the newest id
// silently — someone opening the app for the first time has no "since you were
// last here" — while a reader carrying an acknowledgement from the old
// version-string scheme stores nothing, so they get the dot once and find out
// the notes are readable now.
const whatsNewSeen = loadChangelogSeen()
// Applied once the entries land, because "is the newest entry the acknowledged
// one" is a question about the file. The dot starts hidden and appears a tick
// later if there is something to report; a failed load leaves it hidden rather
// than badging a panel that cannot render.
loadEntries().then((entries) => {
  const migrated = migratedSeenId(whatsNewSeen, loadLegacyChangelogAck(), entries[0] && entries[0].id)
  if (migrated && migrated !== whatsNewSeen) saveChangelogSeen(migrated)
  if (el('ss-whatsnew-dot')) refreshWhatsNewBadge()
}).catch(() => {})

// Row cap for the surfaces that are not window-scoped (the receptions log's
// "all" mode, the target list) — see docs/2026-07-22-retention-and-bounded-reads.md.
const RECENT_CAP = 2000

const state = {
  transport: null,
  gps: new Gps(),
  queue: new Queue(),
  // One entry per broker (#554): id -> { publisher, stall }. `stall` is how many
  // consecutive drain passes have failed on one reception for that broker
  // (#454), carried here because the drain loop restarts every 5 s.
  publishers: new Map(),
  // Brokers the hunter added, and the ids they switched off (#554).
  brokerPrefs: loadBrokerPrefs(),
  brokerSheet: null,
  // Tokens the companion signed, by broker id, and the brokers that are
  // waiting for it to sign (#554).
  brokerTokens: loadBrokerTokens(),
  needsCompanion: new Set(),
  signRefused: new Set(),
  signRetryAt: new Map(),
  signer: null,
  // The running listening interval, for brokers in the wardrive format.
  trackWindow: createTrackWindow(),
  rxPubkey: '',
  name: '',
  sf: null,   // companion spreading factor (from SELF_INFO), null until known
  // The registry index attribution by reach looks candidates up in (#661).
  // Until the registry has loaded it holds no node, so every relay id is an
  // estimate and keeps its resolver name, as before.
  attrIndex: null,
  map: null,
  rxLog: null,
  tickerVisible: true,
  tickerCollapse: 0,
  targetList: null,
  connected: false,
  wakeLock: null,
  // Drain dedup: in-memory Set of row ids already published this session.
  // Rows are NEVER deleted from IndexedDB — the local store is the hunter's
  // working set; re-publish dedup is the backend's concern (via raw+rx_at).
  // On app restart the Set is empty, so rows are republished; that is fine.
  published: new Set(),
  ignore: loadIgnore(),
  attenuatorDb: loadAttenuator(),
  exaggeration: loadExaggeration(),
  // Introduce my node to targets (#576): off by default, the hunter's own decision.
  shareName: loadShareName(),
  soundMode: loadSoundMode(),
  themePref: loadThemePref(),
  // Unread release notes (#421). Lives on state so the settings button's dot
  // stays a question about state, not about storage: refreshWhatsNewBadge is
  // the one place that re-reads the acknowledgement and writes it here.
  //
  // False rather than computed (#422): "unread" is now a position in the notes
  // file, and that file arrives from an async import — `whatsNewEntries` is not
  // even in scope yet at this line. The boot load calls refreshWhatsNewBadge
  // when it lands, so the dot starts hidden and appears a tick later if there
  // is something to report, which is what a failed load should leave it at too.
  unseenChangelog: false,
  // Epoch ms of the most recent captured reception, for the "since last packet"
  // HUD timer. null until the first packet is heard this session.
  lastPacketAt: null,
  // The filtered/all stand the receptions ticker and the HUD share (#555).
  // Session-only, like the ticker's own toggle was: the app opens on filtered.
  rxMode: 'filtered',
  // What the HUD shows: the last reception the stand let through, and when it
  // was heard (its "since" runs from this, not from lastPacketAt, so every
  // number in the readout belongs to one reception). hudHidden counts what the
  // filter kept off the HUD since then; lastRec is the last capture of any
  // kind, so flipping to all can show it at once.
  hudRec: null,
  hudAt: null,
  hudHidden: 0,
  lastRec: null,
  // The float readout (#555), or null where the browser cannot stream a
  // canvas into a video and take that video out of the page.
  float: null,
  // The direction arrow (#660). Its heading is its own, whatever the map's
  // compass mode: source follows the speed (autoSource), course is the last
  // GPS course, compass the last reading { deg, at }. target is where the
  // shown reception's sender is; hudDir and floatDir what each surface drew.
  arrow: { source: 'device', course: null, compass: null, target: null, hudDir: null, floatDir: null },
  // The tick's plot-window rows, attributed: what the arrow's estimate reads.
  windowRows: [],
  filter: { ...DEFAULT_FILTER },
  // Resolved name per selected target id (lowercased) — for the chip label
  // when exactly one target is selected (#178).
  senderLabels: new Map(),
  // Startup splash (see splash.js) — hides once the first GPS fix lands.
  hasFix: false,
  // The gate's ✕ (#539): per-session, never persisted — the gate exists
  // because nothing is logged without a fix, so every cold start re-asks.
  splashDismissed: false,
  ncBannerClosed: false,
  bleError: false,
  // The splash status line for the ble-error state (#539): set from the
  // caught connect() rejection so the copy can name the cause.
  bleErrorMessage: null,
  // Which of the four connect phases the buttons render (#433). One field, so a
  // spontaneous drop cannot leave a label nobody rewrote. See connectstate.js.
  connectPhase: 'idle',
  gpsError: false,
  // Onboarding re-opened via the "?" button after the splash has been dismissed.
  showOnboarding: false,
  // Epoch ms of the most recent GPS fix, used to detect a stalled watch on
  // return from background (#198). Distinct from lastPacketAt (BLE receptions).
  lastGpsFixAt: null,
  // Epoch ms when the page last became hidden during an active session, or
  // null when visible / not connected (#199).
  hiddenAt: null,
  // Most recent captured rows, cached from drawOnce so the auto-ping tick
  // (its own timer, outside the render loop) can derive selected-repeater
  // status without re-querying IndexedDB (#232, #233).
  lastRows: [],
  // Auto-ping (#233): toggled by the Discover FAB. lastLat/lastLon track the
  // position at the last fire, for the movement half of the fire gate.
  // Deliberately NOT persisted, unlike the view and sound FABs (#539): Discover
  // transmits, so every session starts with it off and turning it on is an
  // explicit choice. Do not "fix" this with a localStorage key.
  // sentBytes: on-air size of each frame the last cycle sent (airtime.js);
  // what the next cycle's duty floor is computed from (#381).
  autoPing: { enabled: false, lastFireAt: null, lastLat: null, lastLon: null, timer: null, pendingPings: [], sentBytes: [] },
  // Trace-pings we sent and may still get an answer to (#481). The tag on the
  // reply is what names the target it came back from; tracetag.js holds the rule.
  tracePings: [],
  // Telemetry asks to selected companions (#553): the asks that may still be
  // answered (telemetryreq.js names the reply), the rotation cursor, and
  // whether a contact-path dance is in flight, since it holds the BLE link.
  telemetry: { asks: [], cursor: 0 },
  // Anonymous asks to selected repeaters (#552): when each was last asked and
  // for what, the asks whose reply may still arrive (by the tag the ack
  // carried), and the asks a RESPONSE on the RX log is named after.
  anon: { last: {}, pending: [], asks: [] },
  // One directed ask (telemetry or anonymous) at a time and one per cycle:
  // the companion keeps a single pending request tag (clearPendingReqs).
  directed: { busy: false, last: null },
  // Sweep state (#479): who we asked when, how many asks went unheard, and when
  // each node was last heard at all. sweep.js turns those three into "who next".
  sweep: { cursor: 0, attempts: new Map(), lastAskedAt: new Map(), heardAt: new Map() },
  // Companion battery (#281): polled periodically while connected, since it
  // doesn't arrive with each packet the way RSSI/SNR do.
  battery: { mv: null, timer: null, failures: 0 },
  // The noise-floor sampler (#410): the connection the samples belong to, the
  // last sample's time and place for the rhythm, and the misses in a row.
  noise: { session: null, last: null, failures: 0, busy: false, value: null, valueAt: null },
  // The noise layer on the map (#410): a setting, kept across launches, and
  // while it is on the samples it draws, which noiseTick appends to.
  noiseLayer: { on: loadNoiseLayer(), samples: null },
}

// ---------------------------------------------------------------------------
// DOM helpers
// ---------------------------------------------------------------------------

const el = (id) => document.getElementById(id)

// ---------------------------------------------------------------------------
// HUD
// ---------------------------------------------------------------------------

function updateHud(rec) {
  // Hero: RSSI, in its thermal tier colour — the same tier the map paints
  // this reception with, so the number and the dot speak one language and
  // the readout replaces the colour-bar legend the HUD used to carry (#539).
  // The number alone (#618): the float keeps the unit, the HUD has no room.
  // A slot without a value stays empty rather than holding a dash.
  const rssiEl = el('hud-rssi')
  const offset = effectivePlotOffset(getConfig() && getConfig().rssiCalibrationOffset, state.attenuatorDb)
  if (rec.rssi != null) {
    rssiEl.textContent = String(rec.rssi)
    rssiEl.style.color = getComputedStyle(document.documentElement).getPropertyValue(tierColorVar(rssiTier(rec.rssi, offset))).trim()
  } else {
    rssiEl.textContent = ''
    rssiEl.style.color = ''
  }
  // The arrow wears the number's colour (#660).
  el('hud-dir').style.color = rssiEl.style.color

  // Secondary: SNR (small muted)
  el('hud-snr').textContent = rec.snr != null ? 'SNR ' + rec.snr.toFixed(1) + ' dB' : ''

  // Who we heard it from: the origin, or "via <repeater>" for a relayed hop.
  paintSender(senderReadout(rec))

  // Thermal bar marker — continuous position from RSSI (calibration +
  // attenuator). The bar itself only shows during the splash gate (#539).
  const pct = rssiToPct(rec.rssi, offset)
  el('hud-bar-marker').style.left = pct + '%'
}

// paintSender draws the sender line from senderReadout's parts (#618): "via "
// and the guess mark in a muted span, the name in the text colour, or the
// note alone, muted. textContent only: the name comes from a registry.
function paintSender(who) {
  const senderEl = el('hud-sender')
  senderEl.replaceChildren()
  if (who.prefix) {
    const via = document.createElement('span')
    via.className = 'hud-via'
    via.textContent = who.prefix
    senderEl.append(via)
  }
  senderEl.append(document.createTextNode(who.note || who.name))
  senderEl.classList.toggle('empty', !!who.note)
}

// showOnHud puts one reception on the readout: the numbers, the sender and
// the "since" all come from it, so the HUD never shows two receptions at once.
// Which reception: the one on the ticker's playhead (#453). The ticker calls
// this through onActiveChange when the playhead moves (a tap, a scrub, a
// stand flip), the capture path calls it for a reception that passes the
// filter (which also makes the ticker follow again), and syncHudToPlayhead
// redraws it from the tick's enriched row when the same reception reads
// differently, which is how a name that resolved later reaches the HUD.
function showOnHud(rec, at) {
  state.hudRec = rec
  state.hudAt = at
  updateHud(rec)
  // Written here as well as on the tick, so the row never shows a new
  // reception next to the previous one's age for up to a second.
  el('hud-since').textContent = sinceLabel(Date.now(), at)
  renderHudTools()
  updateArrowTarget()
  drawFloat()
}

// updateArrowTarget works out where the shown reception's sender is (#660):
// on a new reception, and on every tick, when the rows, their attribution or
// the registry may have moved it.
function updateArrowTarget() {
  state.arrow.target = arrowTarget(state.hudRec, { index: state.attrIndex, rows: state.windowRows })
  refreshArrow()
}

// refreshArrow turns the target into an arrow against the heading and the fix,
// and repaints what changed: the HUD from a 1 degree turn, the float readout,
// which redraws its whole canvas, from 5 degrees. It runs on every fix, every
// compass reading and every tick, so an arrow whose heading or fix went stale
// is gone within a second.
function refreshArrow() {
  const now = Date.now()
  const a = state.arrow
  const dir = arrowFor({ target: a.target, fix: state.gps.latest(), lastFixAt: state.lastGpsFixAt, heading: headingFor({ ...a, now }), now })
  if (arrowChanged(a.hudDir, dir, 1)) {
    a.hudDir = dir
    const box = el('hud-dir')
    box.hidden = !dir
    if (dir) {
      box.classList.toggle('estimate', dir.kind === 'estimate')
      box.firstElementChild.style.transform = `rotate(${dir.angle.toFixed(1)}deg)`
    }
  }
  if (arrowChanged(a.floatDir, dir, 5)) {
    a.floatDir = dir
    drawFloat()
  }
}

// The arrow's compass (#660), apart from the map's heading mode: that listener
// comes and goes with the compass button, this one stays. It only stores the
// reading. iOS hands orientation out only after a permission prompt, which the
// arrow never raises: there it listens once the compass button got a yes.
let arrowCompassOn = false
function listenCompassForArrow() {
  if (arrowCompassOn) return
  arrowCompassOn = true
  window.addEventListener(ORIENTATION_EVENT, (e) => {
    const deg = compassHeading(e)
    if (deg == null) return
    state.arrow.compass = { deg, at: Date.now() }
    refreshArrow()
  })
}

// syncHudToPlayhead, from the tick after the ticker has rendered: the row on
// the playhead is fresh from IndexedDB and enriched, so when it reads
// differently from what the HUD shows (a name landed, #453) the HUD is redrawn
// from it. Same reception, same age, new sender line.
function syncHudToPlayhead() {
  const rec = state.rxLog ? state.rxLog.active() : null
  if (!rec || sameReadout(state.hudRec, rec)) return
  const at = Date.parse(rec.rx_at)
  showOnHud(rec, Number.isNaN(at) ? state.hudAt : at)
}

// floatModelNow is what the float readout shows right now: the HUD's
// reception, which is the ticker's playhead (#453): scrubbing the ticker
// moves it, and the HUD moves with it. The hidden count only means something
// while the ticker follows; a scrubbed playhead is a choice, not something
// the filter kept off.
function floatModelNow() {
  const following = !state.rxLog || state.rxLog.following()
  const at = state.hudAt
  return floatModel({
    rec: state.hudRec,
    sinceText: sinceLabel(Date.now(), at == null || Number.isNaN(at) ? null : at),
    mode: state.rxMode,
    hidden: following ? state.hudHidden : 0,
    ble: state.connected,
    mqtt: mqttDotState() !== 'off',
    offsetDb: effectivePlotOffset(getConfig() && getConfig().rssiCalibrationOffset, state.attenuatorDb),
    dir: state.arrow.floatDir,
  })
}

// drawFloat repaints the float readout when it is out.
function drawFloat() {
  if (!state.float || !state.float.isOpen()) return
  state.float.draw(floatModelNow())
}

// initFloatReadout builds the float readout where the browser can and wires
// its button. A browser without the pieces never shows the button. The window
// has no buttons of the app's own (#716): desktop Chrome shows one for every
// Media Session action a page handles, and on Android the previous/next of
// #555 did not appear.
function initFloatReadout() {
  const btn = el('hud-float')
  if (!floatSupported(window)) { btn.hidden = true; return }
  state.float = createFloatReadout({
    canvas: el('float-canvas'),
    video: el('float-video'),
    // Read from the canvas, which carries data-theme="dark" (#615).
    colors: (v) => getComputedStyle(el('float-canvas')).getPropertyValue(v).trim(),
    onChange: (open) => {
      btn.classList.toggle('active', open)
      btn.setAttribute('aria-pressed', String(open))
      if (open) drawFloat()
    },
    // Android: fullscreen first, so the page stays visible and capturing (#669).
    fullscreenFirst: fullscreenFirst(navigator),
  })
  btn.hidden = !state.float.supported
  // The reading goes in with the tap: the window opens on the canvas's
  // current frame, and nothing draws there while the readout is in (#616).
  btn.addEventListener('click', () => { if (state.float.isOpen()) state.float.close(); else state.float.open(floatModelNow()) })
}

// setRxMode flips the filtered/all stand for the ticker and the HUD together
// (#555). The ticker rebuilds its list and follows again, which puts its
// newest row on the playhead; the HUD is that playhead (#453), so it moves
// through onActiveChange. Flipping to all thus shows the last capture at once
// if the filter had kept it off; flipping back shows the newest match.
function setRxMode(mode) {
  if (mode === state.rxMode) return
  state.rxMode = mode
  state.hudHidden = 0
  if (state.rxLog) state.rxLog.setMode(mode)
  renderHudTools(); drawFloat()
  // The map follows the stand as well (#646), and waiting for the next tick
  // would leave the list and the map disagreeing for up to a second right
  // after the press that is supposed to change both.
  drawOnce()
}

// The window the card last offered to widen to (#646), remembered because the
// offer is made while the rows are in hand and taken later, on a tap. null is
// All time, the step past the shared preset list.
let widenTo = null

// windowLabel names a window for the card's offer. Lowercased because it lands
// mid-sentence ("show 3 hours"), where the select's own capitalisation reads
// as a heading rather than a step.
function windowLabel(ms) {
  if (ms == null) return 'all time'
  const w = TIME_WINDOWS.find((t) => windowMsOf(t.token) === ms)
  return w ? w.label.toLowerCase() : 'all time'
}

// applyWindowMs is the one way the plot window changes (#646). The filter
// sheet's select and the card's offer both land here, so the state, the
// select and the redraw cannot drift apart. The map keeps no window of its
// own since #648 dropped the age fade: it draws the rows this window hands it.
function applyWindowMs(ms) {
  state.filter.windowMs = ms
  const sel = el('fs-window')
  if (sel) sel.value = String(ms ?? 0)
  const row = el('fs-row-window')
  if (row) row.classList.toggle('active', ms !== DEFAULT_FILTER.windowMs)
  refreshFilterState()
  drawOnce()
}

// renderHudTools writes the toggle and the three quick actions from state.
// Called on every HUD change, on every filter/selection/ignore change, and on
// a stand flip; cheap enough that it never needs to know which one it was.
function renderHudTools() {
  const tools = el('hud-tools')
  if (!tools) return
  const t = hudToggleText(state.rxMode, state.hudHidden)
  const modeBtn = el('hud-mode')
  el('hud-mode-label').textContent = t.label
  // An attribute, not the property: hidden does nothing on an SVG, so the eye
  // never showed.
  modeBtn.querySelector('.hud-eye').toggleAttribute('hidden', !t.eye)
  modeBtn.classList.toggle('all', state.rxMode === 'all')
  modeBtn.setAttribute('aria-label', t.aria)
  if (t.title) modeBtn.title = t.title; else modeBtn.removeAttribute('title')
  const a = hudActions(state.hudRec, { selected: selectedSet(), ignored: state.ignore })
  for (const [id, act] of [['hud-target', a.target], ['hud-add', a.add], ['hud-ignore', a.ignore]]) {
    const b = el(id)
    b.disabled = !act.enabled
    b.classList.toggle('active', act.active)
    b.textContent = act.label
    b.setAttribute('aria-pressed', String(act.active))
  }
}

// wireHudTools connects the four buttons. The actions dispatch the same events
// the map popup and the target sheet use, so selection and ignore have one
// code path; the stand toggle is the ticker's, flipped from here.
function wireHudTools() {
  el('hud-mode').addEventListener('click', () => setRxMode(nextRxMode(state.rxMode)))
  // The label is the name the HUD shows (#661); the target chip still takes
  // the node's row first (rememberTargetName).
  const detail = (extra) => {
    const r = state.hudRec
    return { id: r.sender_id, label: displayName(r), ...extra }
  }
  el('hud-target').addEventListener('click', () => {
    if (state.hudRec) document.dispatchEvent(new CustomEvent('hunt:isolate-sender', { detail: detail({}) }))
  })
  el('hud-add').addEventListener('click', () => {
    if (state.hudRec) document.dispatchEvent(new CustomEvent('hunt:isolate-sender', { detail: detail({ toggle: true }) }))
  })
  el('hud-ignore').addEventListener('click', () => {
    if (state.hudRec) document.dispatchEvent(new CustomEvent('hunt:ignore-sender', { detail: { id: state.hudRec.sender_id } }))
  })
}

// Every broker the sheet lists (#554): the site's from config.json, then the
// hunter's own.
function allBrokers() {
  const cfg = getConfig()
  return mergeBrokers((cfg && cfg.brokers) || [], state.brokerPrefs)
}

// The brokers every reception goes to: the ones that are on.
// A broker that clashes with a site broker's host stays off the wire
// (liveBrokers); its row says so.
function brokerList() {
  return liveBrokers(allBrokers()).filter((b) => b.enabled)
}

// The connections behind those rows (#704): one per stream of a broker that
// has streams, the broker itself otherwise. What is per connection (the
// socket, the watermark, the companion token) keys on these ids; a row and
// its switch stay the broker's.
function allLegs() {
  return liveBrokers(allBrokers()).flatMap(legsOf)
}

function legList() {
  return brokerList().flatMap(legsOf)
}

// A row's status, folded over its connections (#704).
async function brokerStatusOf(id) {
  const broker = allBrokers().find((b) => b.id === id)
  const stats = []
  for (const leg of broker ? legsOf(broker) : [{ id }]) stats.push(await legStatusOf(leg.id))
  return foldLegs(stats)
}

async function legStatusOf(id) {
  let queued = 0
  try { queued = await state.queue.unpublishedCount(id) } catch (_) { queued = 0 }
  return { connected: brokerConnected(id), queued, needsCompanion: state.needsCompanion.has(id), signRefused: state.signRefused.has(id) }
}

// What to sign in with. A password broker has its two fields. A broker the
// companion signs in to needs a token for this companion and this host: the
// stored one while it has time left, otherwise a fresh signature -- which takes
// the radio, connected and the same one the receptions belong to. null means
// not now.
// companionSign returns the connected radio's sign function, or null when no
// radio is connected.
function companionSign() {
  if (!state.connected || !state.transport) return null
  if (!state.signer || state.signer.transport !== state.transport) {
    state.signer = { transport: state.transport, sign: createSigner(state.transport) }
  }
  return state.signer.sign
}

async function brokerCredentials(broker, owner) {
  if (broker.auth !== 'companion') return { username: broker.username, password: broker.password }
  const audience = brokerAudience(broker.url)
  const nowSec = Math.floor(Date.now() / 1000)
  const stored = state.brokerTokens[broker.id]
  if (tokenUsable(stored, { pubkeyHex: owner, audience, nowSec })) return { username: brokerUsername(owner), password: stored }
  if (state.rxPubkey !== owner) return null
  const sign = companionSign()
  if (!sign) return null
  const token = await buildBrokerToken({ pubkeyHex: owner, audience, nowSec, sign })
  state.brokerTokens = { ...state.brokerTokens, [broker.id]: token }
  saveBrokerTokens(state.brokerTokens)
  return { username: brokerUsername(owner), password: token }
}

function setBrokerPrefs(prefs) {
  state.brokerPrefs = prefs
  saveBrokerPrefs(prefs)
}

// Off stops the sending at once rather than on the next drain tick, and it
// is a pause: on again drains from where the broker stopped, so a weekend
// captured with the switch off still reaches the map (Kasper, 2026-09-23).
// The backlog leaves once the switch is on, which is the hunter's decision,
// made when they flip it.
async function toggleBroker(id, enabled) {
  const off = state.brokerPrefs.off.filter((x) => x !== id)
  if (!enabled) off.push(id)
  setBrokerPrefs({ ...state.brokerPrefs, off })
  await ensureMqtt()
  setMqttDot()
}

// Connect first, store second: a broker that does not answer is never saved.
async function saveBroker(form, editingId) {
  const taken = allBrokers().map((b) => b.id).filter((x) => x !== editingId)
  const takenHosts = allLegs().filter((l) => l.source === 'site').map((l) => hostOf(l.url))
  const v = validateBroker(form, taken, { securePage: location.protocol === 'https:', takenHosts })
  if (!v.ok) return v
  let creds = null
  try { creds = await brokerCredentials(v.broker, state.rxPubkey) } catch (e) {
    return { ok: false, errors: { url: `Your companion could not sign in (${e.message}).` } }
  }
  if (!creds) return { ok: false, errors: { url: 'Connect your companion first: it signs you in to this broker.' } }
  // The live session goes first: the probe signs in with the same client id
  // (the companion's key, which the broker's ACL binds topics to), and a
  // second session under one id kicks the first. ensureMqtt rebuilds it below,
  // or on the next drain tick if the probe fails.
  if (editingId) dropPublisher(editingId)
  const probe = await probeBroker(new Publisher({
    url: v.broker.url, username: creds.username, password: creds.password,
    clientId: state.rxPubkey || 'mesh-hunter-' + Math.random().toString(16).slice(2, 10),
  }))
  if (!probe.ok) return { ok: false, errors: { url: `Could not connect (${probe.reason}). Check the address and the sign-in.` } }
  const added = state.brokerPrefs.added.filter((b) => b.id !== v.broker.id)
  added.push(v.broker)
  setBrokerPrefs({ ...state.brokerPrefs, added })
  if (!editingId) { try { await state.queue.startAtHead(v.broker.id) } catch (_) { /* starts at 0 */ } }
  await ensureMqtt()
  return { ok: true, errors: {} }
}

async function removeBroker(id) {
  setBrokerPrefs({
    added: state.brokerPrefs.added.filter((b) => b.id !== id),
    off: state.brokerPrefs.off.filter((x) => x !== id),
  })
  dropPublisher(id)
  try { await state.queue.forgetBroker(id) } catch (_) { /* a stale watermark only matters if it is added again */ }
  setMqttDot()
}

function dropPublisher(id) {
  const entry = state.publishers.get(id)
  if (!entry) return
  entry.publisher.end()
  state.publishers.delete(id)
}

function brokerConnected(id) {
  const entry = state.publishers.get(id)
  return Boolean(entry && entry.publisher.connected())
}

function mqttDotState() {
  return dotState(legList().map((l) => brokerConnected(l.id)))
}

// One dot for several brokers: lit when all are up, amber when one is missing.
function setMqttDot() {
  const s = mqttDotState()
  setDot('dot-mqtt', s !== 'off')
  el('dot-mqtt').classList.toggle('low', s === 'partial')
}

function setDot(id, on) {
  const d = el(id)
  if (on) d.classList.add('on')
  else d.classList.remove('on')
  // `.low` is declared after `.on` and is equally specific, so it kept the dot
  // coloured after the link dropped — a lit dot reading as "connected" to a
  // driver glancing down. Clearing it here rather than at the call site means
  // no future caller can reintroduce it (#281).
  if (!on) d.classList.remove('low')
  // The float readout carries the same two dots.
  drawFloat()
}

// Companion battery (#281): the reading itself lives in Settings → Connection
// (raw voltage primary — no chemistry assumptions — with a rough Li-ion % hint),
// while a low battery rides the BLE status dot so it's catchable at a glance
// while driving.
// Receptions captured but not yet on the map. Read on the render tick, which
// is why queue.unpublishedCount() counts rather than reading rows: on the night
// this exists for the backlog reached three thousand.
async function renderBacklog() {
  const elx = el('hud-backlog')
  if (!elx) return
  let pending = 0
  // "Not on the map yet" is about the broker that feeds the map: the first one,
  // the site's own (#554). What another broker is owed is in the Status tab.
  const own = legList()[0]
  if (!own) return
  try { pending = await state.queue.unpublishedCount(own.id) } catch (_) { return }
  const s = backlogState(pending, { connected: brokerConnected(own.id) })
  elx.hidden = !s.show
  elx.textContent = s.text
  for (const lvl of ['warn', 'alarm']) elx.classList.toggle(`hud-backlog-${lvl}`, s.show && s.level === lvl)
}

function renderBattery() {
  const mv = state.battery.mv
  const row = el('ss-conn-battery')
  if (row) {
    const pct = mvToPercent(mv)
    // No percentage for a multi-cell pack: its endpoints are a firmware build
    // flag we cannot read over the wire, so volts is the only honest readout.
    row.textContent = !Number.isFinite(mv) ? '—'
      : pct === null ? `${(mv / 1000).toFixed(2)}V`
      : `${(mv / 1000).toFixed(2)}V (~${pct}%)`
    row.classList.toggle('ss-conn-low', isLowBattery(mv))
  }
  const dot = el('dot-ble')
  if (dot) dot.classList.toggle('low', state.connected && isLowBattery(mv))
}

const BATTERY_POLL_MS = 60000

// CMD_GET_STATS is v8+ firmware, and a companion that predates it (or has no
// stats handler at all) never answers — so every 60s poll would leave a 6s
// dangling promise for the whole session, silently. Give up after three
// consecutive misses rather than gating on fwVer: requestDeviceInfo has no
// caller today, so a version gate would mean an extra connect round-trip, and
// it would still not cover a v8+ board whose stats handler is absent.
const BATTERY_POLL_FAILURES_BEFORE_GIVING_UP = 3

function pollBattery() {
  if (!state.connected || !state.transport) return
  requestStatsCore(state.transport)
    .then((info) => {
      state.battery.failures = 0
      state.battery.mv = info.batteryMv
      renderBattery()
    })
    .catch(() => {
      // A transient BLE hiccup is retried; a companion that never answers is
      // not asked again until the next connect.
      state.battery.failures = (state.battery.failures || 0) + 1
      if (state.battery.failures >= BATTERY_POLL_FAILURES_BEFORE_GIVING_UP) stopBatteryPoll()
    })
}

function startBatteryPoll() {
  if (state.battery.timer) return
  state.battery.timer = setInterval(pollBattery, BATTERY_POLL_MS)
  pollBattery()
}

function stopBatteryPoll() {
  if (state.battery.timer) { clearInterval(state.battery.timer); state.battery.timer = null }
  state.battery.mv = null
  state.battery.failures = 0
  renderBattery()
}

// Light the filter pill's badge when the view is narrowed — either the filter
// differs from the default or the ignore-list (also a display filter) is
// non-empty. Called wherever state.filter or state.ignore changes.
// The pill says THAT and HOW MUCH is narrowed; the sheet says what (#564). The
// map has carried a count since #539 and the app carried nothing, so a filter
// left on was invisible until you opened the sheet.
function refreshFilterState() {
  const n = activeFilterCount({
    directOnly: state.filter.directOnly,
    types: state.filter.types,
    idClasses: state.filter.idClasses,
    plotWindow: state.filter.windowMs !== DEFAULT_FILTER.windowMs,
  })
  el('filter-pill').classList.toggle('active', isFilterActive(activeFilter()) || state.ignore.size > 0)
  const badge = el('filter-pill-count')
  if (badge) { badge.hidden = n === 0; badge.textContent = String(n) }
  const head = el('fs-count')
  if (head) { head.hidden = n === 0; head.textContent = n === 1 ? '1 filter' : `${n} filters` }
  const clear = el('fs-clear')
  if (clear) clear.textContent = n === 0 ? 'Clear filters' : `Clear ${n} filter${n === 1 ? '' : 's'}`
  // A new filter means "since this reception" counts against a filter that
  // no longer exists; the buttons also reflect the selection and ignore list.
  state.hudHidden = 0
  renderHudTools()
}

// Reflect the topbar popovers' open state on their triggers (aria-expanded
// drives the filter caret rotation + a11y). Called from the document click
// handler, which fires after every open/close path since all are click-driven.
function syncPopoverTriggers() {
  el('filter-pill').setAttribute('aria-expanded', String(!el('filter-sheet').hidden))
  el('target-chip').setAttribute('aria-expanded', String(!el('target-sheet').hidden))
}

// Tint the menu button for the attenuator and put the news dot on it for
// unread notes or a newer build (#421, #635). Call wherever
// state.attenuatorDb, state.unseenChangelog or state.updateAvailable changes.
function refreshSettingsIndicator() {
  // Two signals since #635, variant B: the tint for the attenuator, the dot
  // for news (unread notes or a newer build).
  const btn = el('settings-btn')
  btn.classList.toggle('active', isSettingsActive(state))
  btn.classList.toggle('news', hasNews(state))
  btn.setAttribute('aria-label', settingsButtonLabel(state))
}

// Ticker state (#539, resized in #560). The card can be put away with its ✕,
// collapsed to three lanes with its chevron, or left full; the topbar list
// button brings a hidden one back and lights accent while traffic arrives
// unseen. All three live in one stored value, because they are one question:
// how much of the ticker is on screen. Persisted like the view and sound FABs;
// Discover is the deliberate exception (see state.autoPing).
function loadTickerState() {
  try { return tickerState(localStorage.getItem('core-hunter-ticker')) } catch (_) { return tickerState(null) }
}

// Closing travels towards the button that brings it back (#560): the card
// vanishing on the spot left nothing connecting it to a control in the top
// bar. Measured per close rather than assumed, because #ticker-btn is only
// laid out once it is un-hidden, and the card's own position depends on the
// viewport.
function playTickerExit(done) {
  const card = el('rx-log')
  const btn = el('ticker-btn')
  const from = card.getBoundingClientRect()
  btn.hidden = false
  const to = btn.getBoundingClientRect()
  if (!from.width || !to.width) { done(); return }
  card.style.setProperty('--rx-exit-x', Math.round((to.left + to.width / 2) - (from.left + from.width / 2)) + 'px')
  card.style.setProperty('--rx-exit-y', Math.round((to.top + to.height / 2) - (from.top + from.height / 2)) + 'px')
  let settled = false
  const finish = () => {
    if (settled) return
    settled = true
    card.classList.remove('rx-leaving')
    card.style.removeProperty('--rx-exit-x')
    card.style.removeProperty('--rx-exit-y')
    done()
  }
  // transitionend can be missed (a background tab never runs the transition,
  // and prefers-reduced-motion swaps which property animates), so the timer is
  // the one that guarantees the card is actually hidden.
  card.addEventListener('transitionend', finish, { once: true })
  setTimeout(finish, 400)
  // Added straight away rather than inside requestAnimationFrame: the card has
  // been on screen, so its from-state is already committed, and a hidden tab
  // never runs rAF at all (the trap behind #539's walkthrough measurements).
  card.classList.add('rx-leaving')
}

function setTickerVisible(v, { animate = false } = {}) {
  state.tickerVisible = v
  const apply = () => {
    el('rx-log').hidden = !v
    el('ticker-btn').hidden = v
    if (v) el('ticker-btn').classList.remove('active')
  }
  if (!v && animate) playTickerExit(apply)
  else apply()
  saveTickerState()
}

function setTickerCollapse(level) {
  state.tickerCollapse = level
  if (state.rxLog) state.rxLog.setCollapse(level)
  saveTickerState()
}

function saveTickerState() {
  const stored = tickerStored({ visible: state.tickerVisible, collapse: state.tickerCollapse })
  try { localStorage.setItem('core-hunter-ticker', stored) } catch (_) {}
}
function noteTickerTraffic() {
  if (el('rx-log').hidden) el('ticker-btn').classList.add('active')
}

// Populates the static onboarding copy (name, basics, callouts, disclaimer)
// from splash.js. Called once at startup, before the splash is first shown.
function initSplashContent() {
  el('splash-name').textContent = APP_NAME
  // The one-sentence form; the full AGENTS.md wording stays in About. Static
  // module copy, injected as HTML for the <em> on "you".
  el('splash-disclaimer').innerHTML = SPLASH_DISCLAIMER_SHORT
  el('co-controls').textContent = SPLASH_CALLOUTS.controls
  el('co-menu').textContent = SPLASH_CALLOUTS.menu
  el('co-fabs').textContent = SPLASH_CALLOUTS.fabs
  for (const m of COACH_MARKS) el(m.id).innerHTML = m.html
  // Same three strings as the callouts, for the tour's short-screen fallback.
  el('splash-callout-list').replaceChildren(
    ...Object.values(SPLASH_CALLOUTS).map((c) => { const li = document.createElement('li'); li.textContent = c; return li })
  )
}

// Paused-capture banner (#199) — a brief glance shown after returning from a
// backgrounded gap long enough to matter (see shouldShowPausedBanner).
const PAUSED_BANNER_MS = 4000
let pausedBannerTimer = null
function showPausedBanner(hiddenForLabel) {
  showBannerText(`Capture paused ${hiddenForLabel} (backgrounded)`)
}

function showBannerText(text) {
  const box = el('bg-paused-banner')
  box.textContent = text
  box.hidden = false
  if (pausedBannerTimer) clearTimeout(pausedBannerTimer)
  pausedBannerTimer = setTimeout(() => { box.hidden = true; pausedBannerTimer = null }, PAUSED_BANNER_MS)
}

// Poor-GPS notice (#274) — reuses the paused banner, since "capture is not
// happening right now, and here is why" is exactly what that banner says.
let lastPoorFixNoticeAt = null
function noticePoorFix(fix) {
  const now = Date.now()
  if (!shouldNoticePoorFix(lastPoorFixNoticeAt, now)) return
  lastPoorFixNoticeAt = now
  showBannerText(`Capture paused — GPS fix ${accuracyLabel(fix)} (needs ≤${GPS_MAX_ACC_M} m)`)
}

// One-time first-connect hint (#199): screen-off/background pauses capture,
// so keep the screen on and the app foregrounded. Dismissible; never shown
// again once acknowledged.
const BG_HINT_SEEN_KEY = 'core-hunter-bg-hint-seen'
function maybeShowBgHint() {
  try { if (localStorage.getItem(BG_HINT_SEEN_KEY)) return } catch (_) { return }
  el('bg-hint').hidden = false
}
function dismissBgHint() {
  el('bg-hint').hidden = true
  try { localStorage.setItem(BG_HINT_SEEN_KEY, '1') } catch (_) {}
}

// The current splashState input, in one place so the gate, the banner and
// the retry button cannot disagree about what state they are in.
function splashArgs(overrides) {
  return {
    hasFix: state.hasFix, connected: state.connected,
    bleError: state.bleError, gpsError: state.gpsError,
    dismissed: state.splashDismissed, ...overrides,
  }
}

// Where receptions go (#704), on the splash and in About: every broker that
// is on, by name, from config.json and the hunter's own list.
function renderSharedWith() {
  const text = sharedWith(brokerList().map((b) => b.name))
  for (const id of ['splash-shared', 'ss-about-shared']) {
    const e = el(id)
    if (e && e.textContent !== text) e.textContent = text
  }
}

// Splash gate (#539): the connect block IS the splash — brand band, two
// status rows (Bluetooth, GPS), the ways forward, one-sentence disclaimer.
// Shown until the first GPS fix (per splashState) or the ✕; re-openable
// afterwards as the spotlight tour via the "?" button (state.showOnboarding).
// Call wherever hasFix/connected/bleError/gpsError/showOnboarding changes.
//
// Two different overlays share the element. The cold-start GATE dims
// everything but the menu (body.splash-gate — Settings is where you register,
// the one act that already makes sense; everything else is inert and Discover
// transmits) and shows three coach marks. The reopened TOUR keeps the old
// spotlight behaviour unchanged (body.onboarding): every control lifted and
// ringed, the three callouts placed beside them.
function refreshSplash() {
  renderSharedWith()
  const s = splashState(splashArgs())
  const reopened = state.showOnboarding && s === 'hidden'
  const visible = s !== 'hidden' || reopened
  el('splash').hidden = !visible
  document.body.classList.toggle('onboarding', reopened)
  document.body.classList.toggle('splash-gate', visible && !reopened)
  el('splash-close').hidden = !reopened
  el('splash-x').hidden = reopened
  // The tour is brand + callouts, not a status readout: its splashState is
  // 'hidden', so the rows would otherwise render the intro's grey pair while
  // connected.
  el('splash-rows').hidden = reopened
  renderSplashRows(s)
  // The ways forward belong to step 1 only: connected means you are in the
  // process (the browser's BLE chooser was the step in between), so the
  // in-progress states offer nothing but the ✕ — and retry on an error.
  const step1 = !reopened && (s === 'intro' || s === 'ble-error')
  el('splash-ctas').hidden = !step1
  // "Open in Chrome or Bluefy" is detected, not told (#539): without Web
  // Bluetooth the connect button is a dead end, so the message takes its
  // place as the main line and the two external links remain.
  const noBle = typeof navigator !== 'undefined' && !navigator.bluetooth
  el('connect-btn').hidden = noBle || s === 'ble-error'
  el('splash-noble').hidden = !(step1 && noBle)
  if (step1 && noBle) el('splash-noble').textContent = 'This browser cannot pair a radio. Open Mesh-Hunter in Chrome, or Bluefy on iOS.'
  el('splash-status').textContent = reopened ? ''
    : s === 'ble-error' ? (state.bleErrorMessage || SPLASH_ERRORS[s])
    : s === 'gps-error' ? SPLASH_ERRORS[s]
    : ''
  const retry = el('splash-retry')
  retry.hidden = reopened || (s !== 'gps-error' && s !== 'ble-error')
  retry.textContent = s === 'gps-error' ? 'Retry location' : 'Connect (retry)'
  // Only the reopened (post-connect "?") tour can be dismissed by tapping
  // outside the highlights (#216) — the pre-fix gate has its own ✕.
  state.splashDismissible = reopened
  // The tour's three callouts are managed by positionCallouts; during the
  // gate they must not linger from a previous tour.
  if (reopened) positionCallouts()
  else for (const id of ['co-controls', 'co-menu', 'co-fabs']) { const c = el(id); if (c) c.hidden = true }
  const gate = visible && !reopened
  // The colour-bar legend belongs to the gate alone (#539): it introduces
  // hot = strong = close while you wait, and leaves with the splash. The
  // tier colour lives on in the HUD's RSSI readout.
  el('hud-bar').hidden = !gate
  el('hud-bar-labels').hidden = !gate
  el('hud-tools').hidden = gate
  for (const m of COACH_MARKS) {
    el(m.id).hidden = !gate
    el(m.id + '-ring').hidden = !gate
    el(m.id + '-lead').hidden = !gate
  }
  if (gate) positionCoachMarks()
  refreshNoCaptureBanner()
}

// Renders splashRows' model. Rows are a fixed 38px (CSS) so the top-anchored
// panel does not jump when a spinner or an SF value appears.
function renderSplashRows(s) {
  const rows = splashRows(s, { name: state.name, sf: state.sf })
  el('splash-rows').replaceChildren(...rows.map((r) => {
    const row = document.createElement('div'); row.className = 'splash-srow'
    const key = document.createElement('span'); key.className = 'splash-skey'; key.textContent = r.key
    row.appendChild(key)
    if (r.spin) { const sp = document.createElement('span'); sp.className = 'splash-spin'; row.appendChild(sp) }
    else {
      const dot = document.createElement('i')
      dot.className = 'splash-dot' + (r.dot === 'on' ? ' on' : r.dot === 'err' ? ' err' : '')
      row.appendChild(dot)
    }
    const tx = document.createElement('span')
    tx.className = 'splash-stext' + (r.dot === 'on' ? '' : ' muted')
    tx.textContent = r.text
    row.appendChild(tx)
    if (r.extra) { const ex = document.createElement('span'); ex.className = 'splash-sextra'; ex.textContent = r.extra; row.appendChild(ex) }
    return row
  }))
}

// The gate's three coach marks (#539/#384): ring just under the target, a
// thin leader line down, the box against the near edge. All three anchors
// hang from the top of the screen except the rail one, which points at the
// bottom-most FAB and reads downward the same way — the rail stays visible
// through the scrim, because an arrow at nothing is not an arrow.
function positionCoachMarks() {
  const pad = 14
  for (const m of COACH_MARKS) {
    const target = el(m.anchor), box = el(m.id), ring = el(m.id + '-ring'), lead = el(m.id + '-lead')
    if (!target || !box) continue
    const r = target.getBoundingClientRect()
    const show = r.width > 0
    box.hidden = ring.hidden = lead.hidden = !show
    if (!show) continue
    if (m.side === 'left') {
      // Ring on the target's left edge, horizontal line, box to the left of
      // it — centred on the target where it fits, pushed under the panel's
      // bottom edge where it does not (the panel spans most of the width, so
      // a centred box would slide behind it).
      const cy = Math.round(r.top + r.height / 2)
      const ringLeft = Math.round(r.left - 13)
      ring.style.left = ringLeft + 'px'; ring.style.top = (cy - 5) + 'px'
      lead.style.left = (ringLeft - 22) + 'px'; lead.style.top = cy + 'px'
      lead.style.width = '22px'; lead.style.height = '1px'
      box.style.left = 'auto'
      box.style.right = (window.innerWidth - (ringLeft - 28)) + 'px'
      const h = box.getBoundingClientRect().height
      const panelRect = document.querySelector('.splash-panel').getBoundingClientRect()
      const top = Math.min(Math.max(cy - h / 2, panelRect.bottom + 8), window.innerHeight - h - 8)
      box.style.top = Math.round(top) + 'px'
      continue
    }
    const cx = Math.round(r.left + r.width / 2)
    const ringTop = Math.round(r.bottom + 4)
    ring.style.left = (cx - 5) + 'px'; ring.style.top = ringTop + 'px'
    lead.style.left = cx + 'px'; lead.style.top = (ringTop + 11) + 'px'
    lead.style.width = '1px'; lead.style.height = '22px'
    box.style.top = (ringTop + 35) + 'px'
    if (m.align === 'left') { box.style.left = pad + 'px'; box.style.right = 'auto' }
    else { box.style.right = pad + 'px'; box.style.left = 'auto' }
  }
}

// The one reminder left after the gate is dismissed pre-fix (#539 defect 4):
// hasFix and gpsError show nowhere else, and captures need a position.
function refreshNoCaptureBanner() {
  const pending = splashState(splashArgs({ dismissed: false })) !== 'hidden'
  const show = state.splashDismissed && pending && !state.ncBannerClosed
  el('no-capture-banner').hidden = !show
  if (show) el('nc-text').textContent = dismissBanner({ connected: state.connected })
}

// Anchors each onboarding callout to its real target element's current
// position (#216), instead of a hardcoded pixel offset, so placement stays
// correct across different screen sizes. Re-run on resize while visible.
function positionCallouts() {
  const viewport = { width: window.innerWidth, height: window.innerHeight }
  // The glass panel is centred and nearly full-width on a phone, so a callout
  // anchored beside a tall control stack lands behind it and its text is
  // unreadable — the FAB callout grew into exactly that when #nodepos-toggle
  // joined the group (#316, #371). The panel and every callout already placed
  // are blockers: without the second half the three boxes slide clear of the
  // panel and onto each other instead.
  const panel = document.querySelector('.splash-panel')
  const blockers = panel ? [panel.getBoundingClientRect()] : []
  const place = (id, targetRect, opts) => {
    const callout = el(id)
    if (!callout) return true
    // Un-hide before measuring: a `hidden` callout measures 0x0, so the pass
    // after a fallback would see nothing overlapping and turn the spotlight back
    // on, then off again next pass. Re-hidden below in the same pass.
    callout.hidden = false
    const size = callout.getBoundingClientRect()
    const anchored = calloutPosition(targetRect, viewport, size, opts)
    const box = { ...anchored, width: size.width, height: size.height }
    const { top, left } = avoidOverlap(box, blockers, viewport)
    const placed = { top, left, width: size.width, height: size.height }
    callout.style.top = `${top}px`
    callout.style.left = `${left}px`
    blockers.push(placed)
    return !overlapsAny(placed, blockers.slice(0, -1))
  }
  const controls = el('topbar-controls')
  const menuBtn = el('settings-btn')
  // The whole ringed FAB stack, so the callout is anchored beside all of it —
  // #nodepos-toggle was spotlit by the CSS but missing here, which put the box
  // below a button it was also highlighting (#316). SPLASH_FAB_IDS is the one
  // list; splash.test.js pins the CSS against it.
  const fabs = SPLASH_FAB_IDS.map(el).filter(Boolean)
  const fits = [
    controls && place('co-controls', controls.getBoundingClientRect(), { side: 'below', align: 'left' }),
    menuBtn && place('co-menu', menuBtn.getBoundingClientRect(), { side: 'below', align: 'right' }),
    fabs.length && place('co-fabs', unionRect(fabs.map((b) => b.getBoundingClientRect())), { side: 'left' }),
  ]
  // Below roughly 700px of height the panel fills the middle and there is no
  // free space left to slide a box into — measured at 360x640 and 375x667,
  // where all three ended up stacked at the bottom pointing at nothing. Rather
  // than guess a breakpoint, ask the placement: if a box could not be put
  // anywhere clear, the spotlight has no room and the copy goes in the panel.
  const spotlight = fits.every((ok) => ok !== false)
  for (const id of ['co-controls', 'co-menu', 'co-fabs']) {
    const callout = el(id)
    if (callout) callout.hidden = !spotlight
  }
  el('splash-callout-list').hidden = spotlight
}

// (Re-)starts the GPS watch, e.g. on connect or after the user retries
// location from the splash. Shared so both call sites update state the same way.
function startGpsWatch() {
  state.gps.start(onGpsFix, () => { state.gpsError = true; refreshSplash() })
}

function onGpsFix(fix) {
  state.lastGpsFixAt = Date.now()
  if (state.map) state.map.setPosition(fix.lat, fix.lon)
  if (!state.hasFix) { state.hasFix = true; refreshSplash() }
  // Heading mode picks its sensor from the speed (#403): compass while slow,
  // GPS course once driving. Only a live source is ever switched.
  if (orientedToTravel(compassState)) {
    const next = autoSource(compassState.source, fix.speed)
    if (next !== compassState.source) switchCompassSource(next)
  }
  if (compassState.source === 'course') applyCourseHeading(fix.heading, fix.speed)
  // The arrow's heading follows the speed the same way, on its own (#660).
  state.arrow.course = resolveCourseHeading(fix.heading, state.arrow.course, fix.speed)
  state.arrow.source = autoSource(state.arrow.source, fix.speed)
  refreshArrow()
}

// ---------------------------------------------------------------------------
// Hide / return-to-visible (#198, #199)
// ---------------------------------------------------------------------------
// Screen-off and backgrounding aren't preventable on the web (#144) — this is
// best-effort hardening: minimise the gap on return rather than eliminate it.
// The resume runs whenever a connected session was backgrounded (keyed on
// hiddenAt), including while BLE is mid-reconnect (state.connected false) — that
// drop-while-backgrounded case is the one this targets. See planResume.

function onVisibilityChange() {
  if (document.visibilityState === 'hidden') {
    if (state.connected) state.hiddenAt = Date.now()
    return
  }
  const hiddenAt = state.hiddenAt
  state.hiddenAt = null
  const now = Date.now()
  const plan = planResume({ hiddenAt, connected: state.connected, lastGpsFixAt: state.lastGpsFixAt, now })
  if (!plan.run) return

  // BLE dropped while backgrounded → its backoff setTimeout was throttled; wake
  // it so a reconnect is attempted now instead of waiting out the (up to 30s) delay.
  if (plan.nudgeReconnect && state.transport && state.transport.nudgeReconnect) state.transport.nudgeReconnect()
  if (plan.restartGps) { state.gps.stop(); startGpsWatch() }
  drawOnce()      // don't wait up to 1s for the next render tick
  drainOnce()     // don't wait up to 5s for the next drain tick
  if (plan.showBanner) showPausedBanner(sinceLabel(now, hiddenAt))
}

// ---------------------------------------------------------------------------
// Capture pipeline
// ---------------------------------------------------------------------------

async function processFrame(dv) {
  const frame = parseFrame(dv)
  if (!frame || frame.code !== PUSH_CODE_LOG_RX_DATA) return
  // A packet that does not decode is still a reception (#454): parseFrame read
  // its SNR and RSSI out of the 0x88 header before the decoder ever saw byte 3,
  // so the measurement is untouched by the decode failure. What is lost is
  // everything the packet says about itself, the type included — the decoder's
  // error paths return placeholders, not readings, so nothing on that object
  // may be copied onto the record. undecodableReception says so explicitly.
  let decoded = null
  try { decoded = decodePacket(bytesToHex(frame.raw)) } catch (e) { decoded = null }
  const decodedOk = !!(decoded && decoded.isValid)
  let cls = decodedOk ? classifyReception(decoded, channelNameFor) : undecodableReception()
  // A TRACE reply to a ping we sent is not anonymous traffic: we generated its
  // tag, so it names the node we asked (#481). Everything else stays as
  // classifyReception left it — a TRACE packet's path bytes are SNR values, not
  // ids, and overheard trace traffic is attributable to nobody.
  //
  // Only for a packet that decoded: an undecodable one has no payload to read a
  // tag off, and its fields are placeholders rather than readings (#454).
  if (decodedOk && cls.sender.id == null) {
    const target = matchTraceTarget(state.tracePings, traceTagOf(decoded), Date.now())
    // The same packet also carries how well that node heard us (#482) — its own
    // radio's reading of our ping, appended to the path before it forwarded.
    // Only kept for a reply we provoked: on an overheard trace those bytes
    // describe other nodes hearing each other.
    if (target) {
      cls = { ...cls, sender: { kind: 'trace_reply', id: target, label: null, role: null }, heardUsSnr: heardUsSnr(decoded) }
    }
  }
  // A companion's answer to our telemetry request is a RESPONSE datagram
  // carrying only the 1-byte source hash (#553). Like a trace reply, it is
  // named after the node we asked, while that ask is live and unambiguous;
  // the 0x8B push that follows settles the identity on six bytes.
  if (decodedOk && cls.packetType === 'Response' && cls.sender.kind === 'direct_hash') {
    const target = matchTelemetryTarget(state.telemetry.asks, cls.sender.id, Date.now())
    // A repeater's answer to an anonymous ask is the same kind of datagram
    // (#552), named the same way after the ask it answers. The two lists are
    // never both live for one node: a companion gets the one, a repeater the other.
    const anonTarget = target ? null : matchTelemetryTarget(state.anon.asks, cls.sender.id, Date.now())
    if (target) cls = { ...cls, sender: { kind: 'telemetry_reply', id: target, label: null, role: null } }
    else if (anonTarget) cls = { ...cls, sender: { kind: 'anon_reply', id: anonTarget, label: null, role: null } }
  }
  const fix = state.gps.latest()
  if (!shouldCapture(cls, fix)) {
    // The only reason left to refuse is the fix, and that is the one worth
    // telling the user about — silently dropping receptions during a drive is
    // indistinguishable from the app being broken (#274). A classification
    // always exists now, so the fix is the whole condition.
    if (fix) noticePoorFix(fix)
    return
  }

  // An Advert is the only packet whose identity is signed, and the only one
  // whose identity is rendered as a name and a self-reported position (#356).
  // Verify before it can name anything: an advert that does not verify is a
  // fabricated identity, and keeping that identity would put a forged name —
  // and a forged position — into the registry surfaces and the node estimates.
  //
  // The identity is refused, the reception is not (#454). The RSSI, the SNR
  // and the fix are ours and are perfectly good coverage; only the parts the
  // packet claims about itself are attacker-chosen, and stripIdentity removes
  // all of them. This used to drop the whole reception, on the grounds that
  // the pipeline never captured unattributable packets — which stopped being
  // true with #455.
  //
  // Note the limit: this stops an identity being invented, not replayed. A
  // genuine advert captured elsewhere and rebroadcast verifies exactly as this
  // one does — see docs/2026-08-15-hop-count-trust.md.
  if (carriesSignedIdentity(cls) && !(await verifyAdvertSignature(bytesToHex(frame.raw)))) {
    // Logged, not silent: this is the one place the app can see either a
    // forgery or a packet corrupted in flight. It also covers the case where
    // verification threw rather than failed — verifyAdvertSignature fails
    // closed for both, and after the strip that costs an identity rather than
    // every advert the radio hears.
    console.warn('advert signature did not verify, identity refused:', cls.sender.id)
    cls = stripIdentity(cls)
  }

  const rec = buildRecord(frame, cls, fix, new Date().toISOString(), state.rxPubkey, radioString(state.radio))
  rec._text = cls.text // local-only, for the popup; stripped before publish
  // Sound every capture, regardless of the active filter (#468): you heard the
  // transmission, and narrowing the map to one target must not narrow what the
  // radio is heard to have heard. Sitting after the identity gate costs nothing
  // since #478: the gate strips the identity and keeps the reception, and
  // identity is deliberately not an audio dimension.
  sound.cue(receptionCue(rec, state.soundMode), rec.rssi,
    effectivePlotOffset(getConfig() && getConfig().rssiCalibrationOffset, state.attenuatorDb))
  // Hearing a node is the sweep's in-range signal (#479) — its own reply counts,
  // and so does any other traffic from it, which is the cheaper of the two.
  if (rec.sender_id != null) state.sweep.heardAt.set(String(rec.sender_id).toLowerCase(), Date.now())
  await state.queue.add(rec)
  state.trackWindow.heard()
  // After the add, so the store never keeps it: an attribution follows the
  // registry and the attenuator, which change after the reception (#661).
  rec._attr = attributeReception(rec, attributionContext())
  state.lastPacketAt = Date.now()
  state.lastRec = rec
  // The HUD follows the shared filtered/all stand (#555): a reception the
  // filter would keep off the map stays off the readout too, and is counted
  // so the toggle can say that something went by.
  const matches = makeFilter({ ...activeFilter(), ignore: state.ignore })(rec, state.lastPacketAt)
  state.hudHidden = hiddenAfter(state.hudHidden, { mode: state.rxMode, matches })
  // The HUD is the ticker's playhead (#453), and a reception that passes the
  // filter always reaches the HUD (Kasper, 2026-09-05): so it puts the ticker
  // back on the newest row if a scrub had moved it, and goes on the readout
  // at once rather than on the next tick.
  if (hudShows(state.rxMode, matches)) {
    if (state.rxLog && !state.rxLog.following()) state.rxLog.follow()
    showOnHud(rec, state.lastPacketAt)
  } else renderHudTools()
  noteTickerTraffic()
  // The reception that just arrived pulses once on the map (#556), and only
  // when the map would draw it: a reception the map has no marker for must not
  // ping from a place it shows nothing at. That is the stand's filter since
  // #646, not the sheet's, so under ALL the pulse reaches everything the map
  // now plots rather than only what the narrowing let through.
  if (state.map && makeFilter({ ...mapFilterOpts(state.rxMode, activeFilter()), ignore: state.ignore })(rec, state.lastPacketAt)) state.map.pulse(rec)
}

// ---------------------------------------------------------------------------
// Render tick — reads ALL rows non-destructively (~every 1 s)
// ---------------------------------------------------------------------------
// queue.takeAll() uses a readonly IDB transaction (getAll) — it does NOT
// delete rows. It is safe to call it from the render path.

// enrichNames fills sender_label from the CoreScope resolver for senders whose
// full pubkey is known but have no name yet. Cache hits are applied in-place;
// misses fire a one-shot lookup that populates the cache for a later tick (the
// row objects are fresh from IndexedDB each tick, so mutation is local).
function enrichNames(rows) {
  for (const r of rows) {
    const key = resolvableKey(r)
    if (!key) continue
    const hit = cachedName(key)
    if (hit === undefined) resolveName(key, state.sf).catch(() => {})
    else if (hit) r.sender_label = hit
  }
}

// attributeRows puts each row's attribution by reach on it as _attr (#661):
// the one registry node of the companion's SF in reach, a collision, or an
// estimate, against the RSSI the map plots. The HUD, the float, the ticker,
// the target list and the map all read that one answer. Render rows only, like
// the names: the capture path sets it after the add, and publisher.js names
// the fields it sends. The window can hold tens of thousands of rows, so each
// row's answer is kept while the index and the offset stay the same (rowCache).
const attrCache = rowCache()
function attributionContext() {
  return { index: state.attrIndex, offsetDb: effectivePlotOffset(getConfig() && getConfig().rssiCalibrationOffset, state.attenuatorDb) }
}
function attributeRows(rowSets) {
  const ctx = attributionContext()
  attrCache.tick([ctx.index, ctx.offsetDb])
  const compute = (r) => attributeReception(r, ctx)
  for (const rows of rowSets) for (const r of rows) r._attr = attrCache.get(r, compute)
}

// The actual redraw, split out from renderTick's timer-rescheduling so it can
// also be called on demand (e.g. right after ignoring a sender) without
// spawning a second parallel setTimeout chain alongside the running one.
async function drawOnce() {
  try {
    setMqttDot()
    // The Status tab's MQTT group has no events of its own (mqttlifecycle
    // reconnects in the background), so while the sheet is open the tick is
    // what keeps its dot and queued count honest.
    if (!el('settings-sheet').hidden) refreshConnState()
    const now = Date.now()
    // The map shows the chosen window, so read exactly that (#230). A null
    // windowMs means "no time filter", which retention now bounds at 7 days.
    const windowMs = state.filter.windowMs ?? RETENTION_MS
    const windowRows = await state.queue.since(new Date(now - windowMs).toISOString())
    // The receptions log's "all" mode and the target list are not window-
    // scoped. They get a row-bounded read instead of the whole store: the log
    // caps at 200 rows and the list shows far fewer senders than RECENT_CAP
    // covers, so this is indistinguishable in practice at any realistic size.
    const rows = await state.queue.recent(RECENT_CAP)
    // Enrich names on both the window and the recent rows to prevent mismatches
    // in the log and target list (BLOCKER 1 fix for PR #283). Both run before
    // the rows are handed out as state.lastRows and before the next await: a
    // tap on a list row, the HUD or a popup during renderBacklog reads
    // state.lastRows, and a row without its attribution would give the chip a
    // name the attribution refuses (#661).
    enrichNames(windowRows)
    enrichNames(rows)
    attributeRows([windowRows, rows])
    state.lastRows = rows
    state.windowRows = windowRows
    updateArrowTarget()
    refreshTargetChip()
    el('hud-since').textContent = sinceLabel(now, state.hudAt)
    drawFloat()
    await renderBacklog()
    // activeFilter() from #267 (selection expanded to every id variant of the
    // node), applied to the windowed read from #230 — the map shows the chosen
    // window, not the whole retained store.
    const fn = makeFilter({ ...activeFilter(), ignore: state.ignore })
    const filteredRows = windowRows.filter((r) => fn(r, now))
    // The ticker's stand drives the map too (#646): under ALL the map plots
    // what the radio heard, inside the same window. Under filtered it is the
    // very same set the list's filtered stand shows, so there is one filter
    // here rather than two answers about one map.
    const mapFn = makeFilter({ ...mapFilterOpts(state.rxMode, activeFilter()), ignore: state.ignore })
    const mapRows = state.rxMode === 'all' ? windowRows.filter((r) => mapFn(r, now)) : filteredRows
    const selected = selectedSet()
    if (state.map) {
      // With a target picked the plotted set is narrowed to it, and the
      // coverage (#603) still draws the other stars at a quarter: the stars
      // come from the same window without the sender filter.
      let reachRows = null
      if (nodePosMode === 'reach' && selected && selected.size) {
        const all = makeFilter({ ...activeFilter(), sender: null, ignore: state.ignore })
        reachRows = windowRows.filter((r) => all(r, now))
      }
      state.map.render(mapRows, selected, reachRows)
    }
    // Receptions log (#130): filtered is the narrowed set, all is every
    // captured reception. The stand stopped being log-only in #646 — the map
    // is drawn from mapRows above, which follows it — but the list is still
    // row-bounded where the map is window-bounded, and the note says so.
    // The ticker's header says how many receptions there are, not how many fit
    // in its 200-row window (#638). filteredRows is the whole windowed match,
    // so it counts itself; "all" is the retained store, which only the store
    // can count — `rows` above is a capped read like the window it feeds.
    //
    // Guarded on its own: the count is the header's, and a store that cannot
    // answer it must not take the rows down with it. Without totals the header
    // counts what it was handed, which is what it did before this.
    let totals = null
    try {
      totals = { filtered: filteredRows.length, all: await state.queue.count() }
    } catch (_) { /* header falls back; the list still renders */ }
    // The list is row-bounded and the map is window-bounded, so the card can
    // hold receptions the map has no place for (#646). Measured over exactly
    // what the card renders — rxView, the same call the component makes — and
    // said once above the list, with the first window that would take them.
    const gap = outsideWindow(rxView(filteredRows, rows, state.rxMode), state.filter.windowMs, now)
    widenTo = gap.count ? widerWindowMs(gap.oldestAgeMs, state.filter.windowMs) : null
    const outside = gap.count ? { count: gap.count, label: windowLabel(widenTo) } : null
    if (state.rxLog) { state.rxLog.render(filteredRows, rows, now, { totals, outside }); syncHudToPlayhead() }
    if (state.targetList) state.targetList.render(rows, state.ignore, now, selected)
    updateDiscoverBtnVisual()
  } catch (_) {
    // silent — render failure must not crash the loop
  }
}

async function renderTick() {
  await drawOnce()
  await trackTick()
  noiseTick()
  renderHudNoise()
  setTimeout(renderTick, 1000)
}

// ---------------------------------------------------------------------------
// Noise floor (#410): sampled on auto-discover's rhythm, mapped per hex cell
// ---------------------------------------------------------------------------
// A local BLE query (CMD_GET_STATS, STATS_TYPE_RADIO) that puts nothing on the
// air, so it runs whenever a companion is connected, auto-discover on or off
// (Kasper, 2026-09-25). A reading needs a fix to be placed, so without one the
// companion is not asked. A companion that does not answer three times in a
// row (older firmware has no stats) is not asked again until the next connect.
const NOISE_REPLY_TIMEOUT_MS = 3000
const NOISE_FAILURES_BEFORE_GIVING_UP = 3

// The noise layer's setting. A setting rather than a filter, so Clear filters
// leaves it alone; it sits in the filter sheet until the map has settings of
// its own (Kasper, 2026-09-25).
function loadNoiseLayer() {
  try { return localStorage.getItem('core-hunter-noise') === '1' } catch (_) { return false }
}
function saveNoiseLayer(on) {
  try {
    if (on) localStorage.setItem('core-hunter-noise', '1')
    else localStorage.removeItem('core-hunter-noise')
  } catch (_) {}
}
// Reads the retained samples once when the layer goes on; from then on
// noiseTick appends each new one, so the map never reads the store per tick.
async function applyNoiseLayer() {
  const layer = state.noiseLayer
  if (!layer.on) { layer.samples = null; if (state.map) state.map.setNoise(null); return }
  const rows = await state.queue.noiseSince(new Date(Date.now() - RETENTION_MS).toISOString()).catch(() => [])
  if (!layer.on) return   // switched off while the read ran
  layer.samples = rows
  if (state.map) state.map.setNoise(rows)
}

// The HUD's noise line (#708), every tick, so the layer's switch, a connect
// and a reading that goes stale all reach it within a second.
function renderHudNoise() {
  const text = noiseReadout({ on: state.noiseLayer.on, connected: state.connected, value: state.noise.value, at: state.noise.valueAt, now: Date.now() })
  const out = el('hud-noise')
  if (out.textContent !== text) out.textContent = text
}

function noiseTick() {
  const n = state.noise
  if (!state.connected || !state.transport || n.busy || !n.session || n.failures >= NOISE_FAILURES_BEFORE_GIVING_UP) return
  const fix = state.gps.latest()
  if (!isUsableFix(fix)) return
  const now = Date.now()
  if (!shouldSampleNoise({ last: n.last, now, lat: fix.lat, lon: fix.lon })) return
  n.busy = true
  sendAndWait(buildStatsRadioRequest(), parseStatsRadio, NOISE_REPLY_TIMEOUT_MS)
    .then(async (r) => {
      // The HUD shows the latest answer (#708): a miss or the firmware's 0
      // (not measured yet) clears it rather than leaving an old value up.
      n.value = r ? r.noiseFloor : null
      n.valueAt = now
      if (!r) { n.failures++; return }
      n.failures = 0
      const sample = noiseSample({ noiseFloor: r.noiseFloor, fix, session: n.session, rxPubkey: state.rxPubkey, nowMs: now, last: n.last })
      n.last = { at: now, lat: fix.lat, lon: fix.lon }
      if (!sample) return
      await state.queue.addNoise(sample)
      if (state.noiseLayer.samples) state.noiseLayer.samples.push(sample)
    })
    .catch(() => {})
    .finally(() => { n.busy = false })
}

// ---------------------------------------------------------------------------
// Drain tick — publish pending rows to MQTT (~every 5 s)
// ---------------------------------------------------------------------------
// Dedup via a watermark persisted in IndexedDB: every row at or below it has
// reached the broker. It survives a restart, so a relaunch no longer
// re-publishes the whole store. If publish fails the watermark stops there and
// the remaining rows are retried on the next drain.
// Rows are removed from IndexedDB only by retention (pruneOnce), and only once
// they are at or below the watermark — see docs/2026-07-22-retention-decision.md.

// The actual publish pass, split out from drainLoop's timer-rescheduling so it
// can also be called on demand (e.g. right after returning from background)
// without spawning a second parallel setTimeout chain alongside the running one.
// In-flight guard: the on-demand drain (from onVisibilityChange) can otherwise
// run concurrently with the periodic drainLoop, and since a row is only marked
// published after publish() resolves, two overlapping passes could each publish
// the same row (a redundant MQTT message — backend dedups on raw+rx_at).
let draining = false
// The brokers with a drain in flight. Each broker drains on its own watermark
// and on its own promise (#554): a broker that is slow to acknowledge, or one
// whose every publish waits out the ack timeout, keeps draining across ticks
// while the others take every tick. Joined with Promise.all, the slow one ate
// the site broker's tick as well, and its watermark stalled the prune.
const brokerDrains = new Set()
async function drainOnce() {
  if (draining) return
  // Before the guard, not after: the publisher this checks for is the one
  // ensureMqtt may have just created, and the old order meant a session that
  // lost its broker never rebuilt one (#454).
  await ensureMqtt()
  draining = true
  try {
    for (const b of legList().filter((b) => brokerConnected(b.id))) {
      if (brokerDrains.has(b.id)) continue
      const entry = state.publishers.get(b.id)
      brokerDrains.add(b.id)
      drainBroker(b.id, entry)
        .then(() => (entry.format === 'wardrive' ? drainTracks(b.id, entry) : null))
        .catch(() => { /* this broker retries next cycle; the others carry on */ })
        .finally(() => brokerDrains.delete(b.id))
    }
    await pruneOnce()
  } catch (_) {
    // queue read failed — retry next cycle
  } finally {
    draining = false
  }
}

async function drainBroker(id, entry) {
  const startedAt = Date.now()
  let watermark = await state.queue.getWatermark(id)
  // Keep taking batches until the store is drained or the budget is spent
  // (#230). One batch per tick would leave a 50k backlog over half an hour
  // behind; see shouldContinueDraining.
  for (;;) {
    const rows = await state.queue.unpublishedFrom(watermark)
    const outcomes = []
    for (const r of rows) {
      try {
        await entry.publisher.publish(state.rxPubkey, r, state.name)
        outcomes.push({ id: r.id, ok: true })
      } catch (_) {
        // Publish failed. Stop here rather than skipping ahead: the rest is
        // retried next cycle. How far the watermark may move is
        // nextWatermark's decision, not this loop's.
        outcomes.push({ id: r.id, ok: false })
        break
      }
    }
    const failed = outcomes.some((o) => !o.ok)
    // The stall state is carried across passes, not across ticks: it lives
    // on the broker's entry so a reception that fails every 5 s pass is
    // eventually stepped over instead of blocking the queue behind it
    // forever (#454).
    const next = nextWatermark(watermark, outcomes, entry.stall)
    entry.stall = next.stall
    if (next.steppedOver !== null) {
      // Worth a log rather than silence: this is the one case where a
      // reception may not have reached the broker. It is the deliberate
      // trade -- one possible loss against everything queued behind it --
      // and a duplicate costs nothing now that the ingestor stores
      // receptions idempotently.
      console.warn('[drain]', id, 'stepping over id', next.steppedOver, 'after repeated publish failures')
    }
    if (next.watermark > watermark) {
      await state.queue.setWatermark(next.watermark, id)
      console.debug('[drain]', id, 'published through id', next.watermark)
      watermark = next.watermark
    }
    if (failed && next.steppedOver === null) break
    if (!shouldContinueDraining({ batchSize: rows.length, elapsedMs: Date.now() - startedAt })) break
  }
}

// Tracks go to brokers in the wardrive format, after the receptions they
// count. Same rule as the receptions, nextWatermark included: the watermark
// moves over an unbroken run of acknowledged publishes, stops at the first
// failure, and steps over a track that fails every pass rather than holding
// every track behind it and the prune with them (#554 review).
async function drainTracks(id, entry) {
  const startedAt = Date.now()
  let watermark = await state.queue.getTrackWatermark(id)
  for (;;) {
    const rows = await state.queue.unpublishedTracksFrom(watermark)
    const outcomes = []
    for (const row of rows) {
      try { await entry.publisher.publishTrack(row); outcomes.push({ id: row.id, ok: true }) }
      catch (_) { outcomes.push({ id: row.id, ok: false }); break }
    }
    const failed = outcomes.some((o) => !o.ok)
    const next = nextWatermark(watermark, outcomes, entry.trackStall)
    entry.trackStall = next.stall
    if (next.steppedOver !== null) console.warn('[drain]', id, 'stepping over track', next.steppedOver, 'after repeated publish failures')
    if (next.watermark > watermark) { await state.queue.setTrackWatermark(next.watermark, id); watermark = next.watermark }
    if (failed && next.steppedOver === null) break
    if (!shouldContinueDraining({ batchSize: rows.length, elapsedMs: Date.now() - startedAt })) break
  }
}

// trackTick cuts a track when one is due (wardrive.js). Only while a broker in
// the wardrive format is on: nobody else reads them. Listening means the radio
// is connected; a dropped link closes the interval instead, so a gap in the
// connection is never read as silence on the air.
async function trackTick() {
  if (!brokerList().some((b) => b.format === 'wardrive')) return
  const fix = state.gps.latest()
  const args = { nowMs: Date.now(), fix: isUsableFix(fix) ? fix : null, rxPubkey: state.rxPubkey, radio: radioString(state.radio) }
  const row = state.connected && state.rxPubkey ? state.trackWindow.tick(args) : null
  if (row) { try { await state.queue.addTrack(row) } catch (_) { /* a lost track is a gap, not an error */ } }
}

async function closeTrack(rxPubkey) {
  const fix = state.gps.latest()
  const row = state.trackWindow.close({ nowMs: Date.now(), fix: isUsableFix(fix) ? fix : null, rxPubkey, radio: radioString(state.radio) })
  if (row && rxPubkey) { try { await state.queue.addTrack(row) } catch (_) { /* as above */ } }
}

// Retention (#230): drop receptions past RETENTION_MS, but only ones the broker
// already has — "all receptions go to MQTT" outranks the age cap, so an offline
// phone keeps everything until it drains. Hourly; the store only grows slowly.
let lastPrune = 0
async function pruneOnce() {
  const now = Date.now()
  if (now - lastPrune < 3600_000) return
  lastPrune = now
  const cutoff = new Date(now - RETENTION_MS).toISOString()
  // A reception may only go once every broker that is owed it has it (#554).
  // Which connections are owed, a paused one included or not, is owedLegs'.
  const owedBy = owedLegs(allBrokers())
  const owed = []
  for (const b of owedBy) owed.push({ id: b.id, watermark: await state.queue.getWatermark(b.id) })
  const removed = await state.queue.prune(cutoff, pruneFloor(owed))
  const owedTracks = []
  for (const b of owedBy) {
    if (b.format === 'wardrive') owedTracks.push({ id: b.id, watermark: await state.queue.getTrackWatermark(b.id) })
  }
  await state.queue.pruneTracks(cutoff, pruneFloor(owedTracks))
  if (removed > 0) console.debug('[prune] removed', removed, 'published record(s) past retention')
  // Noise samples are never published, so age alone prunes them (#410).
  await state.queue.pruneNoise(cutoff).catch(() => {})
}

async function drainLoop() {
  await drainOnce()
  setTimeout(drainLoop, 5000)
}

// ---------------------------------------------------------------------------
// Discover + auto-ping (#232, #233)
// ---------------------------------------------------------------------------

function sendDiscover() {
  if (!state.connected || !state.transport) return false
  const tag = crypto.getRandomValues(new Uint8Array(4))
  state.transport.send(buildDiscoverFrame(tag)).catch(() => {})
  return true
}

// The floor the next cycle waits for, from what the last one put on air
// (#381), and the Status tab line that says so.
function autoPingFloorMs() {
  return minPeriodMs(state.autoPing.sentBytes, state.sf)
}

function renderAutoPingCadence() {
  const dd = el('ss-conn-autoping')
  if (dd) dd.textContent = autoPingCadenceText({ enabled: state.autoPing.enabled, minPeriodMs: autoPingFloorMs() })
}

// One byte-prefix hash per hop, same convention as Discover's
// DISCOVER_PREFIX_ONLY — first byte of the target's pubkey/id.
function sendTracePing(id) {
  if (!state.connected || !state.transport) return false
  const hashByte = parseInt(String(id).slice(0, 2), 16)
  if (Number.isNaN(hashByte)) return false
  const tag = crypto.getRandomValues(new Uint32Array(1))[0]
  state.transport.send(buildTracePathFrame(tag, 0, [hashByte])).catch(() => {})
  // Remember the tag before the reply can arrive: the retransmission echoes it,
  // and that is the only thing tying the reception back to the node we asked.
  state.tracePings = rememberPing(state.tracePings, tag, id, Date.now())
  return true
}

// Brief pulse feedback (#232) on the Discover FAB every time a ping actually
// goes out — retriggerable via the remove/reflow/add dance so back-to-back
// fires each get a fresh animation instead of the class no-op'ing.
function pulseDiscoverBtn() {
  const btn = el('discover-btn')
  if (!btn) return
  btn.classList.remove('pulse')
  void btn.offsetWidth
  btn.classList.add('pulse')
}

// Currently-selected targets that behave as repeaters, per the most recent
// cached row for each (#233's "if the selected list contains repeaters").
function selectedRepeaterTargets() {
  const selected = selectedSet()
  if (!selected) return []
  return selectedRepeaterIds(state.lastRows, selected)
}

// Steady FAB appearance: off / auto-discover-only / auto-discover+target-ping
// — the third is automatic (driven by selection), not a separate tap state.
function updateDiscoverBtnVisual() {
  const btn = el('discover-btn')
  if (!btn) return
  const targeting = state.autoPing.enabled && (selectedRepeaterTargets().length > 0 || selectedCompanionTargets().length > 0)
  btn.classList.toggle('auto-on', state.autoPing.enabled)
  btn.classList.toggle('auto-target', targeting)
  btn.setAttribute('aria-label', !state.autoPing.enabled ? 'Auto-discover: off'
    : targeting ? 'Auto-discover + target ping: on' : 'Auto-discover: on')
}

// Runs on its own timer (independent of the 1s render tick) so auto-ping
// keeps a consistent cadence regardless of render load.
function autoPingTick() {
  if (!state.autoPing.enabled || !state.connected) return
  const fix = state.gps.latest()
  const now = Date.now()
  const fire = shouldAutoFire({
    lastFireAt: state.autoPing.lastFireAt,
    lastLat: state.autoPing.lastLat,
    lastLon: state.autoPing.lastLon,
    now,
    lat: fix ? fix.lat : null,
    lon: fix ? fix.lon : null,
    // Skip this cycle while the previous one is still draining (#253) — see
    // shouldAutoFire. Each timer removes its own handle below, so the length
    // is the count still queued rather than a running total.
    pendingTargets: state.autoPing.pendingPings.length,
    minPeriodMs: autoPingFloorMs(),
  })
  if (!fire) return
  state.autoPing.lastFireAt = now
  if (fix) { state.autoPing.lastLat = fix.lat; state.autoPing.lastLon = fix.lon }
  // Count frames as they go out, not as they are planned: a ping BLE dropped
  // spent no airtime and buys no silence.
  state.autoPing.sentBytes = []
  if (sendDiscover()) state.autoPing.sentBytes.push(DISCOVER_BYTES)
  renderAutoPingCadence()
  pulseDiscoverBtn()
  sound.txBlip('discover')   // audio twin of the FAB pulse (#145)
  // With Introduce my node to targets on, a cycle that has a companion as target also
  // carries our advert (#576): that is the node that has to hear us before it
  // can answer, and one advert at switch-on could be sent while it is out of
  // range. Zero-hop, so it costs the mesh nothing beyond this one airtime, and
  // that airtime joins the floor's count like the other frames' (#381).
  if (announceThisCycle({ shareName: state.shareName, connected: state.connected, companionTargets: selectedCompanionTargets().length }) && sendSelfAdvert()) {
    state.autoPing.sentBytes.push(advertBytes(state.name))
    renderAutoPingCadence()
  }
  // Each staggered trace-ping is also a real transmission — pulse the FAB and
  // sound the cue for it too, but only if the ping actually succeeds (#254).
  // The tx cue follows the same rule as the pulse: it must mean "a frame went
  // out", not "a timer fired", or it lies after a BLE drop.
  const { ids, sweeping } = probeTargets(now)
  for (const { id, delayMs } of staggerTargets(ids)) {
    const handle = setTimeout(() => {
      const i = state.autoPing.pendingPings.indexOf(handle)
      if (i !== -1) state.autoPing.pendingPings.splice(i, 1)
      if (!sendTracePing(id)) return
      state.autoPing.sentBytes.push(TRACE_BYTES)
      renderAutoPingCadence()
      pulseDiscoverBtn()
      sound.txBlip('trace')
      // Bookkeeping follows the frame, not the plan (#479). A ping that never
      // went out — BLE dropped between the tick and the timer — must not count
      // as an unanswered ask, or a node loses its place in the rotation for
      // something that never left the phone.
      if (sweeping) state.sweep = { ...state.sweep, ...noteAsk(id, state.sweep, Date.now()) }
    }, delayMs)
    state.autoPing.pendingPings.push(handle)
  }
  // A selected companion cannot be trace-pinged; it gets the telemetry request
  // (#553), one per cycle, rotating: the firmware keeps one pending telemetry
  // tag, so two in flight would orphan a reply. A selected repeater also gets
  // an anonymous ask for its regions and clock, or its owner (#552), at most
  // once a minute each. Both are directed asks and the companion keeps one
  // pending request, so a cycle carries one of them, taking turns when both
  // are due (directedAskKind). Only with a target selected, never in the
  // sweep: the answer needs a reader. The trace-pings above are unchanged.
  const companions = selectedCompanionTargets()
  const anon = sweeping ? null : nextAnonAsk(ids, state.anon.last, now)
  const kind = directedAskKind({ telemetryDue: companions.length > 0, anonDue: !!anon, last: state.directed.last })
  if (kind === 'telemetry') {
    const next = nextTelemetryTarget(companions, state.telemetry.cursor)
    state.telemetry.cursor = next.cursor
    state.directed.last = 'telemetry'
    askTelemetry(next.id).catch(() => {})
  } else if (kind === 'anon') {
    state.directed.last = 'anon'
    askAnon(anon.id, anon.type).catch(() => {})
  }
}

// ---------------------------------------------------------------------------
// Telemetry request to a companion (#553)
// ---------------------------------------------------------------------------
// The one directed probe a companion answers. Three things have to hold: our
// companion has the target as a contact (else the firmware answers NOT_FOUND),
// the target has us (Introduce my node to targets, #576), and the ask goes out zero-hop.
// The last one is the contact-path dance from coredrive-rx (contactpath.js):
// read the contact, force its out_path_len to 0 for the ask, put it back right
// after, whether the ask went out or not. Nothing here floods: an override that
// did not ack means no ask this cycle.

const CONTACT_TIMEOUT_MS = 4000
const SENT_ACK_TIMEOUT_MS = 3000
const FULL_PUBKEY = /^[0-9a-f]{64}$/

// sendAndWait sends one command and resolves with the first reply `accept`
// recognises, or null on a timeout or a send failure. Every reply the
// companion gives to these commands carries no correlator, so the argument
// is that nothing else in the app issues them concurrently: askTelemetry
// runs one dance at a time (state.directed.busy), and a dance and the restore
// replay take turns on the link (contactpath.js).
function sendAndWait(frame, accept, timeoutMs) {
  const t = state.transport
  if (!t) return Promise.resolve(null)
  return new Promise((resolve) => {
    const onFrame = (dv) => {
      const bytes = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength)
      const r = accept(bytes)
      if (r == null) return
      cleanup()
      resolve(r)
    }
    const timer = setTimeout(() => { cleanup(); resolve(null) }, timeoutMs)
    function cleanup() { clearTimeout(timer); if (state.transport) state.transport.offFrame(onFrame) }
    t.onFrame(onFrame)
    t.send(frame).catch(() => { cleanup(); resolve(null) })
  })
}

// getContact reads one contact. A found reply is matched on its echoed pubkey;
// a NOT_FOUND reply carries none, and in this window can only be ours.
function getContact(pubkey) {
  return sendAndWait(buildGetContactByKey(pubkey), (bytes) => {
    const parsed = parseContactReply(bytes)
    if (!parsed) return null
    if (parsed.found && parsed.pubkey !== pubkey) return null
    return parsed
  }, CONTACT_TIMEOUT_MS)
}

// writeContact sends an override or a restore and waits for OK or ERR.
function writeContact(frame) {
  return sendAndWait(frame, (bytes) => (bytes[0] === RESP_CODE_OK ? true : bytes[0] === RESP_CODE_ERR ? false : null), CONTACT_TIMEOUT_MS)
}

// The companion link the contact-path dance runs over.
const contactIo = { getContact, writeContact }

// A session that died between an override and its restore left that contact
// zero-hop on the companion; this puts every such contact back, once per connect.
async function maybeReplayPendingRestores() {
  const restored = await replayPendingRestores(contactIo, state.rxPubkey)
  if (restored === false) console.debug('[telemetry] a replayed restore did not ack, kept for the next connect')
}

async function askTelemetry(pubkey) {
  if (!state.connected || !state.transport || state.directed.busy) return
  if (!FULL_PUBKEY.test(pubkey)) return   // the firmware looks the contact up by all 32 bytes
  state.directed.busy = true
  try {
    const r = await askAtZeroHop(contactIo, state.rxPubkey, pubkey, async () => {
      if (!state.connected || !state.transport) return
      const ack = await sendAndWait(buildTelemetryRequest(pubkey), parseSentAck, SENT_ACK_TIMEOUT_MS)
      if (!ack) return
      // The frame went out: the same pulse and cue as every other transmission,
      // and its airtime joins the floor's count (#381). The ask is remembered
      // here, before the restore, so a reply that beats the restore's ack is
      // still named after it.
      state.autoPing.sentBytes.push(TELEMETRY_REQ_BYTES)
      renderAutoPingCadence()
      pulseDiscoverBtn()
      sound.txBlip('trace')
      if (ack.isFlood) { console.debug('[telemetry] asked over flood despite the override:', idPrefix(pubkey)); return }
      state.telemetry.asks = rememberAsk(state.telemetry.asks, pubkey, Date.now())
    })
    if (r.skipped) console.debug(`[telemetry] ${r.skipped}, not asking:`, idPrefix(pubkey))
    if (r.restored === false) console.debug('[telemetry] restore did not ack, kept for the next connect:', idPrefix(pubkey))
  } finally {
    state.directed.busy = false
  }
}

// askAnon sends one anonymous request to a selected repeater (#552) over the
// same zero-hop dance as the telemetry request. A repeater that is not a
// contact yet is asked as it is: the companion adds it itself, zero-hop. The
// repeater answers only a direct request, so a flood ack means no answer is
// coming and nothing is remembered. The minute per target starts at the ack:
// a request that never left the phone costs the repeater's bucket nothing.
async function askAnon(pubkey, type) {
  if (!state.connected || !state.transport || state.directed.busy) return
  if (!FULL_PUBKEY.test(pubkey)) return
  state.directed.busy = true
  try {
    const r = await askAtZeroHop(contactIo, state.rxPubkey, pubkey, async () => {
      if (!state.connected || !state.transport) return
      const ack = await sendAndWait(buildAnonRequest(pubkey, type), parseSentAck, SENT_ACK_TIMEOUT_MS)
      if (!ack) return
      const now = Date.now()
      state.anon.last = { ...state.anon.last, [pubkey]: { at: now, type } }
      state.autoPing.sentBytes.push(ANON_REQ_BYTES)
      renderAutoPingCadence()
      pulseDiscoverBtn()
      sound.txBlip('trace')
      if (ack.isFlood) { console.debug('[anon] asked over flood, no answer will come:', idPrefix(pubkey)); return }
      state.anon.pending = [...pruneAsks(state.anon.pending, now), { tag: ack.tag, pubkey, type, sentAt: now }]
      state.anon.asks = rememberAsk(state.anon.asks, pubkey, now)
    }, { askNonContact: true })
    if (r.skipped) console.debug(`[anon] ${r.skipped}, not asking:`, idPrefix(pubkey))
    if (r.restored === false) console.debug('[anon] restore did not ack, kept for the next connect:', idPrefix(pubkey))
  } finally {
    state.directed.busy = false
  }
}

// What an anonymous reply says, per node, next to the telemetry (queue.putNode):
// the regions it forwards (and whether the list may have holes), its owner
// line, and its clock as an offset from ours when it answered. Rendering and
// publishing are #375 and #554's.
function anonPatch(type, data, nowMs) {
  const at = new Date(nowMs).toISOString()
  if (type === ANON_REQ_TYPE_REGIONS) {
    const r = readRegionsReply(data)
    return { regions: r.regions, regions_truncated: r.truncated, regions_at: at, clock_offset_s: r.repeaterClock - Math.floor(nowMs / 1000), clock_at: at }
  }
  const o = readOwnerReply(data)
  return { owner_name: o.name, owner_info: o.owner, owner_at: at, clock_offset_s: o.repeaterClock - Math.floor(nowMs / 1000), clock_at: at }
}

// onCompanionFrame reads the pushes the probe answers arrive on. The telemetry
// response names the responder by a 6-byte prefix; the node it belongs to is
// the ask or the selected target that starts with it. What it said is kept
// per node (queue.putNode), apart from the receptions: it describes the node,
// not one hearing of it.
function onCompanionFrame(dv) {
  const bytes = new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength)
  // An anonymous reply carries the tag our ack did (#552), so it is matched on
  // that, not on a prefix.
  const b = parseBinaryResponse(bytes)
  if (b) {
    const now = Date.now()
    const ask = pruneAsks(state.anon.pending, now, ASK_TTL_MS).find((a) => a.tag === b.tag)
    if (!ask) return
    state.anon.pending = state.anon.pending.filter((a) => a !== ask)
    state.queue.putNode(ask.pubkey, anonPatch(ask.type, b.data, now)).catch(() => {})
    return
  }
  const r = parseTelemetryResponse(bytes)
  if (!r) return
  const known = [...state.telemetry.asks.map((a) => a.pubkey), ...selectedCompanionTargets()]
  const pubkey = known.find((id) => id.startsWith(r.prefix))
  if (!pubkey) return
  state.queue.putNode(pubkey, { ...r.telemetry, telemetry_at: new Date().toISOString() }).catch(() => {})
}

// Who this cycle probes. With a target selected it is those targets and nothing
// else: airtime spent elsewhere is airtime not spent on the hunt. With nothing
// selected the app is mapping, and a batch is rotated out of everything we can
// hear (#479) — a trace-ping is answered by a retransmission we hear zero-hop,
// and the firmware rate-limits it not at all, where a Discover answer is capped
// at 4 per 120 s per repeater and an anonymous request at 4 per 180 s.
function probeTargets(now) {
  const selected = selectedRepeaterTargets()
  if (selected.length) return { ids: selected, sweeping: false }
  const ids = nextSweepBatch(heardRepeaterIds(state.lastRows), { ...state.sweep, now })
  // The cursor moves once per cycle, not once per ping: a batch that starts
  // where the last one ended walks the whole set instead of re-asking its head.
  if (ids.length) state.sweep = { ...state.sweep, cursor: state.sweep.cursor + ids.length }
  return { ids, sweeping: true }
}

function stopAutoPing() {
  state.autoPing.enabled = false
  if (state.autoPing.timer) { clearInterval(state.autoPing.timer); state.autoPing.timer = null }
  for (const handle of state.autoPing.pendingPings) clearTimeout(handle)
  state.autoPing.pendingPings = []
  state.telemetry.asks = []
  state.anon.asks = []
  state.anon.pending = []
  updateDiscoverBtnVisual()
  renderAutoPingCadence()
}

// Tapping the FAB toggles auto-discover on/off — no separate manual one-shot;
// turning on fires immediately rather than waiting for the first tick.
function toggleAutoPing() {
  if (!state.connected) return
  if (state.autoPing.enabled) { stopAutoPing(); return }
  state.autoPing.enabled = true
  state.autoPing.lastFireAt = null
  if (!state.autoPing.timer) state.autoPing.timer = setInterval(autoPingTick, 1000)
  autoPingTick()
  updateDiscoverBtnVisual()
  renderAutoPingCadence()
}

// The selected targets a trace-ping cannot reach (#576): companions, which
// answer only a sender they have as a contact.
function selectedCompanionTargets() {
  const selected = selectedSet()
  if (!selected) return []
  return selectedCompanionIds(state.lastRows, selected)
}

// sendSelfAdvert asks the companion for one zero-hop advert. A real frame
// going out, so it gets the FAB pulse and the tx cue like every other one, and
// it returns whether it went, as sendDiscover does.
function sendSelfAdvert() {
  if (!state.connected || !state.transport) return false
  state.transport.send(buildSelfAdvertFrame()).catch(() => {})
  pulseDiscoverBtn()
  sound.txBlip('discover')
  return true
}

// ---------------------------------------------------------------------------
// Connect / disconnect
// ---------------------------------------------------------------------------

// The top-bar Connect button and the Settings-sheet connect/disconnect button
// mirror the same connect/connecting/retry text, so every state change below
// is applied to both in one go.
function connectButtons() {
  return [el('connect-btn'), el('ss-conn-btn')].filter(Boolean)
}

// Renders state.connectPhase onto both connect buttons. The single place any
// of them gets a label, which is what stops a state transition nobody wrote a
// label for from leaving a stale one on screen (#433).
function applyConnectButtons() {
  const view = connectButton(state.connectPhase)
  for (const btn of connectButtons()) {
    // The splash CTA keeps its icon (#539 defect 3): write the label into its
    // span, not over the whole button. Its idle label is the CTA's own.
    if (btn.id === 'connect-btn') {
      btn.querySelector('span').textContent = view.label === 'Connect' ? 'Connect companion' : view.label
      btn.disabled = view.disabled
      continue
    }
    btn.textContent = view.label
    btn.disabled = view.disabled
    btn.classList.toggle('ss-disconnect', view.connected && btn.id === 'ss-conn-btn')
    btn.classList.toggle('ss-connect', !view.connected && btn.id === 'ss-conn-btn')
  }
}

// Creates and connects a fresh Publisher, replacing any prior instance. No-op
// if MQTT isn't configured. Called on BLE connect, and again when the user
// un-pauses MQTT from Settings while already connected.
// ensureMqtt closes the gap between what should be publishing and what is,
// and runs on the drain tick so recovery needs no separate timer (#454).
//
// The publisher used to be created only at the end of a BLE connect, so a
// session that never got a broker never got another attempt -- and un-pausing
// with the radio disconnected did nothing at all, which is what "pauzeren en
// resume werkt niet" meant in the field. Publishing does not need the radio:
// the receptions are already on disk, they were heard by a real companion, and
// they are owed to the broker whatever the link is doing now.
async function ensureMqtt() {
  const on = legList()
  const nowSec = Math.floor(Date.now() / 1000)
  for (const [id, entry] of [...state.publishers]) {
    const broker = on.find((b) => b.id === id)
    // mqtt.js reconnects with the password it was given, so a token that has
    // run out would be refused for ever: drop the client and let the pass
    // below sign in again.
    const stale = broker && broker.auth === 'companion'
      && !tokenUsable(entry.token, { pubkeyHex: entry.owner, audience: brokerAudience(broker.url), nowSec })
    if (!broker || stale) dropPublisher(id)
  }
  for (const broker of on) {
    // The identity comes from the queue when live state has none: a deliberate
    // disconnect clears state.rxPubkey, and the backlog still belongs to the
    // companion that captured it.
    let owner = state.rxPubkey
    if (!owner) {
      try { owner = await state.queue.pendingPubkey(broker.id) } catch (_) { owner = '' }
    }
    const run = mqttShouldRun({ configured: true, rxPubkey: owner })
    switch (mqttAction(run, state.publishers.has(broker.id))) {
      case 'connect': await connectMqtt(broker, owner); break
      case 'end':
        state.publishers.get(broker.id).publisher.end()
        state.publishers.delete(broker.id)
        setMqttDot()
        break
      default: break
    }
  }
}

// The brokers with a connect in flight: brokerCredentials can wait on the
// companion signing, and ensureMqtt runs from the drain tick, a toggle and a
// save, so two of them could each build a Publisher for one broker and the
// overwritten one was never ended (#554 review).
const connecting = new Set()
async function connectMqtt(broker, owner = state.rxPubkey) {
  if (!owner || connecting.has(broker.id)) return
  // A companion that cannot sign (older firmware answers nothing) is asked
  // again after a minute, not on every 5 s drain tick: each ask holds the BLE
  // link for its full timeout.
  if (Date.now() < (state.signRetryAt.get(broker.id) || 0)) return
  connecting.add(broker.id)
  try {
    let creds = null
    let refused = false
    try { creds = await brokerCredentials(broker, owner) } catch (e) {
      refused = true
      state.signRetryAt.set(broker.id, Date.now() + 60_000)
      console.error('[mqtt]', broker.id, 'sign-in', e)
    }
    // Two different waits, told apart on the brokers page: no companion to
    // sign with, or a companion that answered the sign request with an error.
    state.needsCompanion[creds || refused ? 'delete' : 'add'](broker.id)
    state.signRefused[refused ? 'add' : 'delete'](broker.id)
    if (!creds) return
    if (state.publishers.has(broker.id)) return
    const publisher = new Publisher({
      url: broker.url,
      username: creds.username,
      password: creds.password,
      clientId: owner,
      format: broker.format,
      label: broker.label,
    })
    state.publishers.set(broker.id, { publisher, stall: { id: null, count: 0 }, trackStall: { id: null, count: 0 }, owner, token: creds.password, format: broker.format })
    publisher.connect()
      .then(() => setMqttDot())
      .catch((e) => console.error('[mqtt]', broker.id, e))
  } finally {
    connecting.delete(broker.id)
  }
}

function endMqtt() {
  for (const entry of state.publishers.values()) entry.publisher.end()
  state.publishers.clear()
}

async function connectAll() {
  state.connectPhase = 'connecting'
  applyConnectButtons()
  state.bleError = false
  state.bleErrorMessage = null
  state.gpsError = false
  refreshSplash()

  try {
    // Dispose any prior transport first. On a spontaneous BLE drop the old
    // transport stays in its reconnect backoff loop (_intentional=false); without
    // this, a fresh connect would orphan it and double-capture once it reconnects.
    if (state.transport) {
      try { await state.transport.disconnect() } catch (_) {}
      state.transport = null
    }

    // 1. BLE transport
    state.transport = new WebBluetoothTransport()
    state.transport.onStatus((s) => {
      const on = s === 'connected'
      setDot('dot-ble', on)
      if (!on) {
        state.connected = false
        // The radio stopped listening: close the interval rather than let the
        // next track count a dead link as silence (#554).
        void closeTrack(state.rxPubkey)
        // A spontaneous drop reaches neither disconnectAll nor stopBatteryPoll
        // (#433). Without this the whole Connection section keeps describing a
        // link that is gone: the last voltage, the companion name, its pubkey
        // and SF, "BLE: Connected" — and a button still reading "Disconnect",
        // which left a hunter out of range with no visible way back in.
        state.battery.mv = null
        state.connectPhase = 'idle'
        refreshConnState()
      }
    })
    await state.transport.connect()
    state.connected = true
    state.connectPhase = 'connected'
    setDot('dot-ble', true)
    refreshSplash()

    // 2. Self info (companion pubkey + name + spreading factor)
    const info = await requestSelfInfo(state.transport, 'core-hunter')
    state.rxPubkey = info.pubkey.toLowerCase()
    // A noise session is one connection (#410, Kasper 2026-09-25).
    state.noise = { session: new Date().toISOString(), last: null, failures: 0, busy: false, value: null, valueAt: null }
    state.name = info.name || ''
    state.sf = info.sf ?? null
    // The rest of the radio (#650): what the companion reports, for the Status
    // tab and for the duty floor to read instead of assume (#609).
    state.radio = { sf: state.sf, freqKhz: info.freqKhz ?? null, bwHz: info.bwHz ?? null, cr: info.cr ?? null }
    // The SF picks the registries a relay id is placed against (#661). When a
    // registry of that SF has not answered yet, the fetch asks it again now,
    // or once its request from start-up has settled if that one is still out.
    rebuildAttributionIndex()
    retryNodePositions(state.sf).catch(() => {})

    // 3. GPS
    startGpsWatch()

    // 4. MQTT publisher — non-fatal. Receptions are written to IndexedDB
    // first and the drain loop publishes them, so a slow or unreachable
    // broker must not fail the connect or tear down BLE. Connect in the
    // background; the render tick keeps dot-mqtt in sync with the live
    // publisher state.
    connectMqtt()

    // 5. Register frame handlers: the RX log, and the pushes the probe answers arrive on (#553)
    state.transport.onFrame(processFrame)
    state.transport.onFrame(onCompanionFrame)
    // A contact left zero-hop by a session that died mid-ask goes back; an ask
    // that starts meanwhile waits for it (contactpath.js).
    maybeReplayPendingRestores().catch(() => {})

    setHuntingChrome(true)
    el('discover-btn').disabled = false
    refreshConnState()
    maybeShowBgHint()
    startBatteryPoll()
  } catch (e) {
    console.error('[connect]', e)
    state.bleError = true
    state.bleErrorMessage = connectFailureMessage(e)
    // The phase is passed in rather than set here and preserved by a flag: the
    // old code set the label first and then called disconnectAll(silent) to
    // stop it being overwritten, which is an ordering dependency waiting to be
    // broken by the next edit.
    await disconnectAll('failed')
  }
}

// Once connected the Connect button and the (non-interactive) thermal bar are
// hidden so the hunting HUD is just the live readout + map. They stay visible
// during "Connecting…" and reappear on disconnect.
function setHuntingChrome(connected) {
  el('connect-btn').hidden = connected
  // The colour bar is no longer part of the hunting HUD (#539): it shows only
  // while the splash gate is up (refreshSplash), where it introduces the
  // colour language; afterwards the RSSI readout carries the tier colour.
}

// What the Account block explains per state (#539). Guest copy is the first
// sentence of the web onboarding's account step, adapted to the app; the
// member line says what verification bought. A linked hunter gets no note —
// the next step (an admin verifying) is not theirs to take.
const ACC_NOTES = {
  guest: 'Registering makes you a hunter: filter to your own companion on the analyser map to see its captures in full.',
  member: "Verified. Every hunter's receptions show in full on the analyser map.",
}

// Fetch the current account/session and reflect it in the Account section:
// name + role chip + which of Register/Login/Logout/Link are visible. Called
// whenever the Settings sheet opens (and once on first build).
async function refreshAccount() {
  const me = await fetchMe()
  state.account = me
  const s = accountDisplayState(me, state.rxPubkey)
  el('ss-acc-name').textContent = s.loggedIn ? s.username : 'Not logged in'
  el('ss-acc-name').classList.toggle('ss-acc-guest', !s.loggedIn)
  // The avatar carries the first two letters of the name; a generic outline
  // when nobody is logged in.
  el('ss-acc-avatar').textContent = s.loggedIn ? String(s.username).slice(0, 2).toLowerCase() : ''
  el('ss-acc-avatar').classList.toggle('ss-acc-av-authed', s.loggedIn)
  const chip = el('ss-acc-role')
  chip.hidden = !s.loggedIn
  if (s.loggedIn) {
    chip.textContent = s.role.charAt(0).toUpperCase() + s.role.slice(1)
    chip.classList.toggle('active', s.role === 'member' || s.role === 'admin')
  }
  const note = el('ss-acc-note')
  const noteText = !s.loggedIn ? ACC_NOTES.guest : (s.role === 'member' || s.role === 'admin') ? ACC_NOTES.member : ''
  note.textContent = noteText
  note.hidden = !noteText
  el('ss-acc-register').hidden = !s.showRegister
  el('ss-acc-login').hidden = !s.showLogin
  el('ss-acc-logout').hidden = !s.showLogout
  el('ss-acc-link').hidden = !s.showLink
}

// Mirror the connection state into the Status tab's Connection block. No-op
// until the settings sheet has been built. Two groups, one channel each
// (#539): the connect button lives INSIDE the Bluetooth group so its position
// says what it disconnects; MQTT has no button at all — mqttlifecycle.js
// reconnects on its own and the drain publishes from IndexedDB regardless.
function refreshConnState() {
  if (!el('ss-conn-btn')) return
  const connected = state.connected
  // Rendered from the phase, so every state has a label — including the ones
  // no code path used to write one for (#433).
  applyConnectButtons()
  el('ss-conn-name').textContent = state.name || '—'
  el('ss-conn-key').textContent = state.rxPubkey ? state.rxPubkey.slice(0, 12) + '…' : '—'
  el('ss-conn-sf').textContent = radioSummary(state.radio)
  renderAutoPingCadence()
  renderBattery()
  el('ss-conn-ble').textContent = connected ? 'Connected' : 'Not connected'
  el('ss-ble-dot').classList.toggle('on', connected)
  renderMqttStatus()
}

// The MQTT group in the Status tab (#554): one line per broker that is on.
// Rows are rebuilt only when the set of brokers changes, so the tick that
// keeps them honest does not replace a row mid-tap.
function renderMqttStatus() {
  const on = brokerList()
  const dot = mqttDotState()
  el('ss-conn-mqtt').textContent = mqttSummary(on.map((b) => legsOf(b).every((l) => brokerConnected(l.id))))
  el('ss-mqtt-dot').classList.toggle('on', dot !== 'off')
  el('ss-mqtt-dot').classList.toggle('warn', dot === 'partial')
  const box = el('ss-mqtt-rows')
  const key = on.map((b) => b.id + '\u0000' + b.name).join('\u0001')
  if (box.dataset.key !== key) {
    box.dataset.key = key
    box.replaceChildren(...on.map((b) => {
      const row = document.createElement('div')
      row.className = 'bk-status-row'
      row.dataset.id = b.id
      const d = document.createElement('i'); d.className = 'ss-state-dot'
      const name = document.createElement('span'); name.className = 'bk-name'; name.textContent = b.name
      const st = document.createElement('span'); st.className = 'bk-status'
      row.append(d, name, st)
      return row
    }))
  }
  for (const row of box.children) {
    brokerStatusOf(row.dataset.id).then((stat) => {
      const view = brokerStatus({ enabled: true, ...stat })
      row.firstChild.classList.toggle('on', view.dot === 'on')
      row.firstChild.classList.toggle('warn', view.dot === 'warn')
      row.lastChild.textContent = view.text
    }).catch(() => {})
  }
  renderSharedWith()
  if (state.brokerSheet) state.brokerSheet.tick()
}

// nextPhase is where the buttons land afterwards: 'idle' for a deliberate
// disconnect, 'failed' when an attempt died on the way in. It replaces the old
// `silent` flag, which said what NOT to do rather than what state to be in.
async function disconnectAll(nextPhase = 'idle') {
  setDot('dot-ble', false)
  setDot('dot-mqtt', false)
  state.connected = false
  // Before the identity is cleared: the closing track belongs to it (#554).
  void closeTrack(state.rxPubkey)
  state.rxPubkey = ''
  state.sf = null
  state.radio = null
  rebuildAttributionIndex()
  el('discover-btn').disabled = true
  stopAutoPing()
  stopBatteryPoll()

  if (state.wakeLock) state.wakeLock.disable()
  endMqtt()
  try { state.gps.stop() } catch (_) {}
  if (state.transport) {
    try { await state.transport.disconnect() } catch (_) {}
    state.transport = null
  }

  state.connectPhase = nextPhase
  setHuntingChrome(false)
  refreshConnState()
  refreshSplash()
}

// ---------------------------------------------------------------------------
// Filter sheet helpers
// ---------------------------------------------------------------------------

function buildFilterSheet() {
  const sheet = el('filter-sheet')
  // The structure lives in filtersheet.js (#564), so the group order and the
  // words are a value web/parity.test.js can read against the map's panel.
  sheet.innerHTML = filterSheetMarkup({ types: FILTER_PACKET_TYPES, idClasses: SENDER_ID_CLASSES })

  const chk = el('fs-direct-only')
  const sel = el('fs-window')

  chk.checked = state.filter.directOnly
  sel.value = String(state.filter.windowMs)

  // Mark each row active when its own value differs from DEFAULT_FILTER,
  // mirroring the existing .fs-chip.active / .ss-manfix-active pattern —
  // the filter-button badge shows *something* differs, these show *what*.
  const syncDirectRow = () => el('fs-row-direct').classList.toggle('active', chk.checked !== DEFAULT_FILTER.directOnly)
  const syncWindowRow = () => el('fs-row-window').classList.toggle('active', (Number(sel.value) || null) !== DEFAULT_FILTER.windowMs)
  syncDirectRow(); syncWindowRow()

  chk.addEventListener('change', () => { state.filter.directOnly = chk.checked; syncDirectRow(); refreshFilterState() })

  const noise = el('fs-noise')
  noise.checked = state.noiseLayer.on
  noise.addEventListener('change', () => {
    state.noiseLayer.on = noise.checked
    saveNoiseLayer(noise.checked)
    applyNoiseLayer().catch(() => {})
  })
  sel.addEventListener('change', () => { applyWindowMs(Number(sel.value) || null) })

  // Chip rows — the "All" chip (default) means no filter on that dimension.
  // Picking a specific chip turns All off; clearing the last specific one turns
  // All back on. The rule itself is `nextChipSelection` (#475, shared with the
  // map since #564): this is only the DOM half of it, so the two surfaces
  // cannot answer the same press differently.
  const chipsOf = (hostId) => [...el(hostId).querySelectorAll('.fs-chip')].filter((c) => c.dataset.type !== 'all' && c.dataset.idclass !== 'all')
  const paintChipRow = (hostId, attr, selected) => {
    const chips = el(hostId)
    for (const c of chips.querySelectorAll('.fs-chip')) {
      const v = c.dataset[attr]
      c.classList.toggle('active', v === ALL ? selected.size === 0 : selected.has(v))
    }
  }
  const wireChipRow = (hostId, attr, apply) => {
    const chips = el(hostId)
    chips.addEventListener('click', (e) => {
      const chip = e.target.closest('.fs-chip')
      if (!chip) return
      const before = new Set([...chips.querySelectorAll('.fs-chip.active')]
        .map((c) => c.dataset[attr]).filter((v) => v !== ALL))
      const after = nextChipSelection(before, chip.dataset[attr])
      paintChipRow(hostId, attr, after)
      apply(after.size === 0 ? null : after)
      refreshFilterState()
      syncTypeOverflow()
    })
  }
  wireChipRow('fs-type-chips', 'type', (v) => { state.filter.types = v })
  wireChipRow('fs-idclass-chips', 'idclass', (v) => { state.filter.idClasses = v })

  // "+N more" (#564). Fifteen 44px chips are four rows on a phone and push the
  // rest of the sheet under the fold — the rule the map has had since #423,
  // brought here, where every screen is below the breakpoint. The count is
  // computed rather than measured, so it is right before layout too.
  const typeValues = FILTER_PACKET_TYPES.map((t) => t.value)
  function syncTypeOverflow() {
    const selected = new Set(state.filter.types || [])
    const hidden = hiddenChipCount(typeValues, selected, CHIP_CAP)
    const more = el('fs-types-more')
    const expanded = sheet.classList.contains('fs-types-all')
    more.hidden = hidden === 0 && !expanded
    more.textContent = expanded ? 'Show fewer' : `+${hidden} more`
    const count = el('fs-types-count')
    count.hidden = selected.size === 0
    count.textContent = `${selected.size} of ${typeValues.length}`
  }
  el('fs-types-more').addEventListener('click', () => {
    sheet.classList.toggle('fs-types-all')
    syncTypeOverflow()
  })
  syncTypeOverflow()
  // Every chip past the cap that is not active is hidden by CSS; this marks
  // which ones those are, since :nth-child would count the All chip too.
  chipsOf('fs-type-chips').forEach((c, i) => { c.dataset.overflow = i >= CHIP_CAP ? '1' : '' })

  renderIgnoreList(el('ss-ignore-list'))
  el('ss-ignore-clear').addEventListener('click', () => {
    state.ignore.clear()
    saveIgnore(state.ignore)
    renderIgnoreList(el('ss-ignore-list'))
    refreshFilterState()
    drawOnce()
  })

  // Clear, which the map has had since #539 and the app had nowhere. Resets
  // every dimension the count counts, and nothing else: the ignore list has its
  // own button, because forgetting who you silenced is not "clear the filters".
  el('fs-clear').addEventListener('click', () => {
    state.filter.types = null
    state.filter.idClasses = null
    state.filter.directOnly = DEFAULT_FILTER.directOnly
    chk.checked = state.filter.directOnly
    // The window goes back through its one writer (#646), so Clear cannot
    // leave the state, the select and the map saying different things.
    applyWindowMs(DEFAULT_FILTER.windowMs)
    paintChipRow('fs-type-chips', 'type', new Set())
    paintChipRow('fs-idclass-chips', 'idclass', new Set())
    syncDirectRow(); syncWindowRow()
    refreshFilterState()
    syncTypeOverflow()
    drawOnce()
  })

  el('fs-close').addEventListener('click', () => closeSheet(sheet, el('filter-pill')))
}

function buildTargetSheet() {
  const sheet = el('target-sheet')
  sheet.innerHTML = `
    <div class="target-sheet-inner">
      <div class="sheet-head">
        <h2>Target</h2>
        <button class="sheet-close" id="ts-close" aria-label="Close">
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
            <line x1="5" y1="5" x2="15" y2="15"/><line x1="15" y1="5" x2="5" y2="15"/>
          </svg>
        </button>
      </div>
      <button type="button" id="ts-clear" class="tl-clear" hidden>Clear target (showing all)</button>
      <input type="search" id="ts-search" class="tl-search" placeholder="Search name or id"
        aria-label="Search senders by name or id"
        autocomplete="off" autocorrect="off" autocapitalize="off" spellcheck="false">
      <div id="ts-browse">
        <div class="tl-pinned-label" id="ts-pinned-label">Top</div>
        <ul id="ts-pinned" class="tl-list tl-pinned"></ul>
        <div class="tl-pinned-label">All senders</div>
      </div>
      <ul id="ts-list" class="tl-list"></ul>
    </div>`

  state.targetList = createTargetList(el('ts-list'), {
    pinnedEl: el('ts-pinned'),
    pinnedLabelEl: el('ts-pinned-label'),
    searchEl: el('ts-search'),
    browseEl: el('ts-browse'),
    // Whole-row tap toggles this sender in the target set; the sheet stays open
    // so several can be picked in a row (#178).
    onSelect: (id, label, ids) => {
      document.dispatchEvent(new CustomEvent('hunt:isolate-sender', { detail: { id, label, ids, toggle: true } }))
    },
  })

  el('ts-clear').addEventListener('click', () => {
    document.dispatchEvent(new CustomEvent('hunt:isolate-sender', { detail: null }))
  })

  el('ts-close').addEventListener('click', () => closeSheet(sheet, el('target-chip')))
}

function renderIgnoreList(listEl) {
  listEl.innerHTML = ''
  if (state.ignore.size === 0) {
    const empty = document.createElement('p')
    empty.className = 'ss-ignore-empty'
    empty.textContent = 'No ignored senders.'
    listEl.appendChild(empty)
    return
  }
  for (const key of state.ignore) {
    const row = document.createElement('div')
    row.className = 'ss-ignore-row'
    const label = document.createElement('span')
    label.className = 'ss-ignore-key'
    label.textContent = key.slice(0, 12) + '…'
    label.title = key
    const rm = document.createElement('button')
    rm.className = 'ss-ignore-remove'
    rm.textContent = 'Remove'
    rm.addEventListener('click', () => {
      state.ignore.delete(key)
      saveIgnore(state.ignore)
      renderIgnoreList(listEl)
      refreshFilterState()
      drawOnce()
    })
    row.appendChild(label)
    row.appendChild(rm)
    listEl.appendChild(row)
  }
}

// Set by buildSettingsSheet, so the settings button can open the sheet on a
// chosen tab (#421). The sheet is built once at boot, before any open.
let settingsSelectTab = () => {}

function buildSettingsSheet() {
  const sheet = el('settings-sheet')
  sheet.innerHTML = `
    <div class="bk-page" id="broker-page" hidden></div>
    <div class="settings-page-inner">
      <div class="sheet-head">
        <div class="ss-tabs" role="tablist" aria-label="Settings sections">
          <button type="button" class="ss-tab active" id="ss-tab-status" role="tab" aria-selected="true" aria-controls="ss-panel-status">Status</button>
          <button type="button" class="ss-tab" id="ss-tab-settings" role="tab" aria-selected="false" aria-controls="ss-panel-settings">Settings</button>
          <button type="button" class="ss-tab" id="ss-tab-whatsnew" role="tab" aria-selected="false" aria-controls="ss-panel-whatsnew">Changelog<span id="ss-whatsnew-dot" class="ss-whatsnew-dot" hidden aria-hidden="true"></span></button>
          <button type="button" class="ss-tab" id="ss-tab-about" role="tab" aria-selected="false" aria-controls="ss-panel-about">About</button>
        </div>
        <button class="sheet-close" id="ss-close" aria-label="Close">
          <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" aria-hidden="true">
            <line x1="5" y1="5" x2="15" y2="15"/><line x1="15" y1="5" x2="5" y2="15"/>
          </svg>
        </button>
      </div>
      <div class="ss-panel active" id="ss-panel-status" role="tabpanel" aria-labelledby="ss-tab-status">
      <div class="ss-conn-section">
        <h3>Connection</h3>
        <div class="ss-grp">
          <div class="ss-grp-head">
            <span>Bluetooth</span>
            <span class="ss-grp-state"><i id="ss-ble-dot" class="ss-state-dot"></i><span id="ss-conn-ble">Not connected</span></span>
          </div>
          <dl class="ss-conn-status">
            <dt>Companion</dt><dd id="ss-conn-name">—</dd>
            <dt>Radio</dt><dd id="ss-conn-sf">—</dd>
            <dt>Auto-discover</dt><dd id="ss-conn-autoping">Off</dd>
            <dt>Battery</dt><dd id="ss-conn-battery">—</dd>
            <dt>Pubkey</dt><dd id="ss-conn-key">—</dd>
          </dl>
          <button id="ss-conn-btn" class="ss-connect">Connect</button>
        </div>
        <div class="ss-grp">
          <div class="ss-grp-head">
            <span>MQTT</span>
            <span class="ss-grp-state"><i id="ss-mqtt-dot" class="ss-state-dot"></i><span id="ss-conn-mqtt">Not connected</span></span>
          </div>
          <div class="bk-status-rows" id="ss-mqtt-rows"></div>
          <button type="button" class="bk-manage" id="ss-mqtt-manage">Manage brokers<span aria-hidden="true">›</span></button>
        </div>
      </div>
      <div class="ss-account-section">
        <h3>Account</h3>
        <div class="ss-grp">
          <div class="ss-acc-row">
            <span id="ss-acc-avatar" class="ss-acc-av" aria-hidden="true"></span>
            <span id="ss-acc-name" class="ss-acc-name">Not logged in</span>
            <span id="ss-acc-role" class="fs-chip" hidden></span>
            <button id="ss-acc-logout" class="ss-acc-logout" type="button" hidden>Log out</button>
          </div>
          <p id="ss-acc-note" class="ss-acc-note" hidden></p>
          <div class="ss-acc-actions">
            <button id="ss-acc-register" class="ss-connect" type="button">Register</button>
            <button id="ss-acc-login" class="ss-plain" type="button">Log in</button>
            <button id="ss-acc-link" class="ss-connect" type="button" hidden>Link this companion</button>
          </div>
          <form id="ss-acc-form" class="ss-acc-form" hidden>
            <input id="ss-acc-username" type="text" placeholder="Username" aria-label="Username" autocomplete="username" />
            <input id="ss-acc-password" type="password" placeholder="Password (min 10 chars)" aria-label="Password" autocomplete="current-password" />
            <input id="ss-acc-email" type="email" placeholder="Email (optional — reset only)" aria-label="Email, optional, for password reset only" autocomplete="email" hidden />
            <label id="ss-acc-remember-row" hidden><input id="ss-acc-remember" type="checkbox" /> Remember me</label>
            <div id="ss-acc-form-actions" class="ss-acc-form-actions">
              <button id="ss-acc-submit" class="ss-connect" type="submit">Submit</button>
              <button id="ss-acc-cancel" type="button">Cancel</button>
            </div>
          </form>
          <p id="ss-acc-msg" class="ss-acc-msg" hidden></p>
        </div>
      </div>
      </div>
      <div class="ss-panel" id="ss-panel-settings" role="tabpanel" aria-labelledby="ss-tab-settings" hidden>
      <div class="ss-radio-section">
        <h3>Radio</h3>
        <label class="ss-radio-row" id="ss-row-atten">
          <span>Attenuator</span>
          <select id="ss-atten">
            <option value="0">0 dB</option>
            <option value="-10">−10 dB</option>
            <option value="-20">−20 dB</option>
            <option value="-30">−30 dB</option>
          </select>
        </label>
        <label class="ss-radio-row" id="ss-row-exag">
          <span>Terrain exaggeration</span>
          <select id="ss-exag">${EXAGGERATION_STEPS.map((x) => `<option value="${x}">${x}×</option>`).join('')}</select>
        </label>
        <p class="ss-row-hint">Exaggeration shows which way the ground rises, not how steep it is. Only 1× reads true for a line of sight; ${DEFAULT_EXAGGERATION}× is what makes the relief of the Low Countries visible at all. The 3D view raises the ground.</p>
      </div>
      <div class="ss-radio-section">
        <h3>Publishing</h3>
        <button type="button" class="bk-manage bk-manage-boxed" id="ss-brokers-open">MQTT brokers<span aria-hidden="true">›</span></button>
        <p class="ss-hint">Where your receptions go. Add a broker of your own, or switch one off.</p>
      </div>
      <div class="ss-radio-section">
        <h3>Identity</h3>
        <label class="ss-check-row" id="ss-row-share-name">
          <input type="checkbox" id="ss-share-name" />
          <span>Introduce my node to targets</span>
        </label>
        <p class="ss-hint">Sends your companion's name and public key to nodes in direct range, once per auto-discover cycle, while a companion is your target. A MeshCore node answers a request only from a sender it already knows, so this is what lets the app ask a companion target about itself. Off: the app never transmits who you are.</p>
      </div>
      <div class="ss-theme-row">
        <span>Theme</span>
        <div id="ss-theme" class="ss-seg" role="group" aria-label="Theme">
          ${THEME_PREFS.map((p) => `<button type="button" data-theme-pref="${p}" aria-pressed="false">${THEME_LABELS[p]}</button>`).join('')}
        </div>
      </div>
      <div class="ss-version-section">
        <h3>Version</h3>
        <div class="ss-grp ss-version-row">
          <span class="ss-version">v${__APP_VERSION__}</span>
          <span id="ss-update-status" class="ss-update-status" hidden></span>
          <button id="ss-reload-btn" class="ss-reload" type="button">Reload app</button>
        </div>
      </div>
      </div>
      <div class="ss-panel" id="ss-panel-whatsnew" role="tabpanel" aria-labelledby="ss-tab-whatsnew" hidden>
        <div id="ss-whatsnew" class="ss-whatsnew-panel"></div>
      </div>
      <div class="ss-panel" id="ss-panel-about" role="tabpanel" aria-labelledby="ss-tab-about" hidden>
        <div class="ss-about-brand">
          <span class="ss-about-mark" aria-hidden="true">
            <svg width="28" height="28" viewBox="0 0 512 512" fill="none">
              <polygon points="424,256 340,111 172,111 88,256 172,401 340,401" stroke="var(--ch-accent)" stroke-width="18" stroke-linejoin="round"/>
              <g stroke-width="20" stroke-linecap="round">
                <path d="M326 168 A112 112 0 0 1 326 344" stroke="var(--ch-sig-cool)"/>
                <path d="M186 168 A112 112 0 0 0 186 344" stroke="var(--ch-sig-cool)"/>
              </g>
              <circle cx="256" cy="256" r="30" fill="var(--ch-sig-hot)"/>
            </svg>
          </span>
          <div>
            <div class="ss-about-name">${APP_NAME}</div>
            <div class="ss-version">v${__APP_VERSION__}</div>
          </div>
        </div>
        <p class="ss-about-desc">Hunt MeshCore nodes by their radio signal. Your logged receptions build a shared coverage map. Built by amateur-radio operators.</p>
        <p class="ss-about-desc" id="ss-about-shared"></p>
        <nav class="ss-about-links">
          <button type="button" id="ss-about-howto">
            <span class="ss-link-title">How it works</span>
            <span class="ss-link-desc">Re-open the walkthrough of the map, controls and what gets logged.</span>
          </button>
          <a href="https://mesh-hunter.eu/faq.html" target="_blank" rel="noopener">
            <span class="ss-link-title">FAQ</span>
            <span class="ss-link-desc">Short answers about mapping, hunting, accounts and what the map shows.</span>
          </a>
          <a href="https://map.mesh-hunter.eu" target="_blank" rel="noopener">
            <span class="ss-link-title">Shared coverage map</span>
            <span class="ss-link-desc">Where MeshCore nodes have been heard, pooled from every hunter.</span>
          </a>
          <a href="https://mesh-hunter.eu" target="_blank" rel="noopener">
            <span class="ss-link-title">mesh-hunter.eu</span>
            <span class="ss-link-desc">The project — what it is and how to take part.</span>
          </a>
          <a href="https://github.com/efiten/core-hunter" target="_blank" rel="noopener">
            <span class="ss-link-title">Source &amp; issues on GitHub</span>
            <span class="ss-link-desc">Browse the code, report a bug, or request a feature.</span>
          </a>
        </nav>
        <p class="ss-about-disclaimer">${SPLASH_DISCLAIMER}</p>
      </div>
    </div>`

  // Reload drops the live BLE/MQTT session on purpose — it's the deliberate
  // way to pick up a new build now that pull-to-refresh is disabled (#132).
  el('ss-reload-btn').addEventListener('click', () => location.reload())

  // Showing the tab *is* the acknowledgement, so this runs on tab activation
  // rather than on a click: the sheet can open straight onto it
  // (initialSettingsTab), and that path has to clear the dot too.
  async function showWhatsNew() {
    const panel = el('ss-whatsnew')
    // The newest entry's id, not the running version (#422): the seen-state is
    // a position in the notes now, so a release that adds nothing user-visible
    // must not silently mark the notes read. #429 made this a tab, so there is
    // no button to toggle and no early return -- reaching here IS the open.
    saveChangelogSeen(whatsNewEntries && whatsNewEntries[0] ? whatsNewEntries[0].id : '')
    refreshWhatsNewBadge()
    try {
      renderWhatsNew(panel, await loadEntries(), whatsNewSeen)
    } catch (_) {
      // Offline with the chunk not yet cached. The link still works once the
      // connection is back, and the panel says so rather than staying blank.
      panel.replaceChildren()
      const msg = document.createElement('a')
      msg.className = 'wn-more'
      msg.href = RELEASES_URL
      msg.target = '_blank'
      msg.rel = 'noopener'
      msg.textContent = 'Changelog unavailable offline — read the releases on GitHub'
      panel.appendChild(msg)
    }
  }

  el('ss-conn-btn').addEventListener('click', () => {
    if (state.connected) {
      disconnectAll()
      closeSheet(sheet, el('settings-btn'))
    } else {
      state.wakeLock.enable()
      connectAll()
    }
  })
  refreshConnState()

  // Introduce my node to targets (#576): a checkbox, saved on change, and the
  // row says when it is on. It does not reach the menu button since #635: the
  // button's tint is for a setting that changes the measurement.
  const share = el('ss-share-name')
  share.checked = state.shareName
  const syncShareRow = () => el('ss-row-share-name').classList.toggle('active', state.shareName)
  syncShareRow()
  share.addEventListener('change', () => {
    state.shareName = share.checked
    saveShareName(state.shareName)
    syncShareRow()
    refreshSettingsIndicator()
  })

  const atten = el('ss-atten')
  atten.value = String(state.attenuatorDb)
  const syncAttenRow = () => el('ss-row-atten').classList.toggle('active', (Number(atten.value) || 0) !== 0)
  syncAttenRow()
  const exag = el('ss-exag')
  exag.value = String(state.exaggeration)
  const syncExagRow = () => el('ss-row-exag').classList.toggle('active', Number(exag.value) !== DEFAULT_EXAGGERATION)
  syncExagRow()
  exag.addEventListener('change', () => {
    state.exaggeration = Number(exag.value) || DEFAULT_EXAGGERATION
    saveExaggeration(state.exaggeration)
    applyExaggeration()
    syncExagRow()
    refreshSettingsIndicator()
  })
  atten.addEventListener('change', () => {
    state.attenuatorDb = Number(atten.value) || 0
    saveAttenuator(state.attenuatorDb)
    if (state.map) state.map.setAttenuator(state.attenuatorDb)
    syncAttenRow()
    refreshSettingsIndicator()
  })

  const seg = el('ss-theme')
  syncThemeSeg()
  seg.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-theme-pref]')
    if (!btn) return
    state.themePref = btn.dataset.themePref
    saveThemePref(state.themePref)
    applyTheme()
    syncThemeSeg()
  })


  el('ss-close').addEventListener('click', () => closeSheet(sheet, el('settings-btn')))

  // The brokers page lives inside the settings sheet (#554), so a tap in it is
  // a tap inside the sheet for the outside-click dismissal below.
  state.brokerSheet = createBrokerSheet({
    root: el('broker-page'),
    getBrokers: allBrokers,
    getStatus: brokerStatusOf,
    onToggle: toggleBroker,
    onSave: saveBroker,
    onRemove: removeBroker,
    presets: presetsFrom(getConfig()),
  })
  el('ss-mqtt-manage').addEventListener('click', () => state.brokerSheet.open())
  el('ss-brokers-open').addEventListener('click', () => state.brokerSheet.open())

  // Tab switching (#203): one panel at a time. All panels stay in the DOM so
  // each keeps its own scroll position independently.
  settingsSelectTab = function selectTab(which) {
    for (const k of ['status', 'settings', 'whatsnew', 'about']) {
      const on = k === which
      el('ss-tab-' + k).classList.toggle('active', on)
      el('ss-tab-' + k).setAttribute('aria-selected', String(on))
      el('ss-panel-' + k).classList.toggle('active', on)
      el('ss-panel-' + k).hidden = !on
    }
    // Not awaited: the tab is already switched and the panel renders into
    // itself when the chunk lands. Its own catch handles the offline case, so
    // there is no rejection to leak.
    if (which === 'whatsnew') void showWhatsNew()
  }
  el('ss-tab-status').addEventListener('click', () => settingsSelectTab('status'))
  el('ss-tab-settings').addEventListener('click', () => settingsSelectTab('settings'))
  el('ss-tab-whatsnew').addEventListener('click', () => settingsSelectTab('whatsnew'))
  el('ss-tab-about').addEventListener('click', () => settingsSelectTab('about'))

  // Replaces the old topbar "?" button (#281): closes the sheet so the
  // walkthrough it re-opens isn't hidden behind it.
  el('ss-about-howto').addEventListener('click', () => {
    closeSheet(el('settings-sheet'), el('settings-btn'))
    state.showOnboarding = true
    refreshSplash()
  })

  let accFormMode = null // 'login' | 'register'

  function openAccForm(mode) {
    accFormMode = mode
    el('ss-acc-form').hidden = false
    el('ss-acc-email').hidden = mode !== 'register'
    el('ss-acc-remember-row').hidden = mode !== 'login'
    el('ss-acc-msg').hidden = true
    el('ss-acc-username').value = ''
    el('ss-acc-password').value = ''
    el('ss-acc-email').value = ''
    el('ss-acc-submit').textContent = submitLabelForMode(mode)
  }
  function closeAccForm() {
    el('ss-acc-form').hidden = true
    accFormMode = null
  }
  function accMsg(text, ok) {
    const m = el('ss-acc-msg'); m.textContent = text; m.hidden = false
    m.classList.toggle('ok', !!ok)
  }

  el('ss-acc-login').addEventListener('click', () => openAccForm('login'))
  el('ss-acc-register').addEventListener('click', () => {
    if (!state.connected || !state.rxPubkey) {
      accMsg('Connect a companion first — registration links it to your account.')
      el('ss-acc-msg').hidden = false
      return
    }
    openAccForm('register')
  })
  el('ss-acc-cancel').addEventListener('click', closeAccForm)

  // Keep the submit button reachable once the on-screen keyboard opens — the
  // settings sheet is a full-page scrollable overlay with no viewport-resize
  // handling, so the keyboard can otherwise cover the actions/error row.
  for (const id of ['ss-acc-username', 'ss-acc-password']) {
    el(id).addEventListener('focus', () => {
      setTimeout(() => el('ss-acc-form-actions').scrollIntoView({ block: 'nearest' }), 300)
    })
  }

  el('ss-acc-link').addEventListener('click', async () => {
    if (!state.rxPubkey) return
    const short = state.rxPubkey.slice(0, 12) + '…'
    accMsg(`Linking companion ${short}…`)
    const sign = companionSign()
    const proof = sign && await companionProof({ pubkeyHex: state.rxPubkey, sign })
    if (!proof) { accMsg('The companion did not sign. Keep it connected and try again.'); return }
    const r = await postAuth('/api/auth/link-companion', buildLinkBody(state.rxPubkey, proof))
    if (r.ok) { await refreshAccount(); accMsg('Companion linked.', true) }
    else if (r.status === 401) accMsg('Log in first.')
    else if (r.status === 409 && r.data.error === 'too_many_companions') accMsg('This account already has 20 companions, the maximum.')
    else if (r.status === 409) accMsg('This companion is already linked to another account.')
    else if (r.status === 429) accMsg('Too many attempts — wait a minute.')
    else if (r.status === 403) accMsg('The companion signature was not accepted. Try again.')
    else accMsg('Linking failed — check your connection.')
  })

  el('ss-acc-logout').addEventListener('click', async () => {
    const r = await postAuth('/api/auth/logout', {})
    if (r.ok) {
      closeAccForm()
      await refreshAccount()
      accMsg('Logged out.', true)
    } else {
      accMsg('Logout failed — check your connection.')
    }
  })

  el('ss-acc-form').addEventListener('submit', async (e) => {
    e.preventDefault()
    const username = el('ss-acc-username').value.trim()
    const password = el('ss-acc-password').value

    if (accFormMode === 'login') {
      const remember = el('ss-acc-remember').checked
      const r = await postAuth('/api/auth/login', buildLoginBody({ username, password, remember }))
      if (r.ok) { closeAccForm(); await refreshAccount() }
      else if (r.status === 401) accMsg('Wrong username or password.')
      else if (r.status === 403) accMsg('This account is disabled.')
      else if (r.status === 429) accMsg('Too many attempts — wait a minute.')
      else accMsg('Login failed — check your connection.')
      return
    }
    if (accFormMode === 'register') {
      const email = el('ss-acc-email').value
      const errs = validateRegistration({ username, password, companionPubkey: state.rxPubkey })
      if (errs.length) {
        accMsg(errs.includes('password_too_short') ? 'Password must be at least 10 characters.'
             : errs.includes('username_invalid') ? 'Enter a username.'
             : 'Connect a companion first.')
        return
      }
      const sign = companionSign()
      const proof = sign && await companionProof({ pubkeyHex: state.rxPubkey, sign })
      if (!proof) { accMsg('The companion did not sign. Keep it connected and try again.'); return }
      const r = await postAuth('/api/auth/register',
        buildRegisterBody({ username, password, email, companionPubkey: state.rxPubkey, proof }))
      if (r.ok) {
        closeAccForm()
        await refreshAccount()
        // Registering gives you the hunter role, and there is no self-service
        // path past it (#316) — the web map degrades every other hunter's data
        // to 24 h / ~1 km / anonymised until an admin verifies you as a member.
        // "Filter to it" is not decoration: /api/heatmap only exempts your own
        // rows when the request names exactly one hunter you own, and the web's
        // cold default is the heatmap, so unfiltered your own captures are
        // windowed too (server/internal/httpapi/api.go).
        accMsg("Account created — you are a hunter: on the web map, filter to your own companion to see its captures in full. Seeing other hunters in full needs an admin to verify you as a member.", true)
      }
      else if (r.status === 409 && r.data.error === 'companion_taken') accMsg('This companion is already linked to another account.')
      else if (r.status === 409) accMsg('That username is taken.')
      else if (r.status === 403 && r.data.error === 'companion_proof_invalid') accMsg('The companion signature was not accepted. Try again.')
      else if (r.status === 429) accMsg('Too many attempts — wait a minute.')
      else accMsg('Registration failed — check your connection.')
      return
    }
  })

  refreshAccount()
}

// Fetch the deployed version (no-store so we always see the live file) and, if
// it's newer than the running build, surface an "update available" hint and
// flag the reload button. Failure (dev server, offline) is silent — the button
// still reloads on demand. Runs at start, where it feeds the news dot on the
// menu button (#635), and again when the Settings sheet opens.
async function checkForUpdate() {
  let latest = null
  try {
    latest = parseVersion(await (await fetch('/version.json', { cache: 'no-store' })).text())
  } catch { /* offline / dev server — leave as up-to-date */ }
  const stale = isUpdateAvailable(__APP_VERSION__, latest)
  state.updateAvailable = stale
  refreshSettingsIndicator()
  const status = el('ss-update-status')
  const btn = el('ss-reload-btn')
  if (!status || !btn) return
  status.textContent = stale ? `v${latest} available` : ''
  status.hidden = !stale
  btn.classList.toggle('ss-reload-update', stale)
}

// ---------------------------------------------------------------------------
// "What's new" — release notes in their own Settings tab (#284, #421, #422)
// ---------------------------------------------------------------------------

// How many entries the panel lists. The rest are one tap away on GitHub.
const WHATSNEW_LIMIT = 10
const RELEASES_URL = 'https://github.com/efiten/core-hunter/releases'
const FEEDBACK_URL = 'https://github.com/efiten/core-hunter/issues/new'

let whatsNewEntries = null

// changelog.json is imported dynamically so it lands in its own chunk. Unlike
// the CHANGELOG.md it replaced, it is now loaded at boot rather than on first
// open: the dot has to know whether the newest entry is the acknowledged one,
// which is a question about the file, not about two version strings. Curated
// entries are a few kB where the raw changelog was 16.
async function loadEntries() {
  if (!whatsNewEntries) {
    whatsNewEntries = (await import('../changelog.json')).default
  }
  return whatsNewEntries
}

// Built as DOM rather than innerHTML: the entries are hand-written prose from a
// file in the repo, and prose is rendered as text.
function renderWhatsNew(panel, entries, seen) {
  const fresh = unseenEntryCount(entries, seen)
  panel.replaceChildren()

  // Above the entries, not below them (#422): a reader who has just been told
  // what changed is the one most likely to have an opinion about it, and a
  // link under ten entries is a link nobody scrolls to.
  const ask = document.createElement('a')
  ask.className = 'wn-feedback'
  ask.href = FEEDBACK_URL
  ask.target = '_blank'
  ask.rel = 'noopener'
  ask.textContent = 'Found a bug, or want something? Open an issue on GitHub'
  panel.appendChild(ask)

  entries.slice(0, WHATSNEW_LIMIT).forEach((entry, i) => {
    const head = document.createElement('h4')
    head.className = 'wn-version'
    head.textContent = entry.title
    if (i < fresh) {
      const tag = document.createElement('span')
      tag.className = 'wn-new'
      tag.textContent = 'new'
      head.appendChild(tag)
    }
    panel.appendChild(head)

    const meta = document.createElement('div')
    meta.className = 'wn-meta'
    const date = document.createElement('span')
    date.className = 'wn-date'
    date.textContent = entry.date || ''
    meta.appendChild(date)
    const where = whereLabel(entry.where)
    if (where) {
      const tag = document.createElement('span')
      tag.className = 'wn-where'
      tag.textContent = where
      meta.appendChild(tag)
    }
    panel.appendChild(meta)

    const body = document.createElement('p')
    body.className = 'wn-body-text'
    body.textContent = entry.body || ''
    panel.appendChild(body)
  })

  const more = document.createElement('a')
  more.className = 'wn-more'
  more.href = RELEASES_URL
  more.target = '_blank'
  more.rel = 'noopener'
  more.textContent = 'Full technical history on GitHub'
  panel.appendChild(more)
}

// The dot is on the What's new tab, and the same unread state puts the news
// dot on the menu button (#421, #635): that button is the only signal there is
// before the sheet is open. Reads storage rather than `whatsNewSeen` so
// acknowledging clears both within the same session.
function refreshWhatsNewBadge() {
  const unseen = hasUnseenEntries(whatsNewEntries, loadChangelogSeen())
  el('ss-whatsnew-dot').hidden = !unseen
  el('ss-tab-whatsnew').setAttribute(
    'aria-label',
    unseen ? "What's new — updated since you last looked" : "What's new",
  )
  state.unseenChangelog = unseen
  refreshSettingsIndicator()
}

// ---------------------------------------------------------------------------
// View cycling — layer mode + 2D/3D merged into one 5-state FAB (#258)
// ---------------------------------------------------------------------------
// Was two FABs (layer-toggle: both/points/hex · mode3d-toggle: 2D/3D, #147
// phase 2) — merged into VIEW_STATES' 5-state cycle (maplayers.js) to free a
// FAB slot. Persisted like the sound mode; unknown/corrupt storage falls back
// to auto/2D (index 1), the app's cold default — see loadViewIndex in
// settings.js (guarded + unit-tested, #338).

function saveViewIndex(i) {
  try { localStorage.setItem('core-hunter-view', viewKey(VIEW_STATES[i])) } catch (_) {}
}

let viewIdx = loadViewIndex()

// One glyph per VIEW_STATES entry. The 2D glyphs are the original flat layer
// icons; the 3D glyphs are drawn isometrically so 2D vs 3D reads at a glance
// without a separate icon, not just the tilted map behind the FAB.
const VIEW_ICONS = {
  points2d: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true">
    <circle cx="10" cy="5" r="1.8" fill="currentColor" stroke="none"/>
    <circle cx="5" cy="14" r="1.8" fill="currentColor" stroke="none"/>
    <circle cx="15" cy="14" r="1.8" fill="currentColor" stroke="none"/>
  </svg>`,
  // Hexagon (the hex-heatmap glyph) with a point dot inside — visually
  // combines the other two modes' glyphs instead of reusing a generic
  // stacked-layers icon that doesn't read as "points + hex together".
  auto2d: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true">
    <polygon points="10,2 17,6 17,14 10,18 3,14 3,6"/>
    <circle cx="10" cy="10" r="2.2" fill="currentColor" stroke="none"/>
  </svg>`,
  // Isometric hex-prism outline — reads as the extruded hex bars this state
  // draws (formerly the 2D/3D FAB's own "3D" glyph).
  hex3d: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true">
    <path d="M10 2l7 4v8l-7 4-7-4V6z"/>
    <path d="M3 6l7 4 7-4M10 10v8"/>
  </svg>`,
  // Three standing pillars of varying height on a ground line — the 3D twin
  // of points2d's three flat dots (#308's pillar markers, one per reception).
  points3d: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true">
    <line x1="3" y1="16" x2="17" y2="16" stroke-width="1.2" opacity="0.6"/>
    <line x1="6" y1="16" x2="6" y2="10"/>
    <line x1="10" y1="16" x2="10" y2="6"/>
    <line x1="14" y1="16" x2="14" y2="11"/>
    <circle cx="6" cy="10" r="1.3" fill="currentColor" stroke="none"/>
    <circle cx="10" cy="6" r="1.3" fill="currentColor" stroke="none"/>
    <circle cx="14" cy="11" r="1.3" fill="currentColor" stroke="none"/>
  </svg>`,
  // Faded hex-prism outline with one solid pillar standing inside — the 3D
  // twin of auto2d's hex-outline-plus-center-dot.
  auto3d: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
    <path d="M10 3l6 3.5v7L10 17l-6-3.5v-7z" opacity="0.55"/>
    <line x1="10" y1="17" x2="10" y2="8" stroke-width="1.6"/>
    <circle cx="10" cy="8" r="1.6" fill="currentColor" stroke="none"/>
  </svg>`,
}
function updateViewIcon() {
  const key = viewKey(VIEW_STATES[viewIdx])
  // Ring shows the cycle position (#259) — 5 states, filled up through viewIdx.
  // `|| ''` so a state added without an icon degrades to a bare ring rather
  // than writing the string "undefined" into the button.
  el('layer-toggle').innerHTML = fabRingSvg(viewIdx, VIEW_STATES.length) + (VIEW_ICONS[key] || '')
  el('layer-toggle').setAttribute('aria-label', `View: ${VIEW_LABELS[key]}`)
}

function cycleView() {
  viewIdx = nextViewIndex(viewIdx)
  saveViewIndex(viewIdx)
  updateViewIcon()
  const { mode, mode3D } = VIEW_STATES[viewIdx]
  if (state.map) state.map.setView(mode, mode3D)
}

// ---------------------------------------------------------------------------
// Node-position layer (#197)
// ---------------------------------------------------------------------------

// Registry nodes that know their own position, fetched once per session and
// filtered to the viewport client-side (AGENTS.md §7: no per-packet API calls).
// Two registry shapes answer this: our nameresolver's /positions, and — for a
// CoreScope resolver, which has no such route — its paged /api/nodes (#418).
// A resolver that answers neither just contributes nothing.
// Three stops since #603 (nodeposmode.js): off / positions / positions +
// reach, persisted like the sound mode so the layer a hunter drives with
// comes back with the next session.
let nodePosMode = 'off', nodePosAttempted = false, nodePosCount = 0
// The same fetch feeds attribution by reach (#661), which the HUD and the
// ticker need whether the layer is on or not, so it also runs at start-up.
// One { resolver, nodes, answered } per resolver asked, nodes [] for one that
// has not answered, since the candidates are those of the companion's SF only.
// A resolver latches once it has answered, each on its own.
let registryLists = []
function rebuildAttributionIndex() {
  state.attrIndex = registryIndex(candidateNodes(registryLists, state.sf))
}
try { nodePosMode = parseNodePosMode(localStorage.getItem('core-hunter-nodepos')) } catch (_) {}
function saveNodePosMode(m) {
  try { localStorage.setItem('core-hunter-nodepos', m) } catch (_) {}
}
const nodePosOn = () => nodePosMode !== 'off'

// Every resolver is its own request, folded in when it settles: a resolver on
// another SF that is slow, or never answers, holds back neither the nodes of
// one that answered nor the connect retry of the companion's SF (AGENTS.md
// §5.4 items 3 and 4). Asked one after the other, merged at the end, the HUD
// named nothing until the slowest resolver of the load had settled.
// A resolver with a request out is never asked twice: toggling the layer off
// and on during a slow fetch used to start a second concurrent load, and a
// failing second pass would clobber a successful first one, leaving an empty
// layer under a "no registry data" line that was not true.
// The line is re-applied when a request starts and when it settles, whichever
// caller started it: the start-up, the connect retry (#661) or the FAB. A
// connect retry that answers after a failed start-up has to take the line
// down, and one still out means nothing is known yet (§5.4 item 3).
// registryLoadPlan picks the resolvers in scope that have not answered: every
// one at start-up and from the FAB, the companion's SF on connect. It asks the
// ones not out now and names the ones out; loadNodePositions joins those.
const registryOut = new Map()
const configuredResolvers = () => (getConfig() && getConfig().resolvers) || []
function planRegistryLoad(companionSf) {
  return registryLoadPlan(configuredResolvers(), registryLists, [...registryOut.keys()], companionSf)
}
function loadNodePositions(companionSf = null) {
  const plan = planRegistryLoad(companionSf)
  if (plan.ask.length) {
    registryLists = plan.lists
    for (const r of plan.ask) registryOut.set(r, fetchNodePositions(r))
    applyNodePosNotices()
  }
  return Promise.all([...plan.ask, ...plan.wait].map((r) => registryOut.get(r)))
}

// Loads again the registries of the companion's SF that have not answered. It
// asks the ones not out at once. One still out may yet fail, so it waits for
// that one before asking again: joining it would lose the retry when it does
// (AGENTS.md §5.4 item 3). Each one it waits for plans again when it settles,
// on its own: a slow resolver of the same SF holds back nothing but itself. A
// resolver on another SF, out or answered, does not count (§5.4 item 4).
function retryNodePositions(companionSf) {
  const { wait } = planRegistryLoad(companionSf)
  const now = loadNodePositions(companionSf)
  const again = () => loadNodePositions(companionSf)
  return Promise.all([now, ...wait.map((r) => registryOut.get(r).then(again, again))])
}

// One resolver's positioned nodes, whichever shape it speaks. /positions first
// because it is one request for the whole registry; the paged collection is the
// fallback for a resolver that 404s it. Returns null when the resolver answered
// nothing at all, which is what separates "unreachable" from "empty" below.
async function fetchRegistry(resolverUrl) {
  const direct = positionsUrl(resolverUrl)
  if (direct) {
    const res = await fetch(direct).catch(() => null)
    if (res && res.ok) return normalizeNodes(await res.json())
  }
  const rows = []
  for (let page = 0; page < MAX_REGISTRY_PAGES; page++) {
    const url = nodesPageUrl(resolverUrl, page * REGISTRY_PAGE)
    if (!url) return null
    const res = await fetch(url).catch(() => null)
    if (!res || !res.ok) return page === 0 ? null : rows
    const j = await res.json()
    const got = Array.isArray(j && j.nodes) ? j.nodes.length : 0
    rows.push(...normalizeNodes(j))
    // Against the row count of the page, not the count after dropping
    // unplottable rows: a page full of nodes with no position is still a full
    // page, and stopping there would cut the walk short of the ones that have.
    if (!morePages(got, page)) break
  }
  return rows
}

// One resolver's request, folded into the lists when it settles. The promise
// registryOut keeps settles only once the resolver is no longer out, so a
// caller that waited on it and then plans again asks it again if it failed.
function fetchNodePositions(resolver) {
  const request = (async () => {
    const list = { resolver, nodes: [], answered: false }
    try {
      const nodes = await fetchRegistry(resolver.url)
      if (nodes !== null) {
        list.nodes = drawableNodes(nodes)
        list.answered = true
      }
    } catch (_) {
      // resolver unreachable or answered something unparseable — skip it
    }
    foldRegistryList(list)
  })()
  return request.finally(() => {
    registryOut.delete(resolver)
    applyNodePosNotices()
  })
}

function foldRegistryList(list) {
  // Only a resolver that answered latches. One that was unreachable is a
  // transient failure, not an empty registry: latching it would pin its part
  // of the layer, and its SF's attribution, empty for the whole session, with
  // no retry when connectivity comes back.
  registryLists = mergeRegistryLists(registryLists, [list])
  nodePosAttempted = true
  const byPubkey = new Map()
  for (const l of registryLists) {
    for (const n of l.nodes) byPubkey.set(String(n.pubkey).toLowerCase(), n)
  }
  nodePosCount = byPubkey.size
  // Attribution counts the companion's SF; the layer draws every SF.
  rebuildAttributionIndex()
  if (state.map) state.map.setNodePositions([...byPubkey.values()])
}

// The one line the node-position layer writes over the map: why nothing could
// be drawn. The glyph meaning is in the marker popup (#631), and nothing over
// the map repeats that positions are inferred (#662); the splash and About say
// that. The decision is nodeposnotice.js's, under test.
function applyNodePosNotices() {
  // "Nothing came back" and "nobody answered" both mean nothing can be drawn,
  // and both are only knowable once a load has finished with no other one out
  // (registryKnownEmpty, #307).
  const registryEmpty = registryKnownEmpty({
    attempted: nodePosAttempted, loading: registryOut.size > 0, count: nodePosCount,
    resolvers: configuredResolvers().length,
  })
  // It explains why the map is blank, so it does not fade: the reason has to
  // stay for as long as the state does.
  const { key } = nodePosNotice({ on: nodePosOn(), registryEmpty })
  const keyEl = el('nodepos-key')
  keyEl.textContent = nodePosKeyText({ registryEmpty })
  keyEl.hidden = !key
}

// Terrain (#396): the 3D view raises it, at this exaggeration. The map draws
// hillshade and the relief mesh in 3D once the DEM tiles are in (terrain.js);
// in 2D there is nothing to raise, so nothing is drawn.
function applyExaggeration() {
  if (state.map) state.map.setExaggeration(state.exaggeration)
}

// The FAB's icon stays; the ring shows the stop (#259), like the sound FAB,
// with off as the one state that fills nothing (#373).
const NODEPOS_ICON = el('nodepos-toggle') ? el('nodepos-toggle').innerHTML : ''
function updateNodePosIcon() {
  const btn = el('nodepos-toggle')
  const idx = NODEPOS_MODES.indexOf(nodePosMode)
  btn.innerHTML = fabRingSvg(idx, NODEPOS_MODES.length, { offIndex: NODEPOS_MODES.indexOf('off') }) + NODEPOS_ICON
  btn.setAttribute('aria-label', NODEPOS_LABELS[nodePosMode])
  btn.setAttribute('aria-pressed', String(nodePosOn()))
  btn.classList.toggle('on', nodePosOn())
}

// Applies the mode: the notice, the map's layer, and a load of the registries
// that have not answered yet. A tap and a restored mode at start-up take one
// path.
async function applyNodePosMode() {
  updateNodePosIcon()
  applyNodePosNotices()
  if (state.map) state.map.setNodeLayer(nodePosMode)
  // The count is only known after the fetch; loadNodePositions re-applies the
  // key when it settles, so "no registry data" and "worked, nothing in view"
  // do not look alike.
  if (nodePosOn()) await loadNodePositions()
}

async function cycleNodePositions() {
  nodePosMode = nextNodePosMode(nodePosMode)
  saveNodePosMode(nodePosMode)
  await applyNodePosMode()
}

// ---------------------------------------------------------------------------
// Sound modes (#145, collapsed to 3 states per #255) — off / rxtx / full,
// cycled by the sound FAB
// ---------------------------------------------------------------------------

const sound = createSoundEngine()

// Icon shows the CURRENT mode, same convention as the layer/2D-3D FABs:
// slashed speaker (off), speaker + one wave (rxtx — pings/tx only), music
// note (full — soundbed + generative music + pings/tx; a radio-station icon
// is a planned addition once #256 lands).
const SOUND_SPEAKER = '<path d="M4 8h3l4-3v10l-4-3H4z"/>'
const SOUND_ICONS = {
  off: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
    ${SOUND_SPEAKER}<line x1="13.5" y1="7.5" x2="17.5" y2="12.5"/><line x1="17.5" y1="7.5" x2="13.5" y2="12.5"/>
  </svg>`,
  rxtx: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
    ${SOUND_SPEAKER}<path d="M13.5 7.5a4.2 4.2 0 0 1 0 5"/>
  </svg>`,
  full: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
    <path d="M7 15.5V5l9-1.5V14"/><circle cx="5" cy="15.5" r="2"/><circle cx="14" cy="14" r="2"/>
  </svg>`,
}
// FAB-rail label grammar (#539): every rail button is labelled "Name: state"
// (binary toggles carry their state in aria-pressed instead). The rail had
// three grammars at once — "Discover", "Auto-discover: on", "Toggle sound
// (off)" — and this is the one that survived.
const SOUND_LABELS = {
  off: 'Sound: off',
  rxtx: 'Sound: reception and transmit cues',
  full: 'Sound: full (soundbed, music, cues)',
}

function updateSoundIcon() {
  const btn = el('sound-toggle')
  // Ring shows the cycle position (#259), same as the layer and compass FABs —
  // off/rxtx/full is a 3-state cycle, which is exactly what fabring.js says
  // earns one. Without it this FAB was the one multi-state control whose next
  // tap you could not predict.
  // offIndex (#373, #620): 'off' is index 0 of the cycle but it is neither a
  // progress position nor a segment, so the ring is empty there and rx-tx is
  // half of it. Node positions passes it too -- the compass and view FABs have
  // on states at index 0.
  const idx = SOUND_MODES.indexOf(state.soundMode)
  btn.innerHTML = fabRingSvg(idx, SOUND_MODES.length, { offIndex: SOUND_MODES.indexOf('off') }) + SOUND_ICONS[state.soundMode]
  btn.setAttribute('aria-label', SOUND_LABELS[state.soundMode])
  btn.classList.toggle('on', state.soundMode !== 'off')
}

function cycleSound() {
  state.soundMode = nextSoundMode(state.soundMode)
  saveSoundMode(state.soundMode)
  sound.setMode(state.soundMode)   // the FAB tap is the user gesture Web Audio needs
  updateSoundIcon()
}

// ---------------------------------------------------------------------------
// Compass mode (map follow toggle) — pwa only
// ---------------------------------------------------------------------------

// The cycle (#116, #403): static → tap → follow (auto-centre, north up) → tap
// → follow + heading (map turns with the device; the GPS course takes over
// by itself once driving, autoSource) → tap → static. Panning also drops to
// static; a two-finger rotate gesture takes over rotation manually and
// leaves heading mode, after which nothing switches sensors until the mode
// is cycled back.
//
// The FAB icon previews the state a tap will PRODUCE (via nextCompassState),
// not the current one — so it reads as an action. 'driving' is never a
// preview (the sensor switches by itself), but it is the current-state label.
const COMPASS_ICONS = {
  static: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <circle cx="10" cy="10" r="4"/>
    <line x1="10" y1="1" x2="10" y2="4"/>
    <line x1="10" y1="16" x2="10" y2="19"/>
    <line x1="1" y1="10" x2="4" y2="10"/>
    <line x1="16" y1="10" x2="19" y2="10"/>
    <line x1="4" y1="16" x2="16" y2="4"/>
  </svg>`,
  following: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true">
    <circle cx="10" cy="10" r="4"/>
    <line x1="10" y1="1" x2="10" y2="4"/>
    <line x1="10" y1="16" x2="10" y2="19"/>
    <line x1="1" y1="10" x2="4" y2="10"/>
    <line x1="16" y1="10" x2="19" y2="10"/>
  </svg>`,
  heading: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true">
    <polygon points="10,2 15,17 10,13.2 5,17" fill="currentColor" stroke="none"/>
  </svg>`,
  driving: `<svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <polyline points="5,11 10,6 15,11"/>
    <polyline points="5,16 10,11 15,16"/>
  </svg>`,
}
const COMPASS_LABELS = {
  following: 'Compass: north up',
  heading: 'Compass: heading',
  driving: 'Compass: heading (GPS course while driving)',
  static: 'Compass: off',
}

let compassState = { follow: true, source: null }
function updateCompassIcon() {
  // Icon = the state a tap produces (preview); label = the CURRENT state,
  // "Name: state" like the rest of the rail (#539). Ring = the stop of the
  // cycle (#259): heading and driving share one, static is outside it.
  el('recenter-btn').innerHTML = fabRingSvg(compassRingIndex(compassState), COMPASS_RING_STOPS) + COMPASS_ICONS[compassGlyph(nextCompassState(compassState))]
  el('recenter-btn').setAttribute('aria-label', COMPASS_LABELS[compassGlyph(compassState)])
  // The look-ahead offset follows the state (#403): on while the map is
  // oriented to travel, centred otherwise. Set here, the one place every
  // state change passes through, so the camera and the button never disagree.
  if (state.map) state.map.setLookAhead(orientedToTravel(compassState) ? (h) => lookAheadPadding(h, true) : null)
}

// switchCompassSource swaps the rotation sensor under a live heading mode
// (#403): the listeners follow, the state follows, the icon follows. The
// device compass was granted at the tap that entered heading mode, so
// re-enabling it here needs no gesture.
function switchCompassSource(next) {
  if (compassState.source === 'device') disableHeadingRotation()
  if (compassState.source === 'course') disableCourseRotation()
  compassState.source = next
  if (next === 'course') enableCourseRotation()
  if (next === 'device') enableHeadingRotation().catch(() => {})
  updateCompassIcon()
}

// Device-heading rotation. iOS only hands out DeviceOrientation after an
// explicit permission request from a user gesture, so enabling happens inside
// the compass-button click handler. Android's compass-grade reading comes
// from deviceorientationabsolute; iOS uses webkitCompassHeading (see
// rotation.js).
const ORIENTATION_EVENT = typeof window !== 'undefined' && 'ondeviceorientationabsolute' in window
  ? 'deviceorientationabsolute' : 'deviceorientation'
let orientationHandler = null
async function enableHeadingRotation() {
  if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
    try {
      if (await DeviceOrientationEvent.requestPermission() !== 'granted') return false
    } catch { return false }
  }
  listenCompassForArrow()
  if (orientationHandler) return true
  orientationHandler = (e) => {
    const h = compassHeading(e)
    if (h != null && state.map) state.map.setBearing(bearingForHeading(h))
  }
  window.addEventListener(ORIENTATION_EVENT, orientationHandler)
  return true
}
function disableHeadingRotation() {
  if (!orientationHandler) return
  window.removeEventListener(ORIENTATION_EVENT, orientationHandler)
  orientationHandler = null
}

// GPS-course rotation ("driving mode", #242) — steadier than the
// magnetometer while actually driving. No permission prompt needed (GPS is
// already active); applyCourseHeading is called from startGpsWatch's onFix
// whenever this mode is active, holding the last known heading across the
// null/NaN readings devices report while stationary and gating out
// low-speed course jitter (see resolveCourseHeading).
let lastCourseHeading = null
function enableCourseRotation() { lastCourseHeading = null; return true }
function disableCourseRotation() { lastCourseHeading = null }
function applyCourseHeading(heading, speed) {
  const resolved = resolveCourseHeading(heading, lastCourseHeading, speed)
  if (!Number.isFinite(resolved) || !state.map) return
  lastCourseHeading = resolved
  state.map.setBearing(bearingForHeading(resolved))
}

// ---------------------------------------------------------------------------
// Isolate-sender event
// ---------------------------------------------------------------------------

// The current target selection as a Set of lowercased ids (or null when empty),
// passed to the map + target list for membership highlighting (#178).
// The ids to filter on right now, expanded from the selected NODE keys against
// the current target-list clusters (#268). Re-derived rather than stored, so a
// node heard under a new id variant after selection is still caught instead of
// silently dropping out of the map.
//
// Memoised on the identity of the rows and the key list, both of which are
// replaced wholesale rather than mutated (lastRows per tick, keys per
// selection change). senderList runs the dedupe+merge pass, which is already
// the most expensive thing on the render tick, so this must not add another
// one per caller.
let selCache = { rows: null, keys: null, set: null, list: null }
function selectedSet() {
  if (!state.filter.sender) return null
  const keys = state.filter.sender.keys
  if (selCache.rows === state.lastRows && selCache.keys === keys) return selCache.set
  const list = senderList(state.lastRows, { ignore: state.ignore })
  const set = expandSelection(keys, list)
  selCache = { rows: state.lastRows, keys, set, list }
  return set
}

// refreshTargetChip lets the chip follow its row after the pick, not only at
// it (#661, AGENTS.md §5.4 item 3): the registry lands after start-up, the SF
// is set on connect and the attenuator moves the reach, and each of those can
// rename or refuse the row a moment later. Called once per tick with the new
// rows, it reuses the list selectedSet just built for them, so the tick runs
// no extra senderList pass.
function refreshTargetChip() {
  if (!selectedSet()) return
  if (refreshTargetNames(state.senderLabels, selCache.list, state.filter.sender.keys)) updateTargetChip()
}

// state.filter carries selected node KEYS; makeFilter and isFilterActive work
// on ids. Expand at that boundary so the pure filter module keeps one shape.
function activeFilter() {
  const sel = selectedSet()
  return { ...state.filter, sender: sel && sel.size ? { ids: [...sel] } : null }
}

// Chip label reflects the target selection: none → prompt, one → the sender's
// name, more → a count (#178).
function updateTargetChip() {
  const chip = el('target-chip')
  // Counts selected nodes, not their id variants — a merged row is one target,
  // and counting ids made a single tap report "3 targets" (#268).
  const ids = state.filter.sender ? state.filter.sender.keys : []
  if (ids.length === 0) {
    chip.textContent = 'Select target'
    chip.classList.remove('active')
    chip.removeAttribute('title')
    return
  }
  chip.classList.add('active')
  // Never render a full-length id: feed.js's own rule, and the reason #305
  // saw the chip push the topbar off-screen. Unresolved falls back to the same
  // 6-char prefix the target list uses.
  const name = ids.length === 1
    ? (state.senderLabels.get(ids[0]) || idPrefix(ids[0]))
    : ids.length + ' targets'
  chip.textContent = '⌖ ' + name
  // The chip clips long names at 130px (#305). A title recovers the full one,
  // but only on pointer devices — Android Chrome and Bluefy have no hover, and
  // a long-press on a <button> opens the selection menu instead. So it is a
  // desktop affordance, not the fix; the fix is that the text is a name or a
  // 6-char prefix rather than an unbounded id. No ⌖ here — the glyph is
  // decoration and would just be read out twice.
  chip.title = name
}

// Target selection is a set of NODE keys (#268; #178 originally stored raw
// ids). detail = null clears;
// { id, toggle:true } adds/removes one (the checkbox rows); { id } replaces the
// whole selection with just that sender (a map popup's "Isolate sender").
// A target-list row can represent several prefix-compatible id variants of
// the same physical node (#267, decided 2026-07-18: multi-id selection) —
// detail.ids carries that full group so toggling/selecting the row catches
// receptions under any variant, not just the one currently displayed. Falls
// back to the single id when a caller (e.g. the map popup) has no group.
document.addEventListener('hunt:isolate-sender', (e) => {
  const d = e.detail
  const keys = new Set(state.filter.sender ? state.filter.sender.keys : [])
  if (!d) {
    keys.clear()
  } else {
    const id = String(d.id).toLowerCase()
    // One key per node, not one per id variant (#268), resolved against the
    // rows in hand so the map popup and the target list agree (#297) — see
    // selectionKeyFor.
    const rows = senderList(state.lastRows || [], { ignore: state.ignore })
    const key = selectionKeyFor(rows, id, d.ids)
    // Store the label under the KEY, which is what updateTargetChip reads. It
    // used to be stored under the id: for a merged row the display record is
    // usually the most recent reception (often a prefix), so the lookup missed
    // and the chip fell through to rendering the raw 64-hex anchor (#297).
    // The name is the one the node's row shows (#661), and every tick renames
    // it when the row changes after the pick (refreshTargetChip), so the chip
    // does not name what the row refuses; with none it shows the id prefix.
    rememberTargetName(state.senderLabels, rows, key, d.label)
    if (d.toggle) {
      if (keys.has(key)) keys.delete(key); else keys.add(key)
    } else {
      keys.clear()
      keys.add(key)
    }
  }
  state.filter.sender = keys.size ? { keys: [...keys] } : null
  updateTargetChip()
  const clearBtn = el('ts-clear')
  if (clearBtn) clearBtn.hidden = !state.filter.sender
  refreshFilterState()
  updateDiscoverBtnVisual()
})

// ---------------------------------------------------------------------------
// Ignore-sender event
// ---------------------------------------------------------------------------

document.addEventListener('hunt:ignore-sender', (e) => {
  if (!e.detail || !e.detail.id) return
  const key = String(e.detail.id).toLowerCase()
  if (state.ignore.has(key)) state.ignore.delete(key)
  else state.ignore.add(key)
  saveIgnore(state.ignore)
  refreshFilterState()
  drawOnce() // redraw now — don't wait up to 1s for the next render tick
})

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------

window.addEventListener('DOMContentLoaded', async () => {
  // Load runtime config (non-fatal if missing — user may be offline)
  try {
    await loadConfig()
  } catch (e) {
    console.warn('[config]', e.message)
  }
  initDecoder((getConfig() || {}).channelKeys, (getConfig() || {}).channels)
  // A broker this phone has not published to before gets what is heard from
  // now on, not the week already in the store (#554). Never the broker from
  // mqttUrl: it has no watermark on a phone that captured offline before it
  // ever connected, and that backlog is owed to it in full.
  for (const b of allLegs()) {
    if (b.id === DEFAULT_BROKER) continue
    try { await state.queue.startAtHead(b.id) } catch (_) { /* retried on the next load */ }
  }
  state.wakeLock = createWakeLock()

  // Theme before the map (#563): createHuntMap reads --ch-basemap off the
  // resolved theme, so painting it afterwards would build the basemap from
  // index.html's hardcoded dark and then need a restyle. The inline script in
  // index.html has already set data-theme to avoid a flash; this agrees with
  // it and takes over the live updates.
  applyTheme()
  // A device that flips while the preference is system has to reach the app:
  // 'system' means follow, not "copy once at boot".
  if (darkQuery) darkQuery.addEventListener('change', () => { if (state.themePref === 'system') applyTheme() })

  // Initialise map
  state.map = createHuntMap('map')
  state.map.setAttenuator(state.attenuatorDb)
  applyExaggeration()

  // Initialise the receptions log (#130) — replaces the Messages panel. The
  // playhead reception highlights its map marker and is what the HUD shows
  // (#453); tapping a marker rolls the playhead to it (two-way sync).
  state.rxLog = createReceptionLog('rx-log', {
    onActiveChange: (rec) => {
      if (state.map) state.map.setHighlight(rec ? rec.id : null)
      if (rec) { const at = Date.parse(rec.rx_at); showOnHud(rec, Number.isNaN(at) ? Date.now() : at) }
      else drawFloat()
    },
    // Tapping a row pans the map to that reception (#309). Without this the
    // highlight ring was drawn at coordinates that could be off-screen, so the
    // tap looked like it did nothing.
    onRowActivate: (rec) => { if (state.map) state.map.focusReception(rec) },
    onClose: () => setTickerVisible(false, { animate: true }),
    onCollapse: (level) => setTickerCollapse(level),
    // The header toggle flips the stand the HUD shares (#555).
    onModeChange: setRxMode,
    // One tap on the window note widens the plot window to the first preset
    // that would take what the card is already showing (#646).
    onWiden: () => applyWindowMs(widenTo),
  })
  if (state.map) state.map.onMarkerFocus((rec) => { if (state.rxLog) state.rxLog.focusRecord(rec.id) })
  el('ticker-btn').addEventListener('click', () => setTickerVisible(true))
  const ticker = loadTickerState()
  state.tickerCollapse = ticker.collapse
  state.rxLog.setCollapse(ticker.collapse)
  setTickerVisible(ticker.visible)

  // Build sheets (static HTML injected once)
  buildFilterSheet()
  buildSettingsSheet()
  buildTargetSheet()
  // The HUD before the first reception (#618) is in index.html: the reading's
  // slots are empty and the sender line says there is none yet, from the first
  // frame rather than after config.json.
  wireHudTools()
  renderHudTools()
  initFloatReadout()
  // The arrow's compass, where no permission prompt guards it (#660).
  if (!(typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function')) listenCompassForArrow()

  // Wire controls
  el('connect-btn').addEventListener('click', () => {
    if (!state.connected) { state.wakeLock.enable(); connectAll() }
  })

  // Onboarding: Settings → About re-opens the splash overlay; Close dismisses it.
  el('splash-close').addEventListener('click', () => { state.showOnboarding = false; refreshSplash() })
  // Tapping the dimmed scrim itself (not the panel/callouts/close button)
  // also dismisses the reopened tour (#216) — gated the same way as the
  // Close button, so pre-connect states are never dismissible this way.
  el('splash').addEventListener('click', (e) => {
    if (e.target !== e.currentTarget || !state.splashDismissible) return
    state.showOnboarding = false
    refreshSplash()
  })
  window.addEventListener('resize', () => {
    if (el('splash').hidden) return
    if (document.body.classList.contains('onboarding')) positionCallouts()
    else positionCoachMarks()
  })

  el('discover-btn').addEventListener('click', toggleAutoPing)

  // View FAB (#258): a persisted non-default state is applied to the map here,
  // same pattern as the sound mode below.
  updateViewIcon()
  el('layer-toggle').addEventListener('click', cycleView)
  const restoredView = VIEW_STATES[viewIdx]
  state.map.setView(restoredView.mode, restoredView.mode3D)
  applyNoiseLayer().catch(() => {})
  el('nodepos-toggle').addEventListener('click', () => { cycleNodePositions().catch(() => {}) })
  // The registry loads whether the layer is on or not: the HUD and the ticker
  // name a relay id by it (#661). One fetch; applyNodePosMode shares it.
  loadNodePositions().catch(() => {})
  applyNodePosMode().catch(() => {})

  // Sound FAB (#145). A persisted non-off mode is restored here; the engine
  // resumes its (autoplay-suspended) context on the first tap anywhere.
  updateSoundIcon()
  el('sound-toggle').addEventListener('click', cycleSound)
  if (state.soundMode !== 'off') sound.setMode(state.soundMode)

  // Compass button: always visible; cycles static → follow (north up) →
  // follow + heading → static (#403). See the compass-mode section above.
  updateCompassIcon()
  el('recenter-btn').addEventListener('click', async () => {
    if (!state.map) return
    const next = nextCompassState(compassState)
    if (next.source === 'device' && compassState.source !== 'device') {
      // iOS permission prompt must run inside this click; denied → stay north-up
      if (!(await enableHeadingRotation())) next.source = null
    }
    if (next.source === 'course' && compassState.source !== 'course') enableCourseRotation()
    if (compassState.source === 'device' && next.source !== 'device') disableHeadingRotation()
    if (compassState.source === 'course' && next.source !== 'course') disableCourseRotation()
    if (next.source == null && next.follow) state.map.setBearing(0)
    compassState.source = next.source
    if (next.follow && !compassState.follow) state.map.recenter() // fires onFollowChange → icon update
    else if (!next.follow) state.map.releaseFollow() // the button lets go (#403); fires onFollowChange → icon update
    else updateCompassIcon()
  })
  if (state.map) state.map.onFollowChange((follow) => {
    compassState.follow = follow
    if (!follow && compassState.source) {
      if (compassState.source === 'device') disableHeadingRotation()
      else if (compassState.source === 'course') disableCourseRotation()
      compassState.source = null
    }
    updateCompassIcon()
  })
  // Manual two-finger rotation takes over from heading-follow (the map keeps
  // the gestured bearing; the button returns it to north-up).
  if (state.map) state.map.onGestureRotate(() => {
    if (!compassState.source) return
    if (compassState.source === 'device') disableHeadingRotation()
    else disableCourseRotation()
    compassState.source = null
    updateCompassIcon()
  })
  el('filter-pill').addEventListener('click', () => {
    const sheet = el('filter-sheet')
    if (!sheet.hidden) { closeSheet(sheet, el('filter-pill')); return }
    sheet.hidden = false
    closeSheet(el('settings-sheet'), el('settings-btn'))
    closeSheet(el('target-sheet'), el('target-chip'))
    renderIgnoreList(el('ss-ignore-list'))
  })

  el('settings-btn').addEventListener('click', () => {
    const sheet = el('settings-sheet')
    if (!sheet.hidden) { closeSheet(sheet, el('settings-btn')); return }
    sheet.hidden = false
    closeSheet(el('filter-sheet'), el('filter-pill'))
    closeSheet(el('target-sheet'), el('target-chip'))
    // Always open on the tabs, not on wherever the brokers page was left.
    state.brokerSheet.close()
    refreshConnState()
    refreshAccount()
    checkForUpdate()
    refreshWhatsNewBadge()
    // Before the badge refresh this would read the flag the previous open
    // left behind; after it, state.unseenChangelog is the current answer.
    settingsSelectTab(initialSettingsTab(state))
  })

  // Target chip tap → open the target dropdown
  el('target-chip').addEventListener('click', () => {
    const sheet = el('target-sheet')
    if (!sheet.hidden) { closeSheet(sheet, el('target-chip')); return }
    sheet.hidden = false
    closeSheet(el('filter-sheet'), el('filter-pill'))
    closeSheet(el('settings-sheet'), el('settings-btn'))
    el('ts-clear').hidden = !state.filter.sender
    state.targetList.open()
  })

  // Tap outside an open sheet (on the map/backdrop) closes it — standard
  // bottom-sheet behaviour. Skips clicks on the sheet itself or on the button
  // that opens it (that click's own handler already ran and set hidden=false
  // by the time this bubbles to document, so excluding the toggle here stops
  // it from immediately re-closing what it just opened).
  const dismissableSheets = [
    { sheet: el('filter-sheet'), toggle: el('filter-pill') },
    { sheet: el('settings-sheet'), toggle: el('settings-btn') },
    { sheet: el('target-sheet'), toggle: el('target-chip') },
  ]
  document.addEventListener('click', (e) => {
    // A click can detach its own target mid-dispatch (the ignore-list Remove
    // button rebuilds the list via innerHTML) — a detached target fails every
    // contains() check and would wrongly close the sheet it was inside.
    if (!document.contains(e.target)) return
    for (const { sheet, toggle } of dismissableSheets) {
      if (sheet.hidden) continue
      if (sheet.contains(e.target) || toggle.contains(e.target)) continue
      closeSheet(sheet, toggle)
    }
    syncPopoverTriggers()
  })

  // One retry button, two meanings (#539): after a GPS error it re-starts the
  // watch (e.g. once the user grants the permission the browser prompted
  // for); after a failed connect it runs the connect flow again.
  el('splash-retry').addEventListener('click', () => {
    if (splashState(splashArgs()) === 'gps-error') {
      state.gpsError = false
      refreshSplash()
      try { state.gps.stop() } catch (_) {}
      startGpsWatch()
    } else {
      state.wakeLock.enable()
      connectAll()
    }
  })

  // The gate's ✕ (#539): dismiss for this session; the no-capture banner is
  // what keeps the way back open.
  el('splash-x').addEventListener('click', () => {
    state.splashDismissed = true
    state.ncBannerClosed = false
    refreshSplash()
  })
  el('nc-connect').addEventListener('click', () => {
    state.splashDismissed = false
    refreshSplash()
    if (!state.connected) { state.wakeLock.enable(); connectAll() }
  })
  el('nc-close').addEventListener('click', () => {
    state.ncBannerClosed = true
    refreshNoCaptureBanner()
  })

  // Reflect the initial filter state on the button (inactive at default)
  refreshFilterState()
  // Reflect persisted attenuator/manual-fix state on the settings button
  refreshSettingsIndicator()
  // Once at start, so a newer build reaches the news dot before the sheet is
  // ever opened (#635). Not on a timer: Kasper, 2026-09-21.
  checkForUpdate()
  initSplashContent()
  refreshSplash()

  // Resume capture promptly on return from background (#198, #199)
  document.addEventListener('visibilitychange', onVisibilityChange)
  el('bg-hint-close').addEventListener('click', dismissBgHint)

  // Start background loops
  renderTick()
  drainLoop()
})

// Register the service worker so the app is installable. It is network-only
// (no caching — offline resilience lives in IndexedDB, see sw.js). Registration
// is non-fatal — the app works without it.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch((e) => console.error('[sw]', e))
  })
}
