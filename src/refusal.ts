/**
 * @file The words a person reads when a gateway refuses a request: one sentence for what happened and one for what to do next (FU-0280, the copy standard).
 *
 * Role: the tools that upload through a gated relay (Walrus storage, Sealed Storage, Token Issuance) all catch the same error shapes: the upload relay client's
 * `StorageNodeAPIError` (its `status` and the parsed JSON body in `error`), a {@link ChallengeError}, or either wrapped as the `cause` of another error. This module
 * reads those shapes once and answers from a fixed table, so no tool shows a status code or the gateway's developer wording. The table is keyed by the HTTP status
 * and, for a 409, by the conflict code, because the gateways send no other machine-readable code and message text is never matched (see `contract.ts`).
 * Main export: {@link describeGatewayRefusal}. Tested in `tests/refusal.test.ts` against the published conformance vectors.
 */
import { GATEWAY_STATUS, parseGatewayError } from './contract.js'
import type { GatewayConflictCode } from './contract.js'

/** What a person reads about a refusal: what happened, then what to do. */
export interface GatewayRefusalText {
  /** What happened, in plain words (no status, no code). */
  readonly sentence: string
  /** What to do next. */
  readonly next: string
}

/** The conflict rows (a 409 is told apart by its code, never by its text). */
const CONFLICT: Readonly<Record<GatewayConflictCode, GatewayRefusalText>> = {
  redeemed: {
    sentence: 'That pass use has already been spent on an upload.',
    next: 'Start the upload again; it will use a fresh pass use.',
  },
  leased: {
    sentence: 'An upload with this pass use is still running.',
    next: 'Wait a minute, then try again.',
  },
}

/**
 * One row per status a gateway answers (the keys are {@link GATEWAY_STATUS}'s values). Several outcomes share a status (a 403 is a bad signature, an expired
 * sign-in, no pass or a paused gate), and the gateway sends no code to tell them apart, so the sentence names what they have in common and the next step is the one
 * that cures each of them: sign in again, and check the pass.
 */
const BY_STATUS: Readonly<Record<number, GatewayRefusalText>> = {
  [GATEWAY_STATUS.missingProof]: {
    sentence: 'This service needs a pass, and your request did not carry the proof that you hold one.',
    next: 'Connect your wallet and sign in again.',
  },
  [GATEWAY_STATUS.denied]: {
    sentence: 'The pass check did not succeed. Your sign-in may have expired, the pass may be used up, or the service may be paused.',
    next: 'Check your pass in your wallet, then sign in again and retry.',
  },
  [GATEWAY_STATUS.methodNotAllowed]: {
    sentence: 'The service does not accept that kind of request.',
    next: 'Reload the page; if it keeps happening, report it.',
  },
  [GATEWAY_STATUS.bodyTooLarge]: {
    sentence: 'That file is larger than the service accepts.',
    next: 'Choose a smaller file.',
  },
  [GATEWAY_STATUS.rateLimited]: {
    sentence: 'There were too many requests from your connection.',
    next: 'Wait a minute and try again.',
  },
  [GATEWAY_STATUS.badGateway]: {
    sentence: 'The service could not check your pass or finish the upload just now. A pass use is not lost when this happens.',
    next: 'Try again in a moment.',
  },
  [GATEWAY_STATUS.stateUnavailable]: {
    sentence: 'The service cannot keep its records at the moment.',
    next: 'Try again in a moment.',
  },
  [GATEWAY_STATUS.gatewayTimeout]: {
    sentence: 'The service took too long to answer.',
    next: 'Try again in a moment.',
  },
  [GATEWAY_STATUS.loopDetected]: {
    sentence: 'The request was sent round in a circle and was stopped.',
    next: 'Reload the page; if it keeps happening, report it.',
  },
}

/** How many `cause` links are followed: a wrapped error can point at itself. */
const MAX_CAUSE_DEPTH = 8

/** A thrown value read as a record, or `null` when it is not an object. */
function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
}

/**
 * The refusal text for one error object, or `null` when it is not a gateway refusal. Two shapes are gateway answers: an error whose `error` member is the
 * gateway's body (the upload relay client attaches it) and a {@link ChallengeError}, which exists only for a gateway's own non-2xx answer.
 */
function describeOne(e: Record<string, unknown>): GatewayRefusalText | null {
  const status = e.status
  if (typeof status !== 'number') return null
  // A challenge answer is by definition the gateway's; its conflict code, when it has one, is already filtered to the known ones.
  if (e.name === 'ChallengeError') return rowFor(status, typeof e.code === 'string' ? e.code : undefined)
  // Any other error counts only when its body has the gateway's shape: a storage node's 404 or the relay's own 400 must keep their own words.
  const body = parseGatewayError(e.error)
  return body ? rowFor(status, body.code) : null
}

/** The table row for a status (and a conflict code on a 409), or `null` for a status the gateways do not use. */
function rowFor(status: number, code: string | undefined): GatewayRefusalText | null {
  if (status === GATEWAY_STATUS.conflict) {
    // `Object.hasOwn` keeps `__proto__` and friends out of the lookup; an unknown code on a 409 has no honest sentence, so it falls back to the caller's own.
    return code !== undefined && Object.hasOwn(CONFLICT, code) ? CONFLICT[code as GatewayConflictCode] : null
  }
  return Object.hasOwn(BY_STATUS, status) ? (BY_STATUS[status] ?? null) : null
}

/**
 * The plain sentence and next step for a refusal by an access-gate gateway, found in `e` or anywhere in its `cause` chain; `null` when `e` is not one (a wallet
 * rejection, a network failure, a storage node's answer), so the caller keeps its own message for those. Never reads message text.
 * @param e - whatever was thrown
 * @returns the sentence and the next step, or `null`
 */
export function describeGatewayRefusal(e: unknown): GatewayRefusalText | null {
  let current: unknown = e
  // A chain deeper than the limit is not followed (a cycle must not loop forever).
  for (let depth = 0; depth <= MAX_CAUSE_DEPTH; depth++) {
    const record = asRecord(current)
    if (!record) return null
    const row = describeOne(record)
    if (row) return row
    current = record.cause
  }
  return null
}
