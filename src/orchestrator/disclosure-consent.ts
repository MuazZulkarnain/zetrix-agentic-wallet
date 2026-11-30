/**
 * Owner consent before prove_identity shares personal claims.
 *
 * A Verified credential carries claims about the owner as a person. Three of them are shared without asking, because they say
 * who the agent is and that its owner was checked, and nothing about the owner: the agent name, the evidence provider and the
 * owner-verified flag. Anything else the presentation would disclose (the owner's name, ID number, the assurance level, or a
 * claim the wallet does not know) needs the owner's yes first. Fail closed: a claim is personal unless it is one of the three.
 *
 * The yes is bound to one request, one service and one set of claims by a consent id, so a yes given for one request cannot be
 * replayed for another that asks for more.
 */
import { createHash } from 'node:crypto'
import { dcqlToRevealAttributes, flattenLeafPaths } from '../clients/mbi-vp-adapter.js'
import { MAINNET_VERIFIED_DEFAULT_REVEAL, VERIFIED_DEFAULT_REVEAL } from '../default-reveal.js'

/** Shared without asking, on either network. */
const SHARED_WITHOUT_ASKING: ReadonlySet<string> = new Set([...VERIFIED_DEFAULT_REVEAL, ...MAINNET_VERIFIED_DEFAULT_REVEAL])

/** How each claim is named to the owner. A claim not listed is shown by its own name. */
const CLAIM_WORDS: Record<string, string> = {
  agentName: "your agent's name",
  agentPurpose: "your agent's purpose",
  ownerName: 'your name',
  ownerId: 'your ID number',
  ownerVerified: 'that your identity was verified',
  evidenceProvider: 'who verified your identity',
  evidenceAssuranceLevel: 'the assurance level of your identity check',
  evidenceDate: 'the date your identity was checked',
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)

/**
 * The reveal list the presentation is built with: the caller's own list when it passed one (it wins over the query), else what
 * the verifier's query asks for. Empty means every claim (MBI reads an empty list as "reveal all"). prove_identity passes this
 * list to the wallet itself, so what is built is what the owner was asked about.
 */
export function revealSetFor(opts: { credentialQuery: unknown; vc: unknown; revealAttribute?: string[] }): string[] {
  return opts.revealAttribute ?? dcqlToRevealAttributes(opts.credentialQuery, opts.vc)
}

/**
 * The claims a presentation would disclose, as dotted leaf paths under `credentialSubject`. A path naming a parent (a whole
 * subtree, e.g. `verifiedAgentCert`) reveals every claim under it, so it is listed as those claims: the owner is asked about the
 * owner name and ID number it carries, not about a container name. An empty reveal list is every claim of the credential. A path
 * that matches nothing in the credential is kept as it is, and so needs a yes.
 */
export function disclosedClaims(opts: { credentialQuery: unknown; vc: unknown; revealAttribute?: string[] }): string[] {
  const named = revealSetFor(opts)
  const leaves = flattenLeafPaths(isRecord(opts.vc) ? opts.vc.credentialSubject : undefined)
  if (named.length === 0) return leaves
  const out = new Set<string>()
  for (const path of named) {
    const under = leaves.filter((leaf) => leaf === path || leaf.startsWith(`${path}.`))
    for (const leaf of under.length > 0 ? under : [path]) out.add(leaf)
  }
  return [...out]
}

/** The disclosed claims that need the owner's yes: every one outside the default set. */
export function personalClaims(disclosed: readonly string[]): string[] {
  return disclosed.filter((path) => !SHARED_WITHOUT_ASKING.has(path))
}

/** Binds a yes to this request, this service and exactly these claims. */
export function consentIdFor(requestId: string, serviceName: string, claims: readonly string[]): string {
  const material = [requestId, serviceName, ...[...claims].sort()].join('\n')
  return createHash('sha256').update(material, 'utf8').digest('hex').slice(0, 16)
}

/** The service name as it may be shown: one line, no quotes, at most 100 characters. Registered by the service, so not trusted as text. */
export function displayServiceName(name: string | undefined): string {
  const clean = (name ?? '').replace(/[\u0000-\u001f\u007f"`]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 100)
  return clean === '' ? 'An unnamed service' : clean
}

function wordsFor(path: string): string {
  const leaf = path.split('.').pop() ?? path
  return CLAIM_WORDS[leaf] ?? leaf
}

/** The question the agent puts to the owner, word for word. */
export function consentQuestion(serviceName: string, claims: readonly string[]): string {
  const words = claims.map(wordsFor)
  const list = words.length <= 1 ? words.join('') : `${words.slice(0, -1).join(', ')} and ${words[words.length - 1]}`
  return `"${displayServiceName(serviceName)}" asks to see ${list}. Do you want to share this? (yes or no)`
}
