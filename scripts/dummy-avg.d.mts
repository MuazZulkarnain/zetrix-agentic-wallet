// Types for the dev-only dummy gateway, so the test suite typechecks against it.
export interface DummyAvg {
  url: string
  close(): Promise<void>
}
export function startDummyAvg(opts: {
  port?: number
  secret: string
  templateId?: string
  apiKey?: string
  reject?: 'revoked' | 'expired'
  publicUrl?: string
}): Promise<DummyAvg>
