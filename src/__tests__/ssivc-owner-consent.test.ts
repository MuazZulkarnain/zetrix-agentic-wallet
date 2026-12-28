/**
 * SSIVC 1.5 refuses a session (and a quote) without the owner's DID and the owner's consent. On a network whose SSIVC
 * takes them (`ssivcOwnerFields`), the wallet sends both, signed, on /quote and /sessions, and asks the owner first: the yes is
 * `ownerConsent { consentId, approved }`, where the consentId only comes from the ownerConsentRequired result (the same round
 * trip as prove_identity). Elsewhere (mainnet until its SSIVC is upgraded) nothing changes from wallet 1.1.0.
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { createHash } from 'node:crypto'
import {
  requestAgentCertVerification,
  checkAgentCertVerification,
  ownerConsentQuestion,
  OWNER_DID_UNAVAILABLE_ERROR,
} from '../orchestrator/verify-agent-cert'
import { createOwnerConsentLedger, OWNER_CONSENT_TTL_MS } from '../orchestrator/owner-consent-ledger'
import { ssivcOwnerFieldsForNetwork, loadConfig } from '../config'
import { buildSsivcOwnerWiring } from '../index'
import { credentialPreflight, VERIFIED_AGENT_CERT } from '../orchestrator/preflight'
import { SsivcClient, OWNER_FIELDS_REQUIRED_HINT } from '../clients/ssivc-client'
import { canonicalizeJson } from '../canonical-json'
import { orderAccepts } from '../accept-selection'
import { quoteOf } from '../price-confirmation'
import { confirmedInput, verificationBindingFor } from './helpers/confirmed-quote'

const SAMPLE_ACCEPT = { scheme: 'exact', network: 'zetrix:testnet', asset: 'ZTX', payTo: 'ZTX3Pay', maxAmountRequired: '1000', extra: [] }
const OWNER_DID = 'did:zid:owner-of-agent'
const HOLDER_DID = 'did:zid:holder123'

const AGENT = 'Procurement Assistant'
const NOW = new Date('2026-08-17T09:00:00.000Z')
const CONSENT_ID_SHAPE = /^[0-9a-f]{16}$/

function makeDeps(opts: { ownerDid?: string | null; freeQuote?: boolean; ownerFields?: boolean; clock?: { now: Date } } = {}) {
  const ownerConsents = createOwnerConsentLedger()
  const clock = opts.clock ?? { now: NOW }
  /** The owner's yes to a question the wallet asked about AGENT (as if an ownerConsentRequired result had been answered). */
  /** `null`: a question that named no agent (credential_preflight before the name is known). */
  const yesFor = (agentName: string | null = AGENT, ownerDid = OWNER_DID) => ({
    consentId: ownerConsents.issue({ ownerDid, holderDid: HOLDER_DID, ...(agentName !== null ? { agentName } : {}) }, clock.now),
    approved: true,
  })
  const createSessionChallenge = vi.fn().mockResolvedValue({ x402Version: 2, accepts: [SAMPLE_ACCEPT] })
  const createSessionSettle = vi.fn().mockResolvedValue({
    session: { sessionId: 's-1', verificationUrl: 'https://zvg.test/verify/tok', expiresAt: '2026-08-17T09:30:00+00:00' },
    paymentReceipt: 'receipt-1',
  })
  const createSessionWithReceipt = vi.fn().mockResolvedValue({
    session: { sessionId: 's-2', verificationUrl: 'https://zvg.test/verify/tok2', expiresAt: '2026-08-17T10:00:00+00:00' },
    paymentReceipt: 'receipt-1',
  })
  const getSession = vi.fn().mockResolvedValue({ sessionId: 's-1', status: 'pending', expiresAt: '2026-08-17T09:30:00+00:00' })
  const quoteSession = vi.fn(async () => ({ paymentRequired: true, accepts: [SAMPLE_ACCEPT] }))
  const startSession = vi.fn(async () => ({ kind: 'challenge', challenge: { x402Version: 2, accepts: [SAMPLE_ACCEPT] } }))
  const signHexBlob = vi.fn().mockResolvedValue({ signBlob: 'sig-hex', publicKey: 'b001pk' })
  const pay = vi.fn().mockResolvedValue('BASE64PAYMENT')
  const stored: { value: Record<string, unknown> | null } = { value: null }
  const sessionStore = {
    get: vi.fn().mockImplementation(async () => stored.value),
    set: vi.fn().mockImplementation(async (s: Record<string, unknown>) => { stored.value = s }),
    clear: vi.fn().mockImplementation(async () => { stored.value = null }),
  }
  const ssivc = opts.freeQuote === false
    ? { createSessionChallenge, createSessionSettle, createSessionWithReceipt, getSession }
    : { createSessionChallenge, createSessionSettle, createSessionWithReceipt, getSession, quoteSession, startSession }
  const deps = {
    ssivc,
    signHexBlob,
    messageSigner: vi.fn().mockResolvedValue({ signBlob: 'sig', publicKey: 'b001pk' }),
    mbi: { downloadVcs: vi.fn().mockResolvedValue([]) },
    pay,
    publicKeyHex: 'b001abec8ba07df4359362f9d2337d3dad3a85a1ae060d7d4e2e2c792106d54cc815344f524b',
    address: 'ZTX3F7fCN3zDga7qPxwxfpRRXiVa2pDdGCgxw',
    holderDid: HOLDER_DID,
    ...(opts.ownerDid === null ? {} : { ownerDid: opts.ownerDid ?? OWNER_DID }),
    ssivcOwnerFields: opts.ownerFields ?? true,
    now: () => clock.now,
    ownerConsents,
    sessionStore,
    verifiedTemplateId: 'did:zid:verified-template',
    cache: { get: vi.fn().mockResolvedValue(null), set: vi.fn(), list: vi.fn() },
    quarantine: {
      get: vi.fn().mockResolvedValue(null),
      set: vi.fn(),
      filePathFor: vi.fn((vcId: string) => `/state/${vcId}.json`),
      withLock: vi.fn((_vcId: string, fn: () => Promise<unknown>) => fn()),
    },
  }
  return { deps, yesFor, yes: yesFor(), clock, createSessionChallenge, createSessionSettle, createSessionWithReceipt, quoteSession, startSession, signHexBlob, pay, stored, sessionStore }
}

const run = (deps: unknown, input: Record<string, unknown>) =>
  requestAgentCertVerification(deps as never, input as never) as Promise<Record<string, any>>

const runConfirmed = (deps: unknown, input: Record<string, unknown>) => {
  const confirm = quoteOf(orderAccepts([SAMPLE_ACCEPT] as never[], 'sponsored')[0] as never)
  const i = { ...input, confirm }
  return requestAgentCertVerification(deps as never, confirmedInput(i, verificationBindingFor(i)) as never) as Promise<Record<string, any>>
}

const bodyOf = (fn: { mock: { calls: unknown[][] } }, call = 0) => fn.mock.calls[call][0] as Record<string, unknown>

function expectSignedOverEverythingElse(body: Record<string, unknown>, signHexBlob: { mock: { calls: unknown[][] } }) {
  const { signedData, ...fields } = body
  expect(signedData).toBe('sig-hex')
  const digest = createHash('sha256').update(canonicalizeJson(fields), 'utf8').digest('hex')
  expect(signHexBlob.mock.calls.map((c) => c[0])).toContain(digest)
}

function expectNothingSent(m: ReturnType<typeof makeDeps>) {
  expect(m.quoteSession).not.toHaveBeenCalled()
  expect(m.startSession).not.toHaveBeenCalled()
  expect(m.createSessionChallenge).not.toHaveBeenCalled()
  expect(m.createSessionSettle).not.toHaveBeenCalled()
  expect(m.createSessionWithReceipt).not.toHaveBeenCalled()
  expect(m.pay).not.toHaveBeenCalled()
  expect(m.signHexBlob).not.toHaveBeenCalled()
  expect(m.sessionStore.set).not.toHaveBeenCalled()
}

describe('without the owner\'s explicit yes, nothing goes to SSIVC', () => {
  it('a call with no ownerConsent asks the owner, and sends, signs, pays and saves nothing', async () => {
    const m = makeDeps()
    const out = await runConfirmed(m.deps, { agentName: 'Procurement Assistant' })

    expect(out).toEqual({
      ownerConsentRequired: true,
      paidThisCall: false,
      nextStep: 'ask_user_owner_consent',
      askUser: ownerConsentQuestion('Procurement Assistant'),
      consentId: expect.stringMatching(CONSENT_ID_SHAPE),
      message: expect.stringMatching(/^Nothing was sent, paid or started\./),
    })
    expect(out.askUser).toMatch(/"Procurement Assistant"/)
    expectNothingSent(m)
  })

  it.each([
    true,
    false,
    'true',
    1,
    {},
    null,
    { approved: true },
    { consentId: 'ISSUED' },
    { consentId: 'ISSUED', approved: 'true' },
    { consentId: 'made-up-id', approved: true },
  ])('ownerConsent=%j is not a yes', async (value) => {
    const m = makeDeps()
    // 'ISSUED' stands for an id this wallet really handed out, answered in a malformed way.
    const answer = JSON.parse(JSON.stringify(value).replace('ISSUED', m.yes.consentId))
    const out = await runConfirmed(m.deps, { agentName: AGENT, ownerConsent: answer })
    expect(out.ownerConsentRequired).toBe(true)
    expect(out.consentId).toMatch(CONSENT_ID_SHAPE)
    expectNothingSent(m)
  })

  it('every question gets its own consentId', async () => {
    const m = makeDeps()
    const a = await runConfirmed(m.deps, { agentName: AGENT })
    const b = await runConfirmed(m.deps, { agentName: AGENT })
    expect(a.consentId).not.toBe(b.consentId)
  })

  it('a consentId issued for another owner DID is not a yes for this one', async () => {
    const m = makeDeps()
    const out = await runConfirmed(m.deps, { agentName: AGENT, ownerConsent: m.yesFor(AGENT, 'did:zid:someone-else') })
    expect(out.ownerConsentRequired).toBe(true)
    expectNothingSent(m)
  })

  it('a yes given for agent A is not a yes for agent B', async () => {
    const m = makeDeps()
    const out = await runConfirmed(m.deps, { agentName: 'Another Agent', ownerConsent: m.yesFor(AGENT) })
    expect(out.ownerConsentRequired).toBe(true)
    expect(out.askUser).toMatch(/"Another Agent"/)
    expectNothingSent(m)
  })

  it('after a no, the same consentId with approved: true asks again instead of overriding the no', async () => {
    const m = makeDeps({ freeQuote: false })
    const { consentId } = m.yes
    const no = await runConfirmed(m.deps, { agentName: AGENT, ownerConsent: { consentId, approved: false } })
    expect(no.ownerConsentDeclined).toBe(true)
    const yesAfterNo = await runConfirmed(m.deps, { agentName: AGENT, ownerConsent: { consentId, approved: true } })
    expect(yesAfterNo.ownerConsentRequired).toBe(true)
    expect(yesAfterNo.consentId).not.toBe(consentId)
    expectNothingSent(m)
  })

  it('a yes lasts 15 minutes', async () => {
    const clock = { now: NOW }
    const m = makeDeps({ clock })
    clock.now = new Date(NOW.getTime() + OWNER_CONSENT_TTL_MS)
    const out = await runConfirmed(m.deps, { agentName: AGENT, ownerConsent: m.yes })
    expect(out.ownerConsentRequired).toBe(true)
    expectNothingSent(m)
  })

  it('a no stops: nothing is sent, and the result says not to ask again', async () => {
    const m = makeDeps()
    const out = await runConfirmed(m.deps, { agentName: AGENT, ownerConsent: { consentId: m.yes.consentId, approved: false } })
    expect(out).toMatchObject({ ownerConsentDeclined: true, paidThisCall: false })
    expect(out.ownerConsentRequired).toBeUndefined()
    expect(out.message).toMatch(/declined/)
    expectNothingSent(m)
  })

  it('a dry run (the price check) is gated too', async () => {
    const m = makeDeps()
    const out = await run(m.deps, { agentName: 'Procurement Assistant', dryRun: true })
    expect(out.ownerConsentRequired).toBe(true)
    expect(out.quote).toBeUndefined()
    expectNothingSent(m)
  })

  it('with consent but no owner DID it stops with the owner-DID error, before anything is sent', async () => {
    const m = makeDeps({ ownerDid: null })
    const out = await runConfirmed(m.deps, { agentName: 'Procurement Assistant', ownerConsent: m.yes })
    expect(out).toMatchObject({ error: OWNER_DID_UNAVAILABLE_ERROR })
    expect(out.ownerConsentRequired).toBeUndefined()
    expectNothingSent(m)
  })
})

describe('with consent, ownerDid and ownerConsent are sent and signed', () => {
  it('on the quote', async () => {
    const m = makeDeps()
    await run(m.deps, { agentName: 'Procurement Assistant', dryRun: true, ownerConsent: m.yes })

    const body = bodyOf(m.quoteSession)
    expect(body).toMatchObject({ ownerDid: OWNER_DID, ownerConsent: true, ownerReference: HOLDER_DID })
    expectSignedOverEverythingElse(body, m.signHexBlob)
  })

  it('on the paid session request', async () => {
    const m = makeDeps({ freeQuote: false })
    const out = await runConfirmed(m.deps, { agentName: 'Procurement Assistant', ownerConsent: m.yes })

    expect(out.sessionId).toBe('s-1')
    const body = bodyOf(m.createSessionChallenge)
    expect(body).toMatchObject({ ownerDid: OWNER_DID, ownerConsent: true, agentName: 'Procurement Assistant' })
    expectSignedOverEverythingElse(body, m.signHexBlob)
    expect(m.createSessionSettle.mock.calls[0][0]).toEqual(body)
  })

  it('one yes starts one session: once a session exists, the same answer is asked again', async () => {
    const m = makeDeps({ freeQuote: false })
    const first = await runConfirmed(m.deps, { agentName: AGENT, ownerConsent: m.yes })
    expect(first.sessionId).toBe('s-1')
    m.stored.value = null // the session is gone (say it expired): a new request needs a new yes
    const again = await runConfirmed(m.deps, { agentName: AGENT, ownerConsent: m.yes })
    expect(again.ownerConsentRequired).toBe(true)
  })

  it('a price check does not use the yes up', async () => {
    const m = makeDeps({ freeQuote: false })
    await run(m.deps, { agentName: AGENT, dryRun: true, ownerConsent: m.yes })
    const out = await runConfirmed(m.deps, { agentName: AGENT, ownerConsent: m.yes })
    expect(out.sessionId).toBe('s-1')
  })

  it('keeps the consent with the session record, so a later replay can send it', async () => {
    const m = makeDeps({ freeQuote: false })
    await runConfirmed(m.deps, { agentName: 'Procurement Assistant', ownerConsent: m.yes })
    expect(m.stored.value).toMatchObject({ ownerConsent: true })
  })
})

describe('check_agent_cert_verification replays a settled receipt with the consent it was given', () => {
  const stuck = { sessionId: '', agentName: 'Procurement Assistant', createdAt: '2026-08-17T08:00:00Z', verificationUrl: '', paymentReceipt: 'receipt-old', holderDid: HOLDER_DID }

  it('a record saved with consent sends ownerDid and ownerConsent, signed', async () => {
    const m = makeDeps()
    m.stored.value = { ...stuck, ownerConsent: true }

    await checkAgentCertVerification(m.deps as never)

    expect(m.pay).not.toHaveBeenCalled()
    const body = bodyOf(m.createSessionWithReceipt)
    expect(body).toMatchObject({ ownerDid: OWNER_DID, ownerConsent: true })
    expectSignedOverEverythingElse(body, m.signHexBlob)
  })

  it('a record saved by wallet 1.1.0 (no consent) is replayed without ownerConsent, never with an assumed yes', async () => {
    const m = makeDeps()
    m.stored.value = { ...stuck }

    await checkAgentCertVerification(m.deps as never)

    const body = bodyOf(m.createSessionWithReceipt)
    expect(body).not.toHaveProperty('ownerConsent')
    expect(body.ownerDid).toBe(OWNER_DID)
  })
})

describe('credential_preflight for the Verified kind', () => {
  const baseDeps = (quoteVerified: unknown) =>
    ({
      findHeld: vi.fn().mockResolvedValue(undefined),
      quoteVerified,
      quoteTemplate: vi.fn(),
      queryTokenBalance: vi.fn().mockResolvedValue({ token: 'ZTX', balance: '0', decimals: 6, display: '0 ZTX' }),
      caps: undefined,
    }) as never

  it('without consent: not ready, no fee, and the question to ask', async () => {
    const quoteVerified = vi.fn((input: Record<string, unknown>) => requestAgentCertVerification(makeDeps().deps as never, input as never))
    const out = (await credentialPreflight(baseDeps(quoteVerified), { credential: VERIFIED_AGENT_CERT, agentName: 'Procurement Assistant' })) as Record<string, any>

    expect(quoteVerified).toHaveBeenCalledWith(expect.not.objectContaining({ ownerConsent: expect.anything() }))
    expect(out.ready).toBe(false)
    expect(out.ownerConsentRequired).toBe(true)
    expect(out.nextStep).toBe('ask_user_owner_consent')
    expect(out.askUser).toBe(ownerConsentQuestion('Procurement Assistant'))
    expect(out.fee).toBeUndefined()
    expect(out.blockers.join(' ')).toMatch(/not yet agreed/)
  })

  it('with consent: passes it to the quote', async () => {
    const quoteVerified = vi.fn().mockResolvedValue({ quote: { asset: 'ZTX', maxAmountRequired: '0', gasModel: 'self', paymentRequired: false } })
    const answer = { consentId: '0123456789abcdef', approved: true }
    const out = (await credentialPreflight(baseDeps(quoteVerified), { credential: VERIFIED_AGENT_CERT, ownerConsent: answer })) as Record<string, any>

    expect(quoteVerified).toHaveBeenCalledWith(expect.objectContaining({ dryRun: true, ownerConsent: answer }))
    expect(out.ownerConsentRequired).toBeUndefined()
  })

  it('without consent: the result carries the consentId to answer with', async () => {
    const quoteVerified = vi.fn((input: Record<string, unknown>) => requestAgentCertVerification(makeDeps().deps as never, input as never))
    const out = (await credentialPreflight(baseDeps(quoteVerified), { credential: VERIFIED_AGENT_CERT })) as Record<string, any>
    expect(out.consentId).toMatch(CONSENT_ID_SHAPE)
  })

  it('a no: not ready, no fee, and a blocker saying the owner declined', async () => {
    const m = makeDeps()
    const quoteVerified = vi.fn((input: Record<string, unknown>) => requestAgentCertVerification(m.deps as never, input as never))
    const out = (await credentialPreflight(baseDeps(quoteVerified), {
      credential: VERIFIED_AGENT_CERT,
      ownerConsent: { consentId: m.yesFor(null).consentId, approved: false },
    })) as Record<string, any>
    expect(out.ready).toBe(false)
    expect(out.ownerConsentDeclined).toBe(true)
    expect(out.fee).toBeUndefined()
    expect(out.blockers.join(' ')).toMatch(/declined/)
  })

  it('the yes to a preflight question that named no agent carries to the request that names one, and only to that one', async () => {
    const m = makeDeps({ freeQuote: false })
    const quoteVerified = vi.fn((input: Record<string, unknown>) => requestAgentCertVerification(m.deps as never, input as never))
    // Preflight before the name is known: the question names no agent, and the yes answers it.
    const asked = (await credentialPreflight(baseDeps(quoteVerified), { credential: VERIFIED_AGENT_CERT })) as Record<string, any>
    expect(asked.askUser).toBe(ownerConsentQuestion(undefined))
    const ownerConsent = { consentId: asked.consentId, approved: true }
    const quoted = (await credentialPreflight(baseDeps(quoteVerified), { credential: VERIFIED_AGENT_CERT, ownerConsent })) as Record<string, any>
    expect(quoted.ownerConsentRequired).toBeUndefined()

    const started = await runConfirmed(m.deps, { agentName: AGENT, ownerConsent })
    expect(started.sessionId).toBe('s-1')
    // Pinned to AGENT by that request (and used up by its session): never a yes for another agent.
    const other = await runConfirmed(m.deps, { agentName: 'Another Agent', ownerConsent })
    expect(other.ownerConsentRequired).toBe(true)
  })
})

describe('on a network whose SSIVC does not take the owner fields (mainnet today), nothing changes from 1.1.0', () => {
  it('the owner fields are on for testnet only', () => {
    expect(ssivcOwnerFieldsForNetwork('zetrix:testnet')).toBe(true)
    expect(ssivcOwnerFieldsForNetwork('zetrix:mainnet')).toBe(false)
    expect(ssivcOwnerFieldsForNetwork('zetrix:devnet')).toBe(false)
  })

  it('the wallet wires them from the configured network, with the owner DID only when it could be read', () => {
    const env = { HSM_PASSWORD: 'x', WALLET_BE_URL: 'https://be.test', ZETRIX_NODE_HOST: 'n.test' }
    const testnet = loadConfig({ ...env, ZETRIX_NETWORK: 'zetrix:testnet' } as never)
    const mainnet = loadConfig({ ...env, ZETRIX_NETWORK: 'zetrix:mainnet' } as never)
    expect(testnet.network).toBe('zetrix:testnet')
    expect(mainnet.network).toBe('zetrix:mainnet')
    const ok = { kind: 'ok', ownerDid: OWNER_DID }
    expect(buildSsivcOwnerWiring(testnet, ok)).toEqual({ ownerDid: OWNER_DID, ssivcOwnerFields: true })
    expect(buildSsivcOwnerWiring(mainnet, ok)).toEqual({ ownerDid: OWNER_DID, ssivcOwnerFields: false })
    expect(buildSsivcOwnerWiring(testnet, { kind: 'unreadable' })).toEqual({ ownerDid: undefined, ssivcOwnerFields: true })
  })

  it('no consent is asked for, and the quote carries neither field', async () => {
    const m = makeDeps({ ownerFields: false })
    const out = await run(m.deps, { agentName: 'Procurement Assistant', dryRun: true })
    expect(out.ownerConsentRequired).toBeUndefined()
    const body = bodyOf(m.quoteSession)
    expect(body).not.toHaveProperty('ownerDid')
    expect(body).not.toHaveProperty('ownerConsent')
    expectSignedOverEverythingElse(body, m.signHexBlob)
  })

  it('the session request carries neither field, even when a yes was passed', async () => {
    const m = makeDeps({ freeQuote: false, ownerFields: false })
    const out = await runConfirmed(m.deps, { agentName: 'Procurement Assistant', ownerConsent: m.yes })
    expect(out.sessionId).toBe('s-1')
    const body = bodyOf(m.createSessionChallenge)
    expect(body).not.toHaveProperty('ownerDid')
    expect(body).not.toHaveProperty('ownerConsent')
    expectSignedOverEverythingElse(body, m.signHexBlob)
  })

  it('a queued receipt is replayed without them, even from a record saved with consent', async () => {
    const m = makeDeps({ ownerFields: false })
    m.stored.value = {
      sessionId: '', agentName: 'Procurement Assistant', createdAt: '2026-08-17T08:00:00Z', verificationUrl: '',
      paymentReceipt: 'receipt-old', holderDid: HOLDER_DID, ownerConsent: true,
    }
    await checkAgentCertVerification(m.deps as never)
    const body = bodyOf(m.createSessionWithReceipt)
    expect(body).not.toHaveProperty('ownerDid')
    expect(body).not.toHaveProperty('ownerConsent')
    expectSignedOverEverythingElse(body, m.signHexBlob)
  })

  it('a missing owner DID does not stop the request there', async () => {
    const m = makeDeps({ ownerDid: null, ownerFields: false })
    const out = await run(m.deps, { agentName: 'Procurement Assistant', dryRun: true })
    expect(out.error).toBeUndefined()
    expect(m.quoteSession).toHaveBeenCalled()
  })
})

describe('SsivcClient: SSIVC 1.5\'s 422 for missing owner fields says what to do', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
  })
  const resp = (status: number, body: unknown) => ({
    ok: false,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
    headers: { get: () => null },
  })
  const body = { publicKey: 'b001pk', address: 'ZTX3Agent', timestamp: '2026-08-17T09:00:00Z', signedData: 'sig', ownerReference: HOLDER_DID }

  it.each(['ownerDid is required', 'ownerConsent is required'])('"%s" gets the hint, and stays a validation error', async (text) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(resp(422, { errors: [text] })))
    const err = await new SsivcClient('https://ssivc.test/api').createSessionChallenge(body as never).then(() => new Error('resolved'), (e: unknown) => e as Error & { kind?: string; httpStatus?: number })
    expect(err.message).toContain(text)
    expect(err.message).toContain(OWNER_FIELDS_REQUIRED_HINT)
    expect(err).toMatchObject({ httpStatus: 422 })
  })

  it('the 422 testnet really sends (errors keyed by field) gets the hint, with the fields readable', async () => {
    const real = { status_code: '22', errors: { ownerDid: 'The owner did field is required.', ownerConsent: 'The owner consent field is required.' } }
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(resp(422, real)))
    const err = await new SsivcClient('https://ssivc.test/api').createSessionChallenge(body as never).then(() => new Error('resolved'), (e: unknown) => e as Error & { httpStatus?: number })
    expect(err.message).toContain('ownerDid: The owner did field is required.')
    expect(err.message).toContain(OWNER_FIELDS_REQUIRED_HINT)
    expect(err).toMatchObject({ httpStatus: 422 })
  })

  it('a field-keyed 422 about other fields gets no hint', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(resp(422, { status_code: '22', errors: { agentName: 'The agent name field is required.' } })))
    const err = await new SsivcClient('https://ssivc.test/api').createSessionChallenge(body as never).then(() => new Error('resolved'), (e: unknown) => e as Error)
    expect(err.message).toContain('agentName: The agent name field is required.')
    expect(err.message).not.toContain(OWNER_FIELDS_REQUIRED_HINT)
  })

  it('any other 422 is left as it was', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(resp(422, { errors: ['agentName is too long'] })))
    const err = await new SsivcClient('https://ssivc.test/api').createSessionChallenge(body as never).then(() => new Error('resolved'), (e: unknown) => e as Error)
    expect(err.message).not.toContain(OWNER_FIELDS_REQUIRED_HINT)
  })
})
