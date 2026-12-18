/**
 * Tests for `src/refusal.ts`: every outcome the gateways document (the published conformance vectors) reads as a plain sentence and a next step, never a status
 * or a code, and anything that is not a gateway refusal is left to the caller.
 */
import { describe, it, expect } from 'vitest'
import vectors from '../vectors.json' with { type: 'json' }
import { describeGatewayRefusal } from '../src/refusal.js'
import { ChallengeError } from '../src/challenge.js'

/** An error shaped like the upload relay client's `StorageNodeAPIError`: a status and the parsed JSON body. */
function relayError(status: number, body: unknown): Error & { status: number; error: unknown } {
  return Object.assign(new Error(`${status} text`), { status, error: body })
}

/** What a reader must never see: a bare status, a code word, or the gateway's developer wording. */
const FORBIDDEN = /\b(40\d|41\d|42\d|50\d|redeemed|leased|nonce|NFT|consume|HTTP|gateway)\b/i

describe('describeGatewayRefusal', () => {
  // The vectors are the contract both gateways answer to, so a new outcome there must read well here before it ships.
  it('gives a sentence and a next step for every documented outcome, in either body form', () => {
    for (const c of vectors.responses.cases) {
      const legacy = { error: c.error, ...('code' in c ? { code: c.code } : {}) }
      const problem = { type: 'about:blank', title: 'x', status: c.status, detail: c.error, ...legacy }
      for (const body of [legacy, problem]) {
        const text = describeGatewayRefusal(relayError(c.status, body))
        expect(text, c.outcome).not.toBeNull()
        expect(text?.sentence.length, c.outcome).toBeGreaterThan(10)
        expect(text?.next.length, c.outcome).toBeGreaterThan(5)
        expect(`${text?.sentence} ${text?.next}`, c.outcome).not.toMatch(FORBIDDEN)
      }
    }
  })
  // The two conflicts need different advice, so they are told apart by the code (never by the text).
  it('tells the two conflicts apart by code', () => {
    const a = describeGatewayRefusal(relayError(409, { error: 'x', code: 'redeemed' }))
    const b = describeGatewayRefusal(relayError(409, { error: 'x', code: 'leased' }))
    expect(a?.sentence).not.toBe(b?.sentence)
    expect(describeGatewayRefusal(relayError(409, { error: 'this consume has already been redeemed' }))).toBeNull()
    expect(describeGatewayRefusal(relayError(409, { error: 'x', code: '__proto__' }))).toBeNull()
  })
  // A storage node or the relay's own error keeps its own words: the body is not the gateway's, or the status is not one the gateways use.
  it('leaves other errors to the caller', () => {
    expect(describeGatewayRefusal(relayError(403, { message: 'no' }))).toBeNull()
    expect(describeGatewayRefusal(relayError(404, { error: 'not found' }))).toBeNull()
    expect(describeGatewayRefusal(relayError(400, { error: { message: 'bad tip' } }))).toBeNull()
    for (const v of [null, undefined, 'text', 7, new Error('wallet rejected'), { status: 'x', error: { error: 'y' } }]) expect(describeGatewayRefusal(v)).toBeNull()
  })
  // The upload flow wraps errors, so the refusal is found in the cause chain; a cycle must end.
  it('follows the cause chain and survives a cycle', () => {
    const inner = relayError(429, { error: 'rate limit exceeded' })
    expect(describeGatewayRefusal(new Error('upload failed', { cause: inner }))?.next).toMatch(/minute/)
    const loop: { cause?: unknown } = {}
    loop.cause = loop
    expect(describeGatewayRefusal(loop)).toBeNull()
  })
  // A challenge answer is by definition the gateway's, with or without a body.
  it('reads a ChallengeError', () => {
    expect(describeGatewayRefusal(new ChallengeError(503))?.sentence).toMatch(/records/)
    expect(describeGatewayRefusal(new ChallengeError(409, 'busy', 'leased'))?.next).toMatch(/minute/)
    expect(describeGatewayRefusal(new ChallengeError(418))).toBeNull()
  })
})
