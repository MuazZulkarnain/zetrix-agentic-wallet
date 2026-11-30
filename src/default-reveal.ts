/**
 * What create_verification_qr reveals when the caller does not say.
 *
 * The wallet, not the model, chooses which credential is presented, so the model cannot know the attribute names
 * to ask for — and left to guess it could reach for personal fields or reveal everything. So each supported
 * credential has a fixed minimal set: enough to show who the agent is and that it was checked, and nothing about
 * the owner as a person. Anything beyond it has to be asked for by name, or with revealAll.
 *
 * Testnet issues the Agent Cert templates (claims under `verifiedAgentCert` / `basicAgentCert`); mainnet still issues
 * the AI Birthcert templates (`verifiedAiBirthcert` / `aiBirthcert`) until its Agent Cert templates are published.
 */

/** The credentials create_verification_qr presents for human verification. */
export type VerifiableCredentialKind = 'verified' | 'basic'

/** Verified: the agent's name, who vouched for the owner, and that the owner was verified. Testnet (Verified Agent Cert). */
export const VERIFIED_DEFAULT_REVEAL: readonly string[] = [
  'verifiedAgentCert.agentName',
  'verifiedAgentCert.evidenceProvider',
  'verifiedAgentCert.ownerVerified',
]

/** Basic: the agent's name, its only mandatory claim. Testnet (Basic Agent Cert). */
export const BASIC_DEFAULT_REVEAL: readonly string[] = ['basicAgentCert.agentName']

/** Mainnet (Verified AI Birthcert): the same three claims under the old root. */
export const MAINNET_VERIFIED_DEFAULT_REVEAL: readonly string[] = [
  'verifiedAiBirthcert.agentName',
  'verifiedAiBirthcert.evidenceProvider',
  'verifiedAiBirthcert.ownerVerified',
]

/** Mainnet (AI Birthcert): the registered agent username, the only attribute that means anything (its id is derived from it). */
export const MAINNET_BASIC_DEFAULT_REVEAL: readonly string[] = ['aiBirthcert.agentUsername']

/** A copy of the standard set for `kind` on `network`, so a caller cannot change it. */
export function defaultRevealFor(kind: VerifiableCredentialKind, network: string): string[] {
  const testnet = network.includes('testnet')
  if (kind === 'verified') return [...(testnet ? VERIFIED_DEFAULT_REVEAL : MAINNET_VERIFIED_DEFAULT_REVEAL)]
  return [...(testnet ? BASIC_DEFAULT_REVEAL : MAINNET_BASIC_DEFAULT_REVEAL)]
}
