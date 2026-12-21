// OpenID Connect sign-in (authorization code flow with PKCE) against one provider: Okta, Entra ID, Google,
// Keycloak, Auth0 and the rest. The ID token is verified here with node:crypto: signature by the provider's
// published keys, issuer, audience, expiry and nonce.
import { createHash, createPublicKey, type JsonWebKey, type KeyObject, randomBytes, constants, verify } from 'node:crypto'

export type Provider = { issuer: string; clientId: string; clientSecret: string }
type Metadata = { issuer: string; authorization_endpoint: string; token_endpoint: string; jwks_uri: string }
export type Claims = { iss: string; sub: string; aud: string | string[]; exp: number; iat?: number; nonce?: string; email?: string; email_verified?: boolean | string; name?: string; amr?: string[] }

const b64url = (b: Buffer) => b.toString('base64url')
export const randomToken = () => b64url(randomBytes(32))

/** A PKCE verifier and its S256 challenge. */
export function pkce() {
  const verifier = randomToken()
  return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) }
}

const json = async <T>(res: Response, what: string): Promise<T> => {
  if (!res.ok) throw new Error(`${what}: the provider answered ${res.status}`)
  return (await res.json()) as T
}

let metadata: { issuer: string; at: number; value: Metadata } | null = null
/** The provider's endpoints, from its discovery document, kept for an hour. */
export async function discover(issuer: string, now = Date.now()): Promise<Metadata> {
  if (metadata && metadata.issuer === issuer && now - metadata.at < 3_600_000) return metadata.value
  const value = await json<Metadata>(await fetch(`${issuer.replace(/\/$/, '')}/.well-known/openid-configuration`, { signal: AbortSignal.timeout(10_000) }), 'discovery')
  // The document must describe the issuer configured, or tokens from another issuer could be accepted.
  if (value.issuer.replace(/\/$/, '') !== issuer.replace(/\/$/, '')) throw new Error(`discovery: the document is for ${value.issuer}, not ${issuer}`)
  metadata = { issuer, at: now, value }
  return value
}

let keys: { uri: string; at: number; byKid: Map<string, JsonWebKey & { kid?: string; alg?: string; use?: string }> } | null = null
/** The provider's signing key for a key id: fetched again (at most once a minute) when a new id appears. */
async function signingKey(uri: string, kid: string | undefined, now = Date.now()) {
  const find = () => (kid ? keys?.byKid.get(kid) : keys?.byKid.size === 1 ? [...keys.byKid.values()][0] : undefined)
  if (keys?.uri !== uri || (!find() && now - keys.at > 60_000)) {
    const set = await json<{ keys: (JsonWebKey & { kid?: string; use?: string })[] }>(await fetch(uri, { signal: AbortSignal.timeout(10_000) }), 'keys')
    keys = { uri, at: now, byKid: new Map(set.keys.filter((k) => k.use !== 'enc').map((k, i) => [k.kid ?? String(i), k])) }
  }
  const key = find()
  if (!key) throw new Error('the token is signed with a key the provider does not publish')
  return createPublicKey({ key, format: 'jwk' })
}

export function authorizeUrl(meta: Metadata, p: Provider, o: { redirectUri: string; state: string; nonce: string; challenge: string }) {
  const u = new URL(meta.authorization_endpoint)
  u.search = new URLSearchParams({
    response_type: 'code',
    client_id: p.clientId,
    redirect_uri: o.redirectUri,
    scope: 'openid email profile',
    state: o.state,
    nonce: o.nonce,
    code_challenge: o.challenge,
    code_challenge_method: 'S256',
  }).toString()
  return u.toString()
}

/** Trades the code for tokens, authenticating with the client secret (client_secret_basic). */
export async function exchange(meta: Metadata, p: Provider, code: string, verifier: string, redirectUri: string) {
  const res = await fetch(meta.token_endpoint, {
    method: 'POST',
    headers: {
      'content-type': 'application/x-www-form-urlencoded',
      authorization: `Basic ${Buffer.from(`${encodeURIComponent(p.clientId)}:${encodeURIComponent(p.clientSecret)}`).toString('base64')}`,
    },
    body: new URLSearchParams({ grant_type: 'authorization_code', code, redirect_uri: redirectUri, code_verifier: verifier }),
    signal: AbortSignal.timeout(10_000),
  })
  const tokens = await json<{ id_token?: string }>(res, 'token exchange')
  if (!tokens.id_token) throw new Error('token exchange: no ID token in the answer')
  return tokens.id_token
}

const ALGS: Record<string, (data: Buffer, key: KeyObject, sig: Buffer) => boolean> = {
  RS256: (d, k, s) => verify('sha256', d, k, s),
  RS384: (d, k, s) => verify('sha384', d, k, s),
  RS512: (d, k, s) => verify('sha512', d, k, s),
  PS256: (d, k, s) => verify('sha256', d, { key: k, padding: constants.RSA_PKCS1_PSS_PADDING, saltLength: 32 }, s),
  ES256: (d, k, s) => verify('sha256', d, { key: k, dsaEncoding: 'ieee-p1363' }, s),
  ES384: (d, k, s) => verify('sha384', d, { key: k, dsaEncoding: 'ieee-p1363' }, s),
}

/**
 * Checks an ID token and returns its claims. `key` finds the public key for the token's key id; tests pass
 * their own. Unsigned tokens (alg none) and symmetric algorithms are refused.
 */
export async function verifyIdToken(
  token: string,
  o: { issuer: string; clientId: string; nonce: string; key: (kid: string | undefined) => Promise<KeyObject>; now?: number },
): Promise<Claims> {
  const parts = token.split('.')
  if (parts.length !== 3) throw new Error('not a signed token')
  const [h, p, s] = parts as [string, string, string]
  const header = JSON.parse(Buffer.from(h, 'base64url').toString()) as { alg?: string; kid?: string }
  const check = ALGS[header.alg ?? '']
  if (!check) throw new Error(`tokens signed with ${header.alg ?? 'nothing'} are not accepted`)
  if (!check(Buffer.from(`${h}.${p}`), await o.key(header.kid), Buffer.from(s, 'base64url'))) throw new Error('the token’s signature is not valid')
  const claims = JSON.parse(Buffer.from(p, 'base64url').toString()) as Claims
  const now = (o.now ?? Date.now()) / 1000
  if (claims.iss.replace(/\/$/, '') !== o.issuer.replace(/\/$/, '')) throw new Error('the token is from another issuer')
  if (![claims.aud].flat().includes(o.clientId)) throw new Error('the token is for another application')
  // A minute either way for clocks that disagree.
  if (typeof claims.exp !== 'number' || claims.exp < now - 60) throw new Error('the token has expired')
  if (typeof claims.iat === 'number' && claims.iat > now + 60) throw new Error('the token was issued in the future')
  if (claims.nonce !== o.nonce) throw new Error('the token does not belong to this sign-in')
  return claims
}

/** The provider's key for a token, from its published key set. */
export const providerKey = (meta: Metadata) => (kid: string | undefined) => signingKey(meta.jwks_uri, kid)
