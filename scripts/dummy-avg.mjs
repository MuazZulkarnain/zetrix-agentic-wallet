// DEV-ONLY stand-in for the verification gateway (AVG). Not shipped in the npm package.
//
// Lets the wallet be run end to end against a local service while the real gateway is still being built. It speaks the
// real gateway's wire contract (hosted mode) and checks the request fields and holder binding the real one checks, but it
// does NOT verify the BBS+ proof, check the issuer, or check revocation on chain. Switching to the real gateway should
// change only the base URL.
//
//   DUMMY_AVG_SECRET=dev node scripts/dummy-avg.mjs
//
// Env: DUMMY_AVG_PORT (default 3100), DUMMY_AVG_SECRET (HMAC key; required), DUMMY_AVG_TEMPLATE_ID (default: testnet
// Verified Agent Cert), DUMMY_AVG_API_KEY (when set, the service bearer key must equal it), DUMMY_AVG_REJECT
// (revoked | expired: answer every submit with the real gateway's signed rejection for that case),
// DUMMY_AVG_PUBLIC_URL (default http://localhost:<port>).

import { createServer } from 'node:http'
import { createHmac, randomBytes, randomUUID } from 'node:crypto'
import { pathToFileURL } from 'node:url'
import {
  TESTNET_VERIFIED_TEMPLATE_ID,
  buildQuery,
  failCompat,
  okCompat,
  presentationDefinition,
  signedResultPayload,
  submitResult,
} from './dummy-avg-responses.mjs'

const REJECT_CODES = { revoked: 'CREDENTIAL_REVOKED', expired: 'CREDENTIAL_EXPIRED' }
const KEY_PREFIX = 'b001'
const KEY_LENGTH = 4 + 64 + 8
const DID_PREFIX = 'did:zid:'
const TTL_MS = 10 * 60 * 1000

/** The real gateway's check: the holder DID is did:zid: + the 32-byte key inside the b001-encoded public key. */
function holderMatchesKey(holderDid, publicKey) {
  if (typeof holderDid !== 'string' || typeof publicKey !== 'string' || publicKey.length !== KEY_LENGTH) return false
  const key = publicKey.toLowerCase()
  if (!key.startsWith(KEY_PREFIX) || !/^[0-9a-f]+$/.test(key)) return false
  return holderDid.toLowerCase() === DID_PREFIX + key.slice(4, key.length - 8)
}

function originOf(url) {
  try {
    return new URL(url).origin.toLowerCase()
  } catch {
    return undefined
  }
}

function jwsPayload(jws) {
  if (typeof jws !== 'string') return undefined
  const part = jws.split('.')[1]
  if (!part) return undefined
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'))
  } catch {
    return undefined
  }
}

function readVp(vpToken) {
  if (typeof vpToken === 'string') {
    try {
      return JSON.parse(vpToken)
    } catch {
      return undefined
    }
  }
  return typeof vpToken === 'object' && vpToken !== null ? vpToken : undefined
}

/**
 * Start the dummy. `port: 0` picks a free port. Resolves once listening, with its base URL and a `close()`.
 * @param {{ port?: number, secret: string, templateId?: string, apiKey?: string, reject?: 'revoked'|'expired', publicUrl?: string }} opts
 */
export function startDummyAvg(opts) {
  if (!opts || typeof opts.secret !== 'string' || opts.secret === '') throw new Error('dummy-avg: a secret is required (DUMMY_AVG_SECRET)')
  const templateId = opts.templateId ?? TESTNET_VERIFIED_TEMPLATE_ID
  const rejectCode = opts.reject ? REJECT_CODES[opts.reject] : undefined
  if (opts.reject && !rejectCode) throw new Error(`dummy-avg: DUMMY_AVG_REJECT must be revoked or expired, not ${opts.reject}`)
  /** @type {Map<string, { nonce: string, stateId: string, expiresAt: number, status: 'pending'|'submitted' }>} */
  const requests = new Map()
  let baseUrl = ''

  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'Content-Type': 'application/json', ...headers })
    res.end(JSON.stringify(body))
  }
  const refuse = (res, status, code, message) => send(res, status, failCompat(code, message))

  const readBody = (req) =>
    new Promise((resolve) => {
      let data = ''
      req.on('data', (c) => (data += c))
      req.on('end', () => {
        try {
          resolve(data ? JSON.parse(data) : {})
        } catch {
          resolve(undefined)
        }
      })
    })

  /** The open request, or undefined after the refusal was sent. */
  const lookup = (res, id) => {
    const record = requests.get(id)
    if (!record) return refuse(res, 404, 'PROOF_REQUEST_NOT_FOUND', 'unknown request')
    if (Date.now() > record.expiresAt) return refuse(res, 410, 'PROOF_REQUEST_EXPIRED', 'the request has expired')
    if (record.status !== 'pending') return refuse(res, 422, 'PROOF_REQUEST_ALREADY_USED', 'a presentation was already submitted for this request, or it was cancelled')
    return record
  }

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://local')
    const path = url.pathname
    try {
      if (req.method === 'POST' && path === '/v1/verification/request') {
        const auth = req.headers.authorization ?? ''
        const key = auth.startsWith('Bearer ') ? auth.slice(7) : ''
        if (key === '' || (opts.apiKey !== undefined && key !== opts.apiKey)) return refuse(res, 401, 'UNAUTHORIZED', 'a valid service API key is required')
        const body = await readBody(req)
        if (body === undefined) return refuse(res, 400, 'INVALID_REQUEST', 'invalid JSON')
        const id = randomUUID()
        const nonce = randomBytes(16).toString('hex')
        const createdAt = Date.now()
        const minutes = Number.isInteger(body.expirationMinutes) ? body.expirationMinutes : undefined
        const expiresAt = createdAt + (minutes ? minutes * 60_000 : TTL_MS)
        const stateId = typeof body.stateId === 'string' && body.stateId.trim() !== '' ? body.stateId : randomUUID()
        requests.set(id, { nonce, stateId, expiresAt, status: 'pending' })
        const link = `${baseUrl}/v1/presentation/${encodeURIComponent(id)}`
        return send(
          res,
          200,
          okCompat({
            presentationId: id,
            stateId,
            nonce,
            status: 'PENDING',
            requirements: buildQuery(templateId),
            createdAt: new Date(createdAt).toISOString(),
            expiresAt: new Date(expiresAt).toISOString(),
            deepLinkUrl: link,
            qrCodeData: link,
          }),
        )
      }

      const def = /^\/v1\/presentation\/([^/]+)$/.exec(path)
      if (req.method === 'GET' && def && def[1] !== 'submit') {
        const id = decodeURIComponent(def[1])
        const record = lookup(res, id)
        if (!record || res.headersSent) return
        return send(res, 200, presentationDefinition({ baseUrl, presentationId: id, nonce: record.nonce, templateId, state: record.stateId }))
      }

      if (req.method === 'POST' && path === '/v1/presentation/submit') {
        const body = await readBody(req)
        if (body === undefined) return refuse(res, 400, 'INVALID_REQUEST', 'invalid JSON')
        const id = typeof body.presentation_id === 'string' ? body.presentation_id : undefined
        if (!id) return refuse(res, 400, 'INVALID_REQUEST', 'presentation_id is required')
        if (body.vp_token === undefined || body.vp_token === null) return refuse(res, 400, 'INVALID_REQUEST', 'vp_token is required')
        const binding = typeof body.holder_binding === 'object' && body.holder_binding !== null ? body.holder_binding : undefined
        const holderKey = typeof body.holder_public_key === 'string' ? body.holder_public_key : binding && typeof binding.publicKey === 'string' ? binding.publicKey : undefined
        if (!holderKey) return refuse(res, 400, 'INVALID_REQUEST', 'holder_public_key (or holder_binding.publicKey) is required')
        const record = lookup(res, id)
        if (!record || res.headersSent) return

        const vp = readVp(body.vp_token)
        if (vp?.holder !== undefined && !holderMatchesKey(vp.holder, holderKey)) {
          return refuse(res, 400, 'HOLDER_KEY_MISMATCH', 'the presentation holder does not match the holder public key')
        }
        const signed = jwsPayload(vp?.proof?.jws)
        if (!signed || signed.challenge !== record.nonce || originOf(signed.domain) !== originOf(baseUrl)) {
          return refuse(res, 400, 'CHALLENGE_MISMATCH', 'the presentation is not bound to this request and this gateway')
        }

        record.status = 'submitted'
        const timestamp = new Date().toISOString()
        const payload = signedResultPayload({ presentationId: id, verified: !rejectCode, reasonCode: rejectCode })
        const signature = createHmac('sha256', opts.secret).update(`${timestamp}.${payload}`, 'utf8').digest('base64')
        return send(res, 200, submitResult({ presentationId: id, payload, timestamp, reasonCode: rejectCode }), {
          'X-Callback-Signature': signature,
          'X-Callback-Timestamp': timestamp,
        })
      }

      return refuse(res, 404, 'NOT_FOUND', `no route for ${req.method} ${path}`)
    } catch (err) {
      if (!res.headersSent) refuse(res, 500, 'INTERNAL', String(err))
    }
  })

  return new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(opts.port ?? 3100, '127.0.0.1', () => {
      const port = server.address().port
      baseUrl = (opts.publicUrl ?? `http://localhost:${port}`).replace(/\/+$/, '')
      resolve({ url: baseUrl, close: () => new Promise((r) => server.close(() => r(undefined))) })
    })
  })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const avg = await startDummyAvg({
    port: Number(process.env.DUMMY_AVG_PORT ?? 3100),
    secret: process.env.DUMMY_AVG_SECRET ?? '',
    templateId: process.env.DUMMY_AVG_TEMPLATE_ID || undefined,
    apiKey: process.env.DUMMY_AVG_API_KEY || undefined,
    reject: process.env.DUMMY_AVG_REJECT || undefined,
    publicUrl: process.env.DUMMY_AVG_PUBLIC_URL || undefined,
  })
  process.stdout.write(`dummy-avg (DEV ONLY) listening at ${avg.url}\n`)
}
