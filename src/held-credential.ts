/**
 * "Does this wallet already hold a valid copy of this credential?" — answered locally and for free.
 *
 * It looks at the credentials the wallet has SAVED (the same cache subscribe_and_issue and
 * check_ai_birthcert_verification write to), under the template the credential is issued from. It makes no network call,
 * and it counts a credential as held only while it is still valid: an expired one is not worth keeping, and buying a new
 * one is then the right move. One exception: an expired Verified AI Birthcert it can name is reported with
 * `expired: true`, because a new one replaces it and SSIVC prices a replacement as one.
 *
 * What it cannot see: a credential that was paid for and issued but never collected with check_ai_birthcert_verification
 * is not in the cache yet. The paid request_ai_birthcert_verification call has the heavier guard for that case, which also
 * consults the session store; this is the cheap check that lets the free preflight say "you already have one" before the
 * agent has asked the user for anything.
 *
 * On mainnet a credential issued under the legacy AI Birthcert templates (Basic or Verified), before Agent Cert replaced them,
 * still counts as held: it is looked up after the current template, which wins when both are held.
 */

import { isVcValid, type CachedVc, type VcCacheStore } from './clients/vc-cache.js'
import { legacyTemplateIdsFor } from './agent-cert-templates.js'
import { resolveTemplateAlias } from './template-aliases.js'
import { VERIFIED_AI_BIRTHCERT, type HeldCredential } from './orchestrator/preflight.js'

export interface HeldCredentialFinderDeps {
  cache: VcCacheStore
  network: string
  /** The Verified credential's own templateId; undefined means nothing can be said. */
  verifiedTemplateId?: string
  now?: () => Date
}

export function createHeldCredentialFinder(deps: HeldCredentialFinderDeps): (credential: string) => Promise<HeldCredential | undefined> {
  const basicTemplateId = resolveTemplateAlias('ai birthcert', deps.network)

  return async (credential) => {
    const isVerified = credential === VERIFIED_AI_BIRTHCERT
    const templateId = isVerified ? deps.verifiedTemplateId : (resolveTemplateAlias(credential, deps.network) ?? credential)
    // Not a guess: with no template to look under, "nothing is held" would be a claim this cannot support.
    if (!templateId) return undefined

    // The current template first, then (for the Basic or Verified agent credential) the legacy ones it replaced.
    const kind = isVerified ? 'verified' : templateId === basicTemplateId ? 'basic' : undefined
    const candidates = [templateId, ...(kind ? legacyTemplateIdsFor(kind, deps.network) : [])]
    const now = deps.now?.() ?? new Date()
    let entry: CachedVc | undefined
    let expiredEntry: CachedVc | undefined
    for (const id of candidates) {
      const found = await deps.cache.get(id)
      if (!found) continue
      if (isVcValid(found, now)) {
        entry = found
        break
      }
      expiredEntry ??= found
    }
    if (!entry) {
      // an expired Verified one it can name is reported, because a new one replaces it.
      if (!(isVerified && expiredEntry?.vcId)) return undefined
      entry = expiredEntry
    }
    const expired = entry === expiredEntry

    const label = isVerified
      ? 'Verified AI Birthcert'
      : templateId === basicTemplateId
        ? 'Basic AI Birthcert'
        : `credential for template ${templateId.slice(0, 18)}…`
    return {
      label,
      ...(entry.vcId ? { vcId: entry.vcId } : {}),
      ...(entry.validUntil ? { validUntil: entry.validUntil } : {}),
      ...(expired ? { expired: true as const } : {}),
    }
  }
}
