/**
 * Why `prove_identity` declined to present. The CallTool handler surfaces a thrown error's `.code` as
 * `CODE: message`, so the agent can branch on the code and read the message for what to do next.
 */
export type ProveRefusalCode =
  | 'CREDENTIAL_NOT_HELD'
  | 'CREDENTIAL_EXPIRED'
  | 'CREDENTIAL_REVOKED'
  | 'UNTRUSTED_VERIFIER'
  | 'INVALID_PROOF_REQUEST'
  /** The owner said no to sharing the personal claims the service asked for. Nothing was built; pass the code on to the service. */
  | 'DISCLOSURE_DECLINED'
  /** The verifier says the proof request is past its life (5 minutes at the gateway). Ask the service for a new one. */
  | 'PROOF_REQUEST_EXPIRED'

export class ProveRefusal extends Error {
  readonly code: ProveRefusalCode

  constructor(code: ProveRefusalCode, message: string) {
    super(message)
    this.name = 'ProveRefusal'
    this.code = code
  }
}
