import { describe, it, expect, vi } from 'vitest'
import { MeshCoreDecoder } from '@michaelhart/meshcore-decoder'
import { handleMessage } from '../ingest.js'

// Same real advert fixture as advert.test.js, wrapped in the observer JSON envelope.
const ADVERT = '11007E7662676F7F0850A8A355BAAFBFC1EB7B4174C340442D7D7161C9474A2C94006CE7CF682E58408DD8FCC51906ECA98EBF94A037886BDADE7ECD09FD92B839491DF3809C9454F5286D1D3370AC31A34593D569E9A042A3B41FD331DFFB7E18599CE1E60992A076D50238C5B8F85757375354522F50756765744D65736820436F75676172'

function memStore() {
  const rows = new Map()
  return {
    rows,
    upsert: (rec) => rows.set(rec.pubkey, rec),
    resolvePrefix: () => [],
    loadCache: () => new Map(),
    close: () => {},
  }
}

describe('handleMessage', () => {
  it('decodes an advert envelope and upserts the name', async () => {
    const store = memStore()
    const cache = new Map()
    const rec = await handleMessage(Buffer.from(JSON.stringify({ raw: ADVERT })), { store, cache })
    expect(rec.name).toBe('WW7STR/PugetMesh Cougar')
    expect(store.rows.get(rec.pubkey).name).toBe('WW7STR/PugetMesh Cougar')
    expect(cache.get(rec.pubkey)).toEqual({ name: 'WW7STR/PugetMesh Cougar', lat: 47.543968, lon: -122.108616 })
  })

  it('is a no-op on the second identical advert (write-gate)', async () => {
    const store = memStore()
    const cache = new Map()
    await handleMessage(Buffer.from(JSON.stringify({ raw: ADVERT })), { store, cache })
    let writes = 0
    const spyStore = { ...store, upsert: () => { writes++ } }
    await handleMessage(Buffer.from(JSON.stringify({ raw: ADVERT })), { store: spyStore, cache })
    expect(writes).toBe(0)
  })

  it('returns null for malformed JSON, missing raw, or a non-advert', async () => {
    const deps = { store: memStore(), cache: new Map() }
    expect(await handleMessage(Buffer.from('not json'), deps)).toBeNull()
    expect(await handleMessage(Buffer.from(JSON.stringify({ nope: 1 })), deps)).toBeNull()
    expect(await handleMessage(Buffer.from(JSON.stringify({ raw: 'zz' })), deps)).toBeNull()
  })

  // Same frame with one character of the name, or of the pubkey, changed.
  it.each([
    ['name', ADVERT.slice(0, -2) + '73'],
    ['pubkey', ADVERT.slice(0, 4) + '7F' + ADVERT.slice(6)],
  ])('drops an advert whose signature does not cover its %s', async (_what, raw) => {
    const store = memStore()
    const cache = new Map()
    expect(await handleMessage(Buffer.from(JSON.stringify({ raw })), { store, cache })).toBeNull()
    expect(store.rows.size).toBe(0)
    expect(cache.size).toBe(0)
  })

  it('keeps the row of a known node when a forged advert names it', async () => {
    const store = memStore()
    const cache = new Map()
    const send = (raw) => handleMessage(Buffer.from(JSON.stringify({ raw })), { store, cache })
    const rec = await send(ADVERT)
    const LAT = 'A076D502' // 47.543968, little endian
    expect(ADVERT.split(LAT)).toHaveLength(2)
    for (const forged of [ADVERT.slice(0, -2) + '73', ADVERT.replace(LAT, '00000000')]) {
      expect(await send(forged)).toBeNull()
    }
    expect(store.rows.get(rec.pubkey)).toEqual(rec)
    expect(cache.get(rec.pubkey)).toEqual({ name: rec.name, lat: rec.lat, lon: rec.lon })
  })

  // Several observers report one advert, and their copies arrive together.
  it('writes copies that arrive together once', async () => {
    let writes = 0
    const store = { ...memStore(), upsert: () => { writes++ } }
    const cache = new Map()
    const msg = Buffer.from(JSON.stringify({ raw: ADVERT }))
    await Promise.all([1, 2, 3].map(() => handleMessage(msg, { store, cache })))
    expect(writes).toBe(1)
  })

  it('does not verify an advert that changes nothing', async () => {
    const deps = { store: memStore(), cache: new Map() }
    const msg = Buffer.from(JSON.stringify({ raw: ADVERT }))
    const spy = vi.spyOn(MeshCoreDecoder, 'decodeWithVerification')
    await handleMessage(msg, deps)
    await handleMessage(msg, deps)
    expect(spy).toHaveBeenCalledTimes(1)
    spy.mockRestore()
  })
})
