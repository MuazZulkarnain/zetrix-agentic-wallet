/**
 * The owner's answers to the Verified Agent Cert owner question (SSIVC 1.5 `ownerConsent`), kept in memory only.
 *
 * Each question gets a fresh random consentId, bound to the owner DID, the wallet's holder DID and, when the question named
 * one, the agent. So a yes given for agent A is not a yes for agent B, and an id the wallet never handed out is not a yes at
 * all. A no forgets the id, so a later `approved: true` with it asks again instead of overriding the no. A yes lasts
 * {@link OWNER_CONSENT_TTL_MS} and is used up by the first real (not dry-run) request it lets through, so one yes starts at
 * most one session. A question that named no agent (credential_preflight before the name is known) binds its yes to the
 * first agent name a real request uses it with. A restart forgets everything: the owner is simply asked again.
 */

import { randomBytes } from 'node:crypto'

export const OWNER_CONSENT_TTL_MS = 15 * 60 * 1000

/** What a consentId is bound to. `agentName` undefined: the question named no agent. */
export interface OwnerConsentBinding {
  ownerDid: string
  holderDid: string
  agentName?: string
}

interface Entry extends OwnerConsentBinding {
  expiresAt: number
}

export interface OwnerConsentLedger {
  /** A fresh consentId for one question. */
  issue(binding: OwnerConsentBinding, now: Date): string
  /**
   * The owner's answer as passed, checked against what its consentId was issued for: 'yes', 'no' (the id is then
   * forgotten), or undefined when it is not a usable answer to a question this wallet asked (so the question is asked).
   */
  read(answer: unknown, binding: OwnerConsentBinding, now: Date): 'yes' | 'no' | undefined
  /** Uses up a yes once a real request has gone ahead with it. */
  consume(answer: unknown): void
}

function consentIdOf(answer: unknown): string | undefined {
  if (answer === null || typeof answer !== 'object') return undefined
  const id = (answer as { consentId?: unknown }).consentId
  return typeof id === 'string' ? id : undefined
}

export function createOwnerConsentLedger(): OwnerConsentLedger {
  const entries = new Map<string, Entry>()
  const sweep = (nowMs: number) => {
    for (const [id, e] of entries) if (e.expiresAt <= nowMs) entries.delete(id)
  }
  return {
    issue(binding, now) {
      sweep(now.getTime())
      const id = randomBytes(8).toString('hex')
      entries.set(id, { ...binding, expiresAt: now.getTime() + OWNER_CONSENT_TTL_MS })
      return id
    },
    read(answer, binding, now) {
      sweep(now.getTime())
      const id = consentIdOf(answer)
      const approved = (answer as { approved?: unknown } | null)?.approved
      if (id === undefined || typeof approved !== 'boolean') return undefined
      const e = entries.get(id)
      if (!e || e.ownerDid !== binding.ownerDid || e.holderDid !== binding.holderDid) return undefined
      if (e.agentName !== undefined && e.agentName !== binding.agentName) return undefined
      if (!approved) {
        entries.delete(id)
        return 'no'
      }
      // An unnamed question's yes is pinned to the first agent name it is used with for real (see consume's caller).
      if (e.agentName === undefined && binding.agentName !== undefined) e.agentName = binding.agentName
      return 'yes'
    },
    consume(answer) {
      const id = consentIdOf(answer)
      if (id !== undefined) entries.delete(id)
    },
  }
}

/** The wallet process's ledger: request_agent_cert_verification and credential_preflight share it. */
export const processOwnerConsentLedger: OwnerConsentLedger = createOwnerConsentLedger()
