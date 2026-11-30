import { describe, it, expect } from 'vitest'
import type { CachedVc, VcCacheStore } from '../clients/vc-cache'
import { selectPresentableCredential, isVerifiedBirthcert } from '../orchestrator/present-credential'
import { ProveRefusal, type ProveRefusalCode } from '../orchestrator/prove-refusal'

const VERIFIED = 'tpl-verified'
const BASIC = 'tpl-basic'
const NOW = new Date('2026-11-25T00:00:00Z')

const verifiedVc = (validUntil = '2027-09-28T00:00:00Z') => ({
  id: 'did:zid:verified',
  validUntil,
  credentialSubject: { id: 'did:zid:holder', verifiedAgentCert: { agentName: 'a', ownerVerified: 'true' } },
})
const basicVc = () => ({
  id: 'did:zid:basic',
  validUntil: '2027-09-28T00:00:00Z',
  credentialSubject: { id: 'did:zid:holder', basicAgentCert: { agentName: 'a' } },
})

const entry = (templateId: string, vc: unknown, validUntil?: string): CachedVc => ({
  templateId,
  vc,
  issuedAt: '2026-01-01T00:00:00Z',
  validUntil,
})

const cacheOf = (...entries: CachedVc[]): VcCacheStore => ({
  get: async (id) => entries.find((e) => e.templateId === id) ?? null,
  set: async () => {},
  list: async () => entries,
})

async function refusalOf(p: Promise<unknown>): Promise<ProveRefusalCode> {
  try {
    await p
  } catch (err) {
    expect(err).toBeInstanceOf(ProveRefusal)
    return (err as ProveRefusal).code
  }
  throw new Error('expected a refusal, but the call succeeded')
}

describe('selectPresentableCredential — from the cache', () => {
  it('returns the Verified credential when Basic and Verified are both cached', async () => {
    const v = verifiedVc()
    const cache = cacheOf(entry(BASIC, basicVc(), '2027-09-28T00:00:00Z'), entry(VERIFIED, v, '2027-09-28T00:00:00Z'))
    const out = await selectPresentableCredential({ cache, verifiedTemplateId: VERIFIED, now: NOW })
    expect(out).toEqual({ vc: v, source: 'cache' })
  })

  it('CREDENTIAL_NOT_HELD when only a Basic birthcert is cached', async () => {
    const cache = cacheOf(entry(BASIC, basicVc(), '2027-09-28T00:00:00Z'))
    expect(await refusalOf(selectPresentableCredential({ cache, verifiedTemplateId: VERIFIED, now: NOW }))).toBe('CREDENTIAL_NOT_HELD')
  })

  it('CREDENTIAL_NOT_HELD when the cache is empty', async () => {
    expect(await refusalOf(selectPresentableCredential({ cache: cacheOf(), verifiedTemplateId: VERIFIED, now: NOW }))).toBe('CREDENTIAL_NOT_HELD')
  })

  it('CREDENTIAL_EXPIRED when the Verified entry\'s validUntil is before now, even with a valid Basic cached', async () => {
    const cache = cacheOf(
      entry(BASIC, basicVc(), '2027-09-28T00:00:00Z'),
      entry(VERIFIED, verifiedVc('2026-01-01T00:00:00Z'), '2026-01-01T00:00:00Z'),
    )
    expect(await refusalOf(selectPresentableCredential({ cache, verifiedTemplateId: VERIFIED, now: NOW }))).toBe('CREDENTIAL_EXPIRED')
  })

  it('CREDENTIAL_EXPIRED when validUntil is malformed', async () => {
    const cache = cacheOf(entry(VERIFIED, verifiedVc('not-a-date'), 'not-a-date'))
    expect(await refusalOf(selectPresentableCredential({ cache, verifiedTemplateId: VERIFIED, now: NOW }))).toBe('CREDENTIAL_EXPIRED')
  })

  it('the not-held message tells the agent how to get one and names no host', async () => {
    try {
      await selectPresentableCredential({ cache: cacheOf(), verifiedTemplateId: VERIFIED, now: NOW })
      throw new Error('expected a refusal')
    } catch (err) {
      expect((err as Error).message).toMatch(/Verified AI Birthcert/)
      expect((err as Error).message).toMatch(/subscribe_and_issue/)
      expect((err as Error).message).not.toMatch(/https?:\/\//)
    }
  })
})

describe('selectPresentableCredential — an explicit vc', () => {
  it('explicit vc without verifiedAiBirthcert.ownerVerified === "true" → CREDENTIAL_NOT_HELD', async () => {
    expect(
      await refusalOf(selectPresentableCredential({ cache: cacheOf(), verifiedTemplateId: VERIFIED, explicitVc: basicVc(), now: NOW })),
    ).toBe('CREDENTIAL_NOT_HELD')
  })

  it('explicit expired vc → CREDENTIAL_EXPIRED', async () => {
    const vc = verifiedVc('2026-01-01T00:00:00Z')
    expect(await refusalOf(selectPresentableCredential({ cache: cacheOf(), verifiedTemplateId: VERIFIED, explicitVc: vc, now: NOW }))).toBe(
      'CREDENTIAL_EXPIRED',
    )
  })

  it('explicit vc with an unparseable validUntil → CREDENTIAL_EXPIRED', async () => {
    const vc = verifiedVc('soon')
    expect(await refusalOf(selectPresentableCredential({ cache: cacheOf(), verifiedTemplateId: VERIFIED, explicitVc: vc, now: NOW }))).toBe(
      'CREDENTIAL_EXPIRED',
    )
  })

  it('explicit valid Verified vc is returned with source \'explicit\'', async () => {
    const vc = verifiedVc()
    const out = await selectPresentableCredential({ cache: cacheOf(), verifiedTemplateId: VERIFIED, explicitVc: vc, now: NOW })
    expect(out).toEqual({ vc, source: 'explicit' })
  })
})

describe('isVerifiedBirthcert', () => {
  it('is true only for ownerVerified === "true"', () => {
    expect(isVerifiedBirthcert(verifiedVc())).toBe(true)
    expect(isVerifiedBirthcert(basicVc())).toBe(false)
    expect(isVerifiedBirthcert({ credentialSubject: { verifiedAiBirthcert: { ownerVerified: true } } })).toBe(false)
    expect(isVerifiedBirthcert(null)).toBe(false)
  })

  it('accepts the Verified Agent Cert root (testnet)', () => {
    expect(isVerifiedBirthcert({ credentialSubject: { verifiedAgentCert: { ownerVerified: 'true' } } })).toBe(true)
    expect(isVerifiedBirthcert({ credentialSubject: { verifiedAgentCert: { ownerVerified: true } } })).toBe(false)
    expect(isVerifiedBirthcert({ credentialSubject: { verifiedAgentCert: { ownerVerified: 'false' } } })).toBe(false)
  })

  it('still accepts the Verified AI Birthcert root (mainnet)', () => {
    expect(isVerifiedBirthcert({ credentialSubject: { verifiedAiBirthcert: { ownerVerified: 'true' } } })).toBe(true)
    expect(isVerifiedBirthcert({ credentialSubject: { verifiedAiBirthcert: { ownerVerified: 'false' } } })).toBe(false)
  })

  it('never accepts a Basic root, whatever it carries', () => {
    expect(isVerifiedBirthcert({ credentialSubject: { basicAgentCert: { agentName: 'a', ownerVerified: 'true' } } })).toBe(false)
    expect(isVerifiedBirthcert({ credentialSubject: { aiBirthcert: { agentUsername: 'a', ownerVerified: 'true' } } })).toBe(false)
    expect(isVerifiedBirthcert({ credentialSubject: { verifiedAgentCert: null, verifiedAiBirthcert: 'true' } })).toBe(false)
  })
})
