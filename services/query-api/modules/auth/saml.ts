// SAML 2.0 single sign-on, as a service provider: requests by HTTP-Redirect, signed responses by HTTP-POST.
// Signatures, audience, destination, times and replays are checked by @node-saml/node-saml (as Passport's SAML
// strategy uses it); hand-rolled XML signature checking is how SAML integrations get broken.
import { type CacheProvider, type Profile, SAML, ValidateInResponseTo } from '@node-saml/node-saml'

export type SamlSettings = {
  /** The identity provider's single sign-on URL (HTTP-Redirect binding). */
  entryPoint: string
  /** The identity provider's signing certificate: PEM, or its base64 body. Several, comma separated, during a rollover. */
  idpCert: string
  /** The identity provider's entity id, checked when set. */
  idpIssuer?: string
  /** This server's entity id; by default its metadata URL. */
  spEntityId?: string
  /** Where the provider posts its answer; by default this server's /v1/auth/sso/saml. */
  acsUrl?: string
}

/** The client for one request's origin (used for the default entity id and answer URL). */
export function samlClient(s: SamlSettings, origin: string, cache: CacheProvider, ttlSeconds: number) {
  const issuer = s.spEntityId ?? `${origin}/v1/auth/sso/saml/metadata`
  return new SAML({
    entryPoint: s.entryPoint,
    idpCert: s.idpCert.includes('BEGIN CERTIFICATE') ? s.idpCert : s.idpCert.split(',').map((c) => c.trim()),
    idpIssuer: s.idpIssuer,
    issuer,
    audience: issuer,
    callbackUrl: s.acsUrl ?? `${origin}/v1/auth/sso/saml`,
    // Every assertion must be signed by the provider, answer a request this server made, and arrive once.
    wantAssertionsSigned: true,
    wantAuthnResponseSigned: false,
    validateInResponseTo: ValidateInResponseTo.always,
    requestIdExpirationPeriodMs: ttlSeconds * 1000,
    rejectReplayedAssertions: true,
    cacheProvider: cache,
    acceptedClockSkewMs: 60_000,
    identifierFormat: 'urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress',
    disableRequestedAuthnContext: true,
  })
}

const EMAIL = ['email', 'mail', 'urn:oid:0.9.2342.19200300.100.1.3', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress', 'Email', 'emailAddress']
const NAME = ['displayName', 'name', 'urn:oid:2.16.840.1.113730.3.1.241', 'http://schemas.microsoft.com/identity/claims/displayname', 'http://schemas.xmlsoap.org/ws/2005/05/identity/claims/name']
const first = (v: unknown) => (Array.isArray(v) ? v[0] : v)

/** The person's email: an email attribute (as each provider names it), else a name id that is one. */
export function emailOf(p: Profile) {
  for (const k of EMAIL) {
    const v = first(p[k])
    if (typeof v === 'string' && v.includes('@')) return v.trim().toLowerCase()
  }
  return p.nameID?.includes('@') ? p.nameID.trim().toLowerCase() : ''
}

export function nameOf(p: Profile) {
  for (const k of NAME) {
    const v = first(p[k])
    if (typeof v === 'string' && v.trim() && !v.includes('@')) return v.trim()
  }
  const given = first(p.givenName ?? p['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/givenname'])
  const sur = first(p.sn ?? p.surname ?? p['http://schemas.xmlsoap.org/ws/2005/05/identity/claims/surname'])
  return [given, sur].filter((x) => typeof x === 'string' && x).join(' ') || undefined
}
