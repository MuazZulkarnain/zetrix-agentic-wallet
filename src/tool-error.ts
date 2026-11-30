/**
 * The text an agent sees when a tool throws. Wrapped SDK errors (e.g. VP_BUILD_FAILED) carry the real MBI/Wallet-BE failure on
 * `.cause`, and the MCP transport keeps only the top message, so the whole chain is flattened. An error with a `.code` reads
 * `CODE: message`, so an agent can branch on the code (e.g. `CREDENTIAL_NOT_HELD`) and read the message for what to do next.
 */
export function describeToolError(err: unknown): string {
  const chain: string[] = []
  let e: unknown = err
  while (e instanceof Error && chain.length < 8) {
    const code = (e as { code?: string }).code
    chain.push(code ? `${code}: ${e.message}` : e.message)
    e = (e as { cause?: unknown }).cause
  }
  return chain.length ? chain.join(' <- ') : String(err)
}
