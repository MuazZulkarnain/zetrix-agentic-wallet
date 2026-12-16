/**
 * The Agent Cert template ids, per network, and the AI Birthcert ids they replaced.
 *
 * Both networks issue Agent Cert. No new credential is issued under the legacy mainnet AI Birthcert templates, but
 * credentials already issued under them stay held, presentable, and revealed under their own claim root.
 */

export type AgentCertKind = 'basic' | 'verified'

/** Basic Agent Cert 1.0.0 (testnet). */
export const TESTNET_AGENT_CERT_BASIC_TEMPLATE_ID = 'did:zid:3156551c0f6c2eefe1980d8c4bc350650b928640ae767450cfaf45e774bc63aa'
/** Verified Agent Cert 1.1.0 (testnet), read from the testnet template registry on 2026-11-27. */
export const TESTNET_AGENT_CERT_VERIFIED_TEMPLATE_ID = 'did:zid:6275ce616055a44632c86aeea9176232fb24f9a6c6d4fe0cf7c3f5de97ad2da4'

/**
 * Mainnet Agent Cert template ids, read from the mainnet template registry (ZTX3GqJM1U6ifMPonwD4fGvrgoTKJua7b2cKX) on
 * 2026-12-15. Their names carry the version ("Basic Agent Cert 1.0.0"), and the issuer builds the claim root from the name,
 * so the roots do too: `basicAgentCert1.0.0` and `verifiedAgentCert1.0.0`, each one key with dots in it. Basic has testnet's
 * attributes: agentName (mandatory) and agentPurpose, with nothing derived or locally validated. Verified does not match
 * testnet's 1.1.0: it has `dateOfBirth` and `evidenceVerificationDate` (testnet: `dob`, `evidenceDate`) and no `ownerId` or
 * `evidenceMethod`. AI_BIRTHCERT_VERIFIED_TEMPLATE_ID still overrides the Verified one.
 */
/** Basic Agent Cert 1.0.0 (mainnet). Its pass design is in template-aliases.ts. */
export const MAINNET_AGENT_CERT_BASIC_TEMPLATE_ID = 'did:zid:f57f2270df54fab42e8ae95d21853bff5cd0ed755a668a3bf54e72d8a00bbe91'
/** Verified Agent Cert 1.0.0 (mainnet). */
export const MAINNET_AGENT_CERT_VERIFIED_TEMPLATE_ID = 'did:zid:9496ff2191057a607ff9a05612f46db64938d77784b391d882693bfe337a0857'

/** Basic AI Birthcert 2.0.0 (mainnet, legacy). Claims under `aiBirthcert`. Held copies stay accepted; no new ones are issued. */
export const LEGACY_MAINNET_BASIC_AI_BIRTHCERT_TEMPLATE_ID = 'did:zid:19091d19049abb8869b4b8e2f4a887bd1d1d86e5f5ebd0c8297000255f67765b'
/**
 * Verified AI Birthcert 1.0.0 (mainnet, legacy), read from the mainnet template registry (ZTX3GqJM1U6ifMPonwD4fGvrgoTKJua7b2cKX)
 * on 2026-10-22. Claims under `verifiedAiBirthcert`. Held copies stay accepted; no new ones are issued.
 */
export const LEGACY_MAINNET_VERIFIED_AI_BIRTHCERT_TEMPLATE_ID = 'did:zid:2d8f9476809fe20de103c43438f738a122ef53665e0b615b7414bdf1f1b19b52'

/** One template the wallet recognises, and what it needs to know to find and reveal the claims of a credential issued under it. */
export interface AgentCertTemplate {
  templateId: string
  network: 'testnet' | 'mainnet'
  kind: AgentCertKind
  /** The one key of `credentialSubject` the claims sit under. It may contain dots, which are part of the key. */
  root: string
  /** The claims under `root` revealed when nobody says which: who the agent is and that it was checked, nothing about the owner. */
  defaultReveal: readonly string[]
  /** True for an AI Birthcert template: held credentials stay accepted, no new ones are issued. */
  legacy?: true
}

const VERIFIED_REVEAL = ['agentName', 'evidenceProvider', 'ownerVerified'] as const

/**
 * Every Agent Cert and AI Birthcert template the wallet recognises, in order of preference within a network and kind: the
 * current template first, then the legacy one it replaced. A new template version is a new row. Roots are matched exactly: a
 * version with no row here is not recognised, because its claims are not known.
 */
export const AGENT_CERT_TEMPLATES: readonly AgentCertTemplate[] = [
  { templateId: TESTNET_AGENT_CERT_VERIFIED_TEMPLATE_ID, network: 'testnet', kind: 'verified', root: 'verifiedAgentCert', defaultReveal: VERIFIED_REVEAL },
  { templateId: TESTNET_AGENT_CERT_BASIC_TEMPLATE_ID, network: 'testnet', kind: 'basic', root: 'basicAgentCert', defaultReveal: ['agentName'] },
  { templateId: MAINNET_AGENT_CERT_VERIFIED_TEMPLATE_ID, network: 'mainnet', kind: 'verified', root: 'verifiedAgentCert1.0.0', defaultReveal: VERIFIED_REVEAL },
  { templateId: MAINNET_AGENT_CERT_BASIC_TEMPLATE_ID, network: 'mainnet', kind: 'basic', root: 'basicAgentCert1.0.0', defaultReveal: ['agentName'] },
  {
    templateId: LEGACY_MAINNET_VERIFIED_AI_BIRTHCERT_TEMPLATE_ID,
    network: 'mainnet',
    kind: 'verified',
    root: 'verifiedAiBirthcert',
    defaultReveal: VERIFIED_REVEAL,
    legacy: true,
  },
  {
    // The registered username is the only attribute that means anything (the id is derived from it).
    templateId: LEGACY_MAINNET_BASIC_AI_BIRTHCERT_TEMPLATE_ID,
    network: 'mainnet',
    kind: 'basic',
    root: 'aiBirthcert',
    defaultReveal: ['agentUsername'],
    legacy: true,
  },
]

/** The template's default claims as full paths under `credentialSubject`. */
export function defaultRevealPaths(template: AgentCertTemplate): string[] {
  return template.defaultReveal.map((claim) => `${template.root}.${claim}`)
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/** The claims object of `vc` under `template`'s root, or undefined when it has none. */
export function claimsUnder(template: AgentCertTemplate, vc: unknown): Record<string, unknown> | undefined {
  if (!isRecord(vc) || !isRecord(vc.credentialSubject)) return undefined
  const claims = vc.credentialSubject[template.root]
  return isRecord(claims) ? claims : undefined
}

/** The legacy template ids a held credential of `kind` may still sit under on `network`, after the current one. */
export function legacyTemplateIdsFor(kind: AgentCertKind, network: string): string[] {
  const on = network.includes('testnet') ? 'testnet' : 'mainnet'
  return AGENT_CERT_TEMPLATES.filter((t) => t.legacy && t.kind === kind && t.network === on).map((t) => t.templateId)
}

/** True when `templateId` is one of the legacy AI Birthcert templates (any kind) on `network`. */
export function isLegacyAgentCertTemplateId(templateId: string, network: string): boolean {
  const id = templateId.trim().toLowerCase()
  return [...legacyTemplateIdsFor('basic', network), ...legacyTemplateIdsFor('verified', network)].some((l) => l.toLowerCase() === id)
}

/** The stable code that starts every refusal to issue a new credential under a legacy AI Birthcert template. */
export const AI_BIRTHCERT_RETIRED = 'AI_BIRTHCERT_RETIRED'

/** The refusal text, code first. Says nothing was paid, what to use instead, and that a credential already held is unaffected. */
export function aiBirthcertRetiredMessage(kind: AgentCertKind): string {
  const instead =
    kind === 'verified'
      ? 'Use the Verified Agent Cert instead (request_ai_birthcert_verification).'
      : 'Use the Basic Agent Cert instead (the template name "AI Birthcert" or "Agent Cert").'
  return (
    `${AI_BIRTHCERT_RETIRED}: The ${kind === 'verified' ? 'Verified' : 'Basic'} AI Birthcert is no longer issued: Agent Cert replaces it. ` +
    `Nothing was paid and nothing was sent. ${instead} An AI Birthcert the wallet already holds stays valid and can still be presented.`
  )
}

/**
 * The refusal for issuing (or pricing) `templateId` on `network`, or undefined when it may go ahead: a legacy AI Birthcert
 * template, which Agent Cert replaces, is refused.
 */
export function legacyIssuanceRefusal(templateId: string | undefined, network: string): string | undefined {
  if (templateId === undefined || !isLegacyAgentCertTemplateId(templateId, network)) return undefined
  const id = templateId.trim().toLowerCase()
  return aiBirthcertRetiredMessage(id === LEGACY_MAINNET_VERIFIED_AI_BIRTHCERT_TEMPLATE_ID ? 'verified' : 'basic')
}
