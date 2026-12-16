/**
 * mainnet issues Agent Cert under the templates released on 2026-12-15, like testnet. A new credential under
 * a legacy AI Birthcert template is refused (before anything is paid or sent), while credentials already held under those
 * templates are still found, presented, and revealed by their own claim root.
 */
import { describe, expect, it, vi } from 'vitest'
import {
  AI_BIRTHCERT_RETIRED,
  LEGACY_MAINNET_BASIC_AI_BIRTHCERT_TEMPLATE_ID,
  LEGACY_MAINNET_VERIFIED_AI_BIRTHCERT_TEMPLATE_ID,
  MAINNET_AGENT_CERT_BASIC_TEMPLATE_ID,
  MAINNET_AGENT_CERT_VERIFIED_TEMPLATE_ID,
  legacyIssuanceRefusal,
  legacyTemplateIdsFor,
} from '../agent-cert-templates'
import { loadConfig } from '../config'
import { createTools } from '../mcp-tools'
import { resolvePassDesignId, resolveTemplateAlias, derivedAttributeKeys } from '../template-aliases'
import { createHeldCredentialFinder } from '../held-credential'
import { VERIFIED_AI_BIRTHCERT } from '../orchestrator/preflight'
import { requestAiBirthcertVerification } from '../orchestrator/verify-ai-birthcert'
import { defaultRevealFor } from '../default-reveal'
import type { CachedVc, VcCacheStore } from '../clients/vc-cache'
import { fakeRegistry } from './helpers/fake-registry.js'

const MAINNET = 'zetrix:mainnet'
const TESTNET_VERIFIED = 'did:zid:6275ce616055a44632c86aeea9176232fb24f9a6c6d4fe0cf7c3f5de97ad2da4'
const TESTNET_BASIC = 'did:zid:3156551c0f6c2eefe1980d8c4bc350650b928640ae767450cfaf45e774bc63aa'
const OVERRIDE_VERIFIED = 'did:zid:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
// Read from the mainnet template registry (ZTX3GqJM1U6ifMPonwD4fGvrgoTKJua7b2cKX) on 2026-12-15.
const REAL_MAINNET_VERIFIED = 'did:zid:9496ff2191057a607ff9a05612f46db64938d77784b391d882693bfe337a0857'
const REAL_MAINNET_BASIC = 'did:zid:f57f2270df54fab42e8ae95d21853bff5cd0ed755a668a3bf54e72d8a00bbe91'
const REAL_MAINNET_BASIC_PASS_DESIGN = 'did:zid:ff04c93a9906059ade4dfb95e724a1a47cdf43cf55bd3bfb121376958ab604c2'
const NOW = new Date('2026-12-15T00:00:00Z')

const legacyVerifiedVc = {
  id: 'did:zid:legacy-verified',
  validUntil: '2099-01-01T00:00:00Z',
  credentialSubject: {
    id: 'did:zid:h',
    verifiedAiBirthcert: { agentName: 'Bot', ownerName: 'Ali', ownerVerified: 'true', evidenceProvider: 'MyDigital ID' },
  },
}
const legacyBasicVc = { id: 'did:zid:legacy-basic', credentialSubject: { id: 'did:zid:h', aiBirthcert: { agentUsername: 'bot', id: 'bot' } } }
const agentCertVerifiedVc = {
  id: 'did:zid:agent-cert-verified',
  validUntil: '2099-01-01T00:00:00Z',
  credentialSubject: { id: 'did:zid:h', 'verifiedAgentCert1.0.0': { agentName: 'Bot', ownerVerified: 'true', evidenceProvider: 'MyDigital ID' } },
}

const entry = (templateId: string, vc: unknown, over: Partial<CachedVc> = {}): CachedVc => ({
  templateId,
  vc,
  vcId: (vc as { id: string }).id,
  issuedAt: '2026-01-01T00:00:00Z',
  validUntil: '2099-01-01T00:00:00Z',
  ...over,
})
const cacheOf = (...entries: CachedVc[]): VcCacheStore => ({
  get: vi.fn(async (id: string) => entries.find((e) => e.templateId === id) ?? null),
  set: vi.fn(async () => undefined),
  list: vi.fn(async () => entries),
})

describe('agent-cert-templates', () => {
  it('pins the released mainnet ids and the Basic pass design', () => {
    expect(MAINNET_AGENT_CERT_VERIFIED_TEMPLATE_ID).toBe(REAL_MAINNET_VERIFIED)
    expect(MAINNET_AGENT_CERT_BASIC_TEMPLATE_ID).toBe(REAL_MAINNET_BASIC)
    expect(resolvePassDesignId(REAL_MAINNET_BASIC, MAINNET)).toBe(REAL_MAINNET_BASIC_PASS_DESIGN)
  })

  it('refuses only the legacy AI Birthcert ids for new issuance, with the retired code', () => {
    expect(legacyIssuanceRefusal(LEGACY_MAINNET_BASIC_AI_BIRTHCERT_TEMPLATE_ID, MAINNET)).toMatch(
      new RegExp(`^${AI_BIRTHCERT_RETIRED}: The Basic AI Birthcert is no longer issued`),
    )
    expect(legacyIssuanceRefusal(LEGACY_MAINNET_VERIFIED_AI_BIRTHCERT_TEMPLATE_ID.toUpperCase(), MAINNET)).toMatch(
      /Verified AI Birthcert is no longer issued.*request_ai_birthcert_verification/,
    )
    for (const id of [REAL_MAINNET_BASIC, REAL_MAINNET_VERIFIED, TESTNET_BASIC, undefined]) expect(legacyIssuanceRefusal(id, MAINNET)).toBeUndefined()
    expect(legacyIssuanceRefusal(LEGACY_MAINNET_BASIC_AI_BIRTHCERT_TEMPLATE_ID, 'zetrix:testnet')).toBeUndefined()
  })

  it('names the legacy AI Birthcert ids per kind on mainnet, none on testnet', () => {
    expect(legacyTemplateIdsFor('basic', MAINNET)).toEqual(['did:zid:19091d19049abb8869b4b8e2f4a887bd1d1d86e5f5ebd0c8297000255f67765b'])
    expect(legacyTemplateIdsFor('verified', MAINNET)).toEqual(['did:zid:2d8f9476809fe20de103c43438f738a122ef53665e0b615b7414bdf1f1b19b52'])
    expect(legacyTemplateIdsFor('basic', 'zetrix:testnet')).toEqual([])
    expect(legacyTemplateIdsFor('verified', 'zetrix:testnet')).toEqual([])
  })
})

describe('mainnet template ids', () => {
  const base = { ZETRIX_NETWORK: MAINNET, HSM_PASSWORD: 'pw123456' } as NodeJS.ProcessEnv

  it('the Verified template derives to Verified Agent Cert 1.0.0 on mainnet', () => {
    expect(loadConfig(base).aiBirthcertVerifiedTemplateId).toBe(REAL_MAINNET_VERIFIED)
  })

  it('an env override still wins', () => {
    expect(loadConfig({ ...base, AI_BIRTHCERT_VERIFIED_TEMPLATE_ID: OVERRIDE_VERIFIED }).aiBirthcertVerifiedTemplateId).toBe(OVERRIDE_VERIFIED)
  })

  it('the Basic name resolves to the mainnet Basic Agent Cert, with its pass design and nothing derived', () => {
    expect(resolveTemplateAlias('Agent Cert', MAINNET)).toBe(REAL_MAINNET_BASIC)
    expect(resolveTemplateAlias('AI Birthcert', MAINNET)).toBe(REAL_MAINNET_BASIC)
    expect(resolvePassDesignId('AI Birthcert', MAINNET)).toBe(REAL_MAINNET_BASIC_PASS_DESIGN)
    expect(derivedAttributeKeys('AI Birthcert', MAINNET)).toEqual([])
  })
})

function mainnetTools(over: Record<string, unknown> = {}) {
  const stop = async () => {
    throw new Error('stop here')
  }
  const mbi = { applyChallenge: vi.fn(stop), applySettle: vi.fn(), quote: vi.fn(stop) }
  const sign = vi.fn(async () => ({ signBlob: 'sig', publicKey: 'pk' }))
  const pay = vi.fn()
  const resolveTemplateFields = vi.fn(async () => ({ required: ['agentName'], allKeys: ['agentName', 'agentPurpose'] }))
  const verifyRequest = vi.fn(async () => ({ error: 'stop here' }))
  const queryTokenBalance = vi.fn(async (t: string) => ({ token: t, balance: '1' }))
  const deps = {
    config: { holderDid: 'did:zid:h', zetrixAddress: 'ZTX3H', network: MAINNET, aiBirthcertVerifiedTemplateId: MAINNET_AGENT_CERT_VERIFIED_TEMPLATE_ID },
    makeWallet: vi.fn() as never,
    payer: vi.fn(),
    subscribeDeps: { mbi: mbi as never, sign, pay, holderDid: 'did:zid:h', resolveTemplateFields },
    createAccount: vi.fn(),
    saveAccount: vi.fn(),
    queryContract: vi.fn(),
    chainQuery: vi.fn(),
    checkActivationStatus: vi.fn(),
    sleep: vi.fn(),
    queryTokenBalance,
    verifyAiBirthcert: { request: verifyRequest, check: vi.fn(), clearStuckReceipt: vi.fn() },
    ...over,
  }
  const nothingSent = () => {
    expect(mbi.applyChallenge).not.toHaveBeenCalled()
    expect(mbi.applySettle).not.toHaveBeenCalled()
    expect(mbi.quote).not.toHaveBeenCalled()
    expect(sign).not.toHaveBeenCalled()
    expect(pay).not.toHaveBeenCalled()
    expect(resolveTemplateFields).not.toHaveBeenCalled()
    expect(queryTokenBalance).not.toHaveBeenCalled()
  }
  return { tools: createTools(deps as never), mbi, pay, verifyRequest, resolveTemplateFields, nothingSent }
}

describe('new mainnet issuance goes ahead under the Agent Cert templates', () => {
  for (const name of ['AI Birthcert', 'Agent Cert', 'basic agent cert']) {
    it(`subscribe_and_issue("${name}") asks MBI to price the mainnet Basic Agent Cert`, async () => {
      const { tools, mbi } = mainnetTools()
      await tools.subscribe_and_issue({ templateId: name, attributes: { agentName: 'bot' } } as never).catch(() => undefined)
      expect(mbi.quote).toHaveBeenCalledWith(REAL_MAINNET_BASIC, expect.anything())
    })
  }

  it('subscribe_and_issue takes the raw mainnet Basic Agent Cert id too', async () => {
    const { tools, mbi } = mainnetTools()
    await tools.subscribe_and_issue({ templateId: REAL_MAINNET_BASIC, attributes: { agentName: 'bot' } } as never).catch(() => undefined)
    expect(mbi.quote).toHaveBeenCalledWith(REAL_MAINNET_BASIC, expect.anything())
  })

  for (const [label, legacyId] of [
    ['Basic', LEGACY_MAINNET_BASIC_AI_BIRTHCERT_TEMPLATE_ID],
    ['Verified', LEGACY_MAINNET_VERIFIED_AI_BIRTHCERT_TEMPLATE_ID],
  ] as const) {
    it(`subscribe_and_issue refuses a new credential under the legacy ${label} AI Birthcert id`, async () => {
      const { tools, nothingSent } = mainnetTools()
      const out = await tools.subscribe_and_issue({ templateId: ` ${legacyId.toUpperCase()} `, attributes: { agentUsername: 'bot' } } as never)
      expect(out).toMatchObject({ issued: false, nextStep: 'follow_message' })
      expect(out.reason).toMatch(new RegExp(`^${AI_BIRTHCERT_RETIRED}: `))
      expect(out.reason).toMatch(/[Nn]othing was paid/)
      nothingSent()
    })
  }

  it('get_template_schema reads the mainnet Basic Agent Cert from chain', async () => {
    const { tools, resolveTemplateFields } = mainnetTools()
    const out = await tools.get_template_schema({ templateId: 'AI Birthcert' })
    expect(resolveTemplateFields).toHaveBeenCalledWith(REAL_MAINNET_BASIC)
    expect(out.error).toBeUndefined()
  })

  it('credential_preflight for the Basic one asks MBI for a quote', async () => {
    const { tools, mbi, resolveTemplateFields } = mainnetTools()
    const out = (await tools.credential_preflight({ credential: 'AI Birthcert' })) as { blockers: string[] }
    expect(resolveTemplateFields).toHaveBeenCalledWith(REAL_MAINNET_BASIC)
    expect(mbi.quote).toHaveBeenCalledWith(REAL_MAINNET_BASIC, expect.anything())
    expect(out.blockers.join(' ')).not.toMatch(AI_BIRTHCERT_RETIRED)
  })

  it('credential_preflight for the legacy Basic AI Birthcert id returns the refusal, not a quote', async () => {
    const { tools, nothingSent } = mainnetTools()
    const out = (await tools.credential_preflight({ credential: LEGACY_MAINNET_BASIC_AI_BIRTHCERT_TEMPLATE_ID })) as { ready: boolean; blockers: string[] }
    expect(out.ready).toBe(false)
    expect(out.blockers[0]).toMatch(new RegExp(`^${AI_BIRTHCERT_RETIRED}: `))
    nothingSent()
  })

  it('credential_preflight for the Verified one asks for a quote', async () => {
    const { tools, verifyRequest } = mainnetTools()
    await tools.credential_preflight({ credential: VERIFIED_AI_BIRTHCERT })
    expect(verifyRequest).toHaveBeenCalled()
  })

  it('credential_preflight still says "you already have one" for a held legacy credential', async () => {
    const cache = cacheOf(entry(LEGACY_MAINNET_VERIFIED_AI_BIRTHCERT_TEMPLATE_ID, legacyVerifiedVc))
    const findHeldCredential = createHeldCredentialFinder({ cache, network: MAINNET, verifiedTemplateId: MAINNET_AGENT_CERT_VERIFIED_TEMPLATE_ID, now: () => NOW })
    const { tools, nothingSent } = mainnetTools({ findHeldCredential })
    const out = (await tools.credential_preflight({ credential: VERIFIED_AI_BIRTHCERT })) as { alreadyHeld?: { vcId?: string }; nextStep?: string }
    expect(out.alreadyHeld?.vcId).toBe('did:zid:legacy-verified')
    expect(out.nextStep).toBe('tell_user_already_held')
    nothingSent()
  })

  it('credential_preflight with replacing: true on a held legacy one prices the renewal', async () => {
    const cache = cacheOf(entry(LEGACY_MAINNET_VERIFIED_AI_BIRTHCERT_TEMPLATE_ID, legacyVerifiedVc))
    const findHeldCredential = createHeldCredentialFinder({ cache, network: MAINNET, verifiedTemplateId: MAINNET_AGENT_CERT_VERIFIED_TEMPLATE_ID, now: () => NOW })
    const { tools, verifyRequest } = mainnetTools({ findHeldCredential })
    await tools.credential_preflight({ credential: VERIFIED_AI_BIRTHCERT, replacing: true })
    expect(verifyRequest).toHaveBeenCalledWith(expect.objectContaining({ replacing: true }))
  })

  it('testnet is untouched: the Basic Agent Cert is quoted as before', async () => {
    const { tools, resolveTemplateFields } = mainnetTools({
      config: { holderDid: 'did:zid:h', zetrixAddress: 'ZTX3H', network: 'zetrix:testnet', aiBirthcertVerifiedTemplateId: TESTNET_VERIFIED },
    })
    await tools.credential_preflight({ credential: 'AI Birthcert' })
    expect(resolveTemplateFields).toHaveBeenCalledWith(TESTNET_BASIC)
  })
})

function verificationDeps(cache: VcCacheStore, network = MAINNET) {
  const ssivc = {
    createSessionChallenge: vi.fn(),
    createSessionSettle: vi.fn(),
    createSessionWithReceipt: vi.fn(),
    getSession: vi.fn(),
    quoteSession: vi.fn(async () => ({ paymentRequired: true, accepts: [] })),
    startSession: vi.fn(),
  }
  const pay = vi.fn()
  const deps = {
    ssivc,
    signHexBlob: vi.fn(async () => ({ signBlob: 'sig' })),
    messageSigner: vi.fn(),
    mbi: { downloadVcs: vi.fn() },
    pay,
    publicKeyHex: 'b001',
    address: 'ZTX3F7fCN3zDga7qPxwxfpRRXiVa2pDdGCgxw',
    holderDid: 'did:zid:h',
    now: () => NOW,
    sessionStore: { get: vi.fn(async () => null), set: vi.fn(), clear: vi.fn() },
    cache,
    verifiedTemplateId: REAL_MAINNET_VERIFIED,
    network,
  }
  return { deps, ssivc, pay }
}

describe('request_ai_birthcert_verification goes ahead on the mainnet Verified template', () => {
  it('asks SSIVC for a quote under the mainnet id', async () => {
    const { deps, ssivc } = verificationDeps(cacheOf())
    await requestAiBirthcertVerification(deps as never, { agentName: 'bot', dryRun: true } as never).catch(() => undefined)
    expect(Object.values(ssivc).some((fn) => fn.mock.calls.length > 0)).toBe(true)
  })
})

describe('renewal finds a Verified credential held under the legacy template', () => {
  it('a new request stops and names the legacy credential, before anything is paid', async () => {
    const { deps, ssivc, pay } = verificationDeps(cacheOf(entry(LEGACY_MAINNET_VERIFIED_AI_BIRTHCERT_TEMPLATE_ID, legacyVerifiedVc)))
    const out = (await requestAiBirthcertVerification(deps as never, { agentName: 'bot' } as never)) as {
      existingVerifiedVc?: { vcId: string }
      nextStep?: string
    }
    expect(out.existingVerifiedVc?.vcId).toBe('did:zid:legacy-verified')
    expect(out.nextStep).toBe('ask_user_whether_to_replace')
    expect(pay).not.toHaveBeenCalled()
    expect(ssivc.createSessionChallenge).not.toHaveBeenCalled()
  })

  it('a dry-run renewal is priced as a replacement', async () => {
    const { deps, ssivc } = verificationDeps(cacheOf(entry(LEGACY_MAINNET_VERIFIED_AI_BIRTHCERT_TEMPLATE_ID, legacyVerifiedVc)))
    await requestAiBirthcertVerification(deps as never, { agentName: 'bot', dryRun: true, replacing: true } as never)
    expect(ssivc.quoteSession).toHaveBeenCalledWith(expect.objectContaining({ replacing: true }))
  })

  it('on testnet the legacy mainnet template is not looked under', async () => {
    const { deps, ssivc } = verificationDeps(cacheOf(entry(LEGACY_MAINNET_VERIFIED_AI_BIRTHCERT_TEMPLATE_ID, legacyVerifiedVc)), 'zetrix:testnet')
    // Nothing held, so the request goes on to SSIVC (whose stub here answers nothing useful).
    const out = (await requestAiBirthcertVerification(deps as never, { agentName: 'bot' } as never).catch(() => ({}))) as { existingVerifiedVc?: unknown }
    expect(out.existingVerifiedVc).toBeUndefined()
    expect(Object.values(ssivc).some((fn) => fn.mock.calls.length > 0)).toBe(true)
  })
})

describe('legacy AI Birthcert credentials stay accepted on mainnet', () => {
  const finder = (cache: VcCacheStore) =>
    createHeldCredentialFinder({ cache, network: MAINNET, verifiedTemplateId: MAINNET_AGENT_CERT_VERIFIED_TEMPLATE_ID, now: () => NOW })

  it('the finder sees a legacy Verified AI Birthcert', async () => {
    const held = await finder(cacheOf(entry(LEGACY_MAINNET_VERIFIED_AI_BIRTHCERT_TEMPLATE_ID, legacyVerifiedVc)))(VERIFIED_AI_BIRTHCERT)
    expect(held?.vcId).toBe('did:zid:legacy-verified')
  })

  it('the finder sees a legacy Basic AI Birthcert by name', async () => {
    const find = finder(cacheOf(entry(LEGACY_MAINNET_BASIC_AI_BIRTHCERT_TEMPLATE_ID, legacyBasicVc)))
    expect((await find('AI Birthcert'))?.vcId).toBe('did:zid:legacy-basic')
    expect((await find('Agent Cert'))?.vcId).toBe('did:zid:legacy-basic')
  })

  it('the finder prefers a credential under the current template over a legacy one', async () => {
    const held = await finder(
      cacheOf(entry(LEGACY_MAINNET_VERIFIED_AI_BIRTHCERT_TEMPLATE_ID, legacyVerifiedVc), entry(MAINNET_AGENT_CERT_VERIFIED_TEMPLATE_ID, agentCertVerifiedVc)),
    )(VERIFIED_AI_BIRTHCERT)
    expect(held?.vcId).toBe('did:zid:agent-cert-verified')
  })

  it('the finder reports an expired legacy Verified one as expired when nothing valid is held', async () => {
    const held = await finder(cacheOf(entry(LEGACY_MAINNET_VERIFIED_AI_BIRTHCERT_TEMPLATE_ID, legacyVerifiedVc, { validUntil: '2026-01-01T00:00:00Z' })))(
      VERIFIED_AI_BIRTHCERT,
    )
    expect(held).toMatchObject({ vcId: 'did:zid:legacy-verified', expired: true })
  })

  it('on testnet the finder does not look under the legacy mainnet templates', async () => {
    const find = createHeldCredentialFinder({
      cache: cacheOf(entry(LEGACY_MAINNET_VERIFIED_AI_BIRTHCERT_TEMPLATE_ID, legacyVerifiedVc)),
      network: 'zetrix:testnet',
      verifiedTemplateId: TESTNET_VERIFIED,
      now: () => NOW,
    })
    expect(await find(VERIFIED_AI_BIRTHCERT)).toBeUndefined()
  })

  const link = { created: true, link: 'https://link.myid.test/x', referenceId: 'r', message: 'ok' }
  const qrTools = (cache: VcCacheStore, verifiedTemplateId = MAINNET_AGENT_CERT_VERIFIED_TEMPLATE_ID) => {
    const createVerificationLink = vi.fn().mockResolvedValue(link)
    const tools = createTools({
      config: { holderDid: 'did:zid:h', zetrixAddress: 'ZTX3H', network: MAINNET, aiBirthcertVerifiedTemplateId: verifiedTemplateId },
      cache,
      createVerificationLink,
    } as never)
    return { tools, createVerificationLink }
  }

  it('create_verification_qr presents a legacy Verified AI Birthcert with its own reveal set', async () => {
    const { tools, createVerificationLink } = qrTools(cacheOf(entry(LEGACY_MAINNET_VERIFIED_AI_BIRTHCERT_TEMPLATE_ID, legacyVerifiedVc)))
    const out = await tools.create_verification_qr({})
    expect(out).toMatchObject({ created: true, credentialKind: 'verified' })
    expect(createVerificationLink.mock.calls[0][0].vc).toEqual(legacyVerifiedVc)
    expect(createVerificationLink.mock.calls[0][0].revealAttribute).toEqual([
      'verifiedAiBirthcert.agentName',
      'verifiedAiBirthcert.evidenceProvider',
      'verifiedAiBirthcert.ownerVerified',
    ])
  })

  it('create_verification_qr presents a legacy Basic AI Birthcert with its own reveal set', async () => {
    const { tools, createVerificationLink } = qrTools(cacheOf(entry(LEGACY_MAINNET_BASIC_AI_BIRTHCERT_TEMPLATE_ID, legacyBasicVc)))
    const out = await tools.create_verification_qr({ credential: 'basic' })
    expect(out).toMatchObject({ created: true, credentialKind: 'basic' })
    expect(createVerificationLink.mock.calls[0][0].revealAttribute).toEqual(['aiBirthcert.agentUsername'])
  })

  it('create_verification_qr gives a mainnet Agent Cert credential the Agent Cert reveal set', async () => {
    const { tools, createVerificationLink } = qrTools(cacheOf(entry(REAL_MAINNET_VERIFIED, agentCertVerifiedVc)), REAL_MAINNET_VERIFIED)
    await tools.create_verification_qr({})
    expect(createVerificationLink.mock.calls[0][0].revealAttribute).toEqual([
      'verifiedAgentCert1.0.0.agentName',
      'verifiedAgentCert1.0.0.evidenceProvider',
      'verifiedAgentCert1.0.0.ownerVerified',
    ])
  })

  it('create_verification_qr recognises a passed-in legacy credential the wallet holds', async () => {
    const { tools, createVerificationLink } = qrTools(cacheOf(entry(LEGACY_MAINNET_VERIFIED_AI_BIRTHCERT_TEMPLATE_ID, legacyVerifiedVc)))
    const out = await tools.create_verification_qr({ vc: legacyVerifiedVc })
    expect(out).toMatchObject({ credentialKind: 'verified' })
    expect(createVerificationLink.mock.calls[0][0].revealAttribute).toContain('verifiedAiBirthcert.ownerVerified')
  })

  it('prove_identity presents a legacy Verified AI Birthcert held on mainnet', async () => {
    const AVG = 'https://avg.test'
    const SERVICE_DID = 'did:zid:acme-shop'
    const wallet = { respondToChallenge: vi.fn().mockResolvedValue({ headerValue: 'HDR', verified: true, presentationId: 'req-1' }) }
    const makeWallet = vi.fn().mockReturnValue(wallet)
    const avgPresentation = {
      preview: vi.fn().mockResolvedValue({ credentialQuery: undefined, serviceDid: SERVICE_DID, serviceName: 'Acme Shop', state: 'st' }),
      abort: vi.fn().mockResolvedValue(true),
    }
    const tools = createTools({
      config: { holderDid: 'did:zid:h', zetrixAddress: 'ZTX3H', network: MAINNET, verifierPin: AVG, aiBirthcertVerifiedTemplateId: MAINNET_AGENT_CERT_VERIFIED_TEMPLATE_ID },
      cache: cacheOf(entry(LEGACY_MAINNET_VERIFIED_AI_BIRTHCERT_TEMPLATE_ID, legacyVerifiedVc)),
      makeWallet,
      avgPresentationFor: vi.fn(() => avgPresentation),
      registry: fakeRegistry({ [SERVICE_DID]: { name: 'Acme Shop', avgUrl: AVG } }).dep(),
    } as never)
    const header = Buffer.from(
      JSON.stringify({ request_id: 'req-1', request_uri: `${AVG}/v1/presentation/req-1`, verification_data: { requestUri: `${AVG}/v1/presentation/req-1`, nonce: 'n1' }, nonce: 'n1' }),
      'utf8',
    ).toString('base64url')
    const out = await tools.prove_identity({ proofRequest: header })
    expect(out).toMatchObject({ proofResponseHeader: 'HDR', verified: true })
    const presented = makeWallet.mock.calls[0][0] as { vc?: unknown; revealAttribute: string[] }
    expect(presented.revealAttribute).toEqual(expect.arrayContaining(['verifiedAiBirthcert.ownerVerified']))
  })
})

describe('defaultRevealFor follows the credential’s own claim root', () => {
  it('a legacy root gets the legacy set, whatever the network', () => {
    expect(defaultRevealFor('verified', legacyVerifiedVc)).toEqual([
      'verifiedAiBirthcert.agentName',
      'verifiedAiBirthcert.evidenceProvider',
      'verifiedAiBirthcert.ownerVerified',
    ])
    expect(defaultRevealFor('basic', legacyBasicVc)).toEqual(['aiBirthcert.agentUsername'])
  })

  it('an Agent Cert root, or no readable root, gets the Agent Cert set', () => {
    expect(defaultRevealFor('verified', agentCertVerifiedVc)).toEqual(['verifiedAgentCert1.0.0.agentName', 'verifiedAgentCert1.0.0.evidenceProvider', 'verifiedAgentCert1.0.0.ownerVerified'])
    expect(defaultRevealFor('basic')).toEqual(['basicAgentCert.agentName'])
    expect(defaultRevealFor('verified', { id: 'x' })).toEqual(['verifiedAgentCert.agentName', 'verifiedAgentCert.evidenceProvider', 'verifiedAgentCert.ownerVerified'])
  })
})
