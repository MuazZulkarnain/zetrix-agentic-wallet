import { AGENT_CERT_TEMPLATES, claimsUnder } from '../agent-cert-templates.js'
import { extractValidUntil, isVcValid, type VcCacheStore } from '../clients/vc-cache.js'
import { ProveRefusal } from './prove-refusal.js'

/**
 * True when the VC is a Verified credential: the owner's identity was verified at issuance (`ownerVerified` is exactly
 * "true"). This is the test the verification gateway applies, and the only level it accepts, so a Basic one is never
 * presented.
 */
export function isVerifiedBirthcert(vc: unknown): boolean {
  return AGENT_CERT_TEMPLATES.some((t) => t.kind === 'verified' && claimsUnder(t, vc)?.ownerVerified === 'true')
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
  /** Other templates the same credential may still be cached under (the legacy Verified AI Birthcert), tried in order after it. */
  alsoTemplateIds?: readonly string[]
  now?: Date
}): Promise<{ vc: unknown; source: 'cache' | 'explicit' }> {
  const now = opts.now ?? new Date()

  if (opts.explicitVc !== undefined) {
    if (!isVerifiedBirthcert(opts.explicitVc)) throw new ProveRefusal('CREDENTIAL_NOT_HELD', NOT_HELD)
    // An unparseable expiry fails closed, the same as a cached one.
    if (!isVcValid({ validUntil: extractValidUntil(opts.explicitVc) }, now)) throw new ProveRefusal('CREDENTIAL_EXPIRED', EXPIRED)
    return { vc: opts.explicitVc, source: 'explicit' }
  }

  // The first valid one wins; an expired one is only reported when nothing valid is held under any of the templates.
  let expired = false
  for (const templateId of [opts.verifiedTemplateId, ...(opts.alsoTemplateIds ?? [])]) {
    const entry = await opts.cache.get(templateId)
    if (!entry) continue
    if (isVcValid(entry, now)) return { vc: entry.vc, source: 'cache' }
    expired = true
  }
  if (expired) throw new ProveRefusal('CREDENTIAL_EXPIRED', EXPIRED)
  throw new ProveRefusal('CREDENTIAL_NOT_HELD', NOT_HELD)
}
