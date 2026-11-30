import { extractValidUntil, isVcValid, type VcCacheStore } from '../clients/vc-cache.js'
import { ProveRefusal } from './prove-refusal.js'

/**
 * The claim roots a Verified credential can carry: `verifiedAgentCert` (Verified Agent Cert, testnet) and
 * `verifiedAiBirthcert` (Verified AI Birthcert, mainnet until its Agent Cert templates are published).
 */
const VERIFIED_ROOTS = ['verifiedAgentCert', 'verifiedAiBirthcert'] as const

/**
 * True when the VC is a Verified credential: the owner's identity was verified at issuance (`ownerVerified` is exactly
 * "true"). This is the test the verification gateway applies, and the only level it accepts, so a Basic one is never
 * presented.
 */
export function isVerifiedBirthcert(vc: unknown): boolean {
  if (typeof vc !== 'object' || vc === null) return false
  const subject = (vc as Record<string, unknown>).credentialSubject
  if (typeof subject !== 'object' || subject === null) return false
  return VERIFIED_ROOTS.some((root) => {
    const verified = (subject as Record<string, unknown>)[root]
    return typeof verified === 'object' && verified !== null && (verified as Record<string, unknown>).ownerVerified === 'true'
  })
}

const NOT_HELD =
  'This wallet holds no Verified AI Birthcert, which is the only credential the verifier accepts. ' +
  'Get one first with subscribe_and_issue (the Verified AI Birthcert), then retry.'
const EXPIRED =
  'The held Verified AI Birthcert has expired, so it cannot be presented. ' +
  'Renew it with subscribe_and_issue (the Verified AI Birthcert), then retry.'

/**
 * The credential `prove_identity` presents. Only the Verified AI Birthcert qualifies: from the cache by its template id,
 * or an explicit VC the caller passed in. Anything else is refused with a coded reason rather than falling back.
 */
export async function selectPresentableCredential(opts: {
  cache: VcCacheStore
  verifiedTemplateId: string
  explicitVc?: unknown
  now?: Date
}): Promise<{ vc: unknown; source: 'cache' | 'explicit' }> {
  const now = opts.now ?? new Date()

  if (opts.explicitVc !== undefined) {
    if (!isVerifiedBirthcert(opts.explicitVc)) throw new ProveRefusal('CREDENTIAL_NOT_HELD', NOT_HELD)
    // An unparseable expiry fails closed, the same as a cached one.
    if (!isVcValid({ validUntil: extractValidUntil(opts.explicitVc) }, now)) throw new ProveRefusal('CREDENTIAL_EXPIRED', EXPIRED)
    return { vc: opts.explicitVc, source: 'explicit' }
  }

  const entry = await opts.cache.get(opts.verifiedTemplateId)
  if (!entry) throw new ProveRefusal('CREDENTIAL_NOT_HELD', NOT_HELD)
  if (!isVcValid(entry, now)) throw new ProveRefusal('CREDENTIAL_EXPIRED', EXPIRED)
  return { vc: entry.vc, source: 'cache' }
}
