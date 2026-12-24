// Accounts: sign-up, sign-in, sessions, projects and API keys.
//
// Passwords: scrypt (memory-hard, built into Node), a random salt each, compared in constant time.
// Sessions: 32 random bytes in an HttpOnly, SameSite=Strict cookie; only its SHA-256 is stored, with a TTL.
// Sign-in: one answer and about one duration for a wrong password, an unknown email and a locked account,
// so nobody can learn which addresses have accounts; failures per address and attempts per IP are limited.
// API keys: 24 random bytes, shown once; only their SHA-256 is stored, as with every other key.
import { esc, letter } from '../../lib/letter.ts'
import { expired, security } from '../../lib/security.ts'
import { newSecret, otpauthUri, recoveryCodes, verify as verifyTotp } from '../../lib/totp.ts'
import { authorizeUrl, discover, exchange, pkce, providerKey, randomToken, verifyIdToken } from '../../lib/oidc.ts'
import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto'
import { Service } from '../../../shared/di.ts'
import { formerly } from '../../../shared/names.ts'
import { fail } from '../../../shared/validation.ts'
import { Notifier } from '../alerts/notifier.ts'
import { log } from '../../../shared/runtime.ts'
import { AccountRepository, type StoredUser } from './repository.ts'
import { emailOf, nameOf, samlClient } from './saml.ts'
import { AUTH_CONFIG, type AuthConfig, BUILTIN_ROLES, type KeyInfo, type Preferences, preferenceFields, type Project, type Role, type RoleDef, SCOPES, type Scope, type SsoConfig, type User } from './schema.ts'

const SESSION_TTL = 7 * 86_400
const SCRYPT = { N: 2 ** 16, r: 8, p: 1, maxmem: 128 * 1024 * 1024 }
const MAX_FAILURES = 5
const LOCK_SECONDS = 15 * 60
const MAX_KEYS = 50
const MFA_TTL = 5 * 60
const SSO_TTL = 10 * 60
const INVITE_TTL = 7 * 86_400
const MAX_INVITES = 50
const MAX_ROLES = 20
const RESET_TTL = 3600
const RESETS_PER_HOUR = 3
const VERIFY_TTL = 2 * 86_400
const VERIFIES_PER_HOUR = 3
// The most common passwords that pass the length rule; long but guessable is still guessable.
const COMMON = new Set(['password1234', 'password12345', '123456789012', 'qwertyuiopas', 'iloveyou1234', 'administrator', 'letmein12345', 'welcome12345', 'passwordpassword', 'changemechangeme'])

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex')
const derive = (password: string, salt: Buffer) =>
  new Promise<Buffer>((resolve, reject) => scrypt(password.normalize('NFKC'), salt, 32, SCRYPT, (err, key) => (err ? reject(err) : resolve(key))))

export async function hashPassword(password: string) {
  const salt = randomBytes(16)
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${(await derive(password, salt)).toString('base64')}`
}
export async function verifyPassword(password: string, stored: string) {
  const [kind, , , , salt, hash] = stored.split('$')
  if (kind !== 'scrypt' || !salt || !hash) return false
  const expected = Buffer.from(hash, 'base64')
  const actual = await derive(password, Buffer.from(salt, 'base64'))
  return actual.length === expected.length && timingSafeEqual(actual, expected)
}
// Checked when the email is unknown, so that answer takes as long as a wrong password.
const DUMMY = hashPassword(randomBytes(16).toString('hex'))

export type Identity = { user: User; digest: string }

@Service(AccountRepository, AUTH_CONFIG, Notifier)
export class AuthService {
  private readonly repo: AccountRepository
  private readonly config: AuthConfig
  private readonly mailer: Notifier

  constructor(repo: AccountRepository, config: AuthConfig, mailer: Notifier) {
    this.repo = repo
    this.config = config
    this.mailer = mailer
  }

  /**
   * Whether a request that changes something came from the console itself. A cookie rides along on any
   * request to this host, so without this a page elsewhere could act as the user (CSRF), or sign them in
   * as someone else (login CSRF).
   */
  sameOrigin(origin: string | undefined, self: string) {
    return !!origin && (origin === self || this.config.trustedOrigins.includes(origin))
  }

  get cookieName() {
    return this.config.secureCookies ? '__Host-opklar_session' : 'opklar_session'
  }
  /**
   * The Set-Cookie values for a session token, or for ending one. Either way the cookie from when Opklar was called
   * Oriel goes: it still counts (see sessionToken), and must not outlive the session it is replaced by.
   */
  cookie(token: string | null) {
    const attributes = ['Path=/', 'HttpOnly', 'SameSite=Strict', ...(this.config.secureCookies ? ['Secure'] : [])].join('; ')
    return [`${this.cookieName}=${token ?? ''}; ${attributes}; Max-Age=${token ? SESSION_TTL : 0}`, `${formerly(this.cookieName)}=; ${attributes}; Max-Age=0`]
  }

  async settings() {
    const signup = this.config.signup === 'open' || (this.config.signup === 'first' && (await this.repo.userCount()) === 0)
    return { signup, password_reset: this.canMail, email_verification: this.canMail, require_2fa: security().require_2fa, sso: this.config.sso ? { name: this.config.sso.name } : null, password_signin: !this.config.sso?.only, ingest_url: this.config.ingestUrl, grpc_url: this.config.grpcUrl }
  }

  /** Resets and confirmations need a way to reach people, and a known address to send them back to. */
  private get canMail() {
    return this.mailer.email && !!this.mailer.link('/')
  }

  async signup(input: { name: string; email: string; password: string; project?: string; invite?: string }, ip: string, userAgent = '') {
    // An invitation opens sign-up for the address it was sent to, even where sign-up is closed.
    const invited = input.invite ? await this.repo.invite(sha256(input.invite)) : null
    if (input.invite && invited?.email !== input.email) throw fail(400, 'this invitation is not valid for this email address; it may have expired or been used')
    if (!invited && !(await this.settings()).signup) throw fail(403, 'sign-up is closed on this server; ask an owner for access')
    if ((await this.repo.hit(`signup:ip:${ip}`, 3600)) > this.config.limits.signupsPerHour) throw fail(429, 'too many sign-ups from this address; try again later')
    this.checkStrength(input.password, input.email)
    const first = (await this.repo.userCount()) === 0
    const id = randomUUID()
    if (!(await this.repo.claimEmail(input.email, id))) throw fail(409, 'an account with this email already exists; sign in instead')
    try {
      const created_at = new Date().toISOString()
      // An invitation reached this address, which confirms it; anyone else is sent a link to confirm theirs.
      const user = { id, email: input.email, name: input.name, created_at, ...(invited ? { verified_at: created_at } : {}) }
      await this.repo.createUser(user, await hashPassword(input.password))
      if (!invited && this.canMail) void this.sendVerification(user).catch((err: Error) => log.warn({ err: err.message }, 'confirmation email failed'))
      const project = await this.createProject(id, input.project ?? `${input.name}'s project`)
      // The first keys a project needs: one to send telemetry, one to read it programmatically.
      const keys = [await this.createKey(project.id, id, 'Default ingest key', 'ingest'), await this.createKey(project.id, id, 'Default query key', 'query')]
      // Opklar's own telemetry, live from the start: for the instance's owner (or everyone, where configured).
      const self = this.config.selfProject
      if (self && (self.access === 'all' || first)) await this.repo.joinProject({ id: self.id, name: 'Opklar (this server)', created_at: user.created_at, kind: 'self' }, id, first ? 'editor' : 'viewer')
      const joined = invited ? await this.useInvite(input.invite!, user) : undefined
      return { user: this.public(user), project, keys, joined, token: await this.startSession(id, userAgent) }
    } catch (err) {
      await this.repo.releaseEmail(input.email)
      throw err
    }
  }

  async signin(input: { email: string; password: string }, ip: string, userAgent = '') {
    if ((await this.repo.hit(`signin:ip:${ip}`, 60)) > this.config.limits.signinsPerMinute) throw fail(429, 'too many sign-in attempts from this address; wait a minute')
    const failures = `signin:fail:${input.email}`
    // Counted per address whether or not it has an account, so a lockout says nothing about existence.
    if ((await this.repo.count(failures)) >= MAX_FAILURES) {
      await DUMMY.then((h) => verifyPassword(input.password, h))
      throw fail(429, 'too many failed attempts for this email; try again in 15 minutes')
    }
    const userId = await this.repo.userIdByEmail(input.email)
    const user = userId ? await this.repo.user(userId) : null
    const ok = await verifyPassword(input.password, user?.password ?? (await DUMMY))
    if (!user || !ok) {
      await this.repo.hit(failures, LOCK_SECONDS)
      throw fail(401, 'email or password is incorrect')
    }
    await this.repo.clear(failures)
    // With single sign-on only, passwords sign in the server's owner alone: the way in when the provider is down.
    if (this.config.sso?.only && user.id !== (await this.repo.owner())) throw fail(403, `this server signs in with ${this.config.sso.name}: use the button above`)
    // The password was right; with two-factor sign-in on, a code is needed too, against a short-lived challenge.
    if (user.totp) {
      const challenge = randomBytes(32).toString('base64url')
      await this.repo.createLink('mfa', sha256(challenge), user.id, MFA_TTL)
      return { user: this.public(user), challenge }
    }
    // Always a new session: a token planted before sign-in is never upgraded (no session fixation).
    return { user: this.public(user), token: await this.startSession(user.id, userAgent) }
  }

  /** The second step of signing in: a code from the authenticator, or a recovery code. */
  async signinCode(challenge: string, code: string, ip: string, userAgent = '') {
    if ((await this.repo.hit(`signin:ip:${ip}`, 60)) > this.config.limits.signinsPerMinute) throw fail(429, 'too many sign-in attempts from this address; wait a minute')
    const digest = sha256(challenge)
    const userId = await this.repo.peekLink('mfa', digest)
    if (!userId) throw fail(400, 'this sign-in has expired; enter your password again')
    // Five tries per challenge, and ten a quarter-hour per person, however many challenges a password makes.
    if ((await this.repo.hit(`mfa:${digest}`, MFA_TTL)) > 5) {
      await this.repo.takeLink('mfa', digest)
      throw fail(429, 'too many wrong codes; enter your password again')
    }
    if ((await this.repo.count(`mfa:fail:${userId}`)) >= 10) throw fail(429, 'too many wrong codes for this account; try again in 15 minutes')
    const user = await this.repo.user(userId)
    if (!user?.totp || !(await this.secondFactor(user, code))) {
      await this.repo.hit(`mfa:fail:${userId}`, LOCK_SECONDS)
      throw fail(401, 'that code is not right')
    }
    await this.repo.takeLink('mfa', digest)
    await this.repo.clear(`mfa:fail:${userId}`)
    return { user: this.public(user), token: await this.startSession(user.id, userAgent) }
  }

  /** Checks a code against the user's authenticator, or uses up one recovery code. */
  private async secondFactor(user: StoredUser, raw: string) {
    const code = raw.replace(/\s/g, '').toLowerCase()
    if (/^\d{6}$/.test(code)) {
      const step = verifyTotp(user.totp!, code, Date.now(), Number(user.totp_step ?? -1))
      if (step === null) return false
      await this.repo.setTotpStep(user.id, step)
      return true
    }
    const m = /^([a-z2-9]{5})-?([a-z2-9]{5})$/.exec(code)
    return !!m && (await this.repo.takeRecovery(user.id, sha256(`${m[1]}-${m[2]}`)))
  }

  // ---------- single sign-on (OpenID Connect) ----------

  /** The callback address the provider was told about, when it is not this server's own address. */
  get ssoRedirectUrl() {
    return this.config.sso?.redirectUrl
  }

  private get sso() {
    if (!this.config.sso) throw fail(404, 'single sign-on is not set up on this server')
    return this.config.sso
  }

  /**
   * Starts a sign-in with the provider: where to send the browser, and a value for a short-lived cookie that
   * ties the answer to this browser (so nobody can sign someone else in to their own account).
   */
  async ssoStart(next: string, redirectUri: string, origin: string) {
    const sso = this.sso
    if (sso.saml) {
      const [state, binding] = [randomToken(), randomToken()]
      const url = await samlClient(sso.saml, origin, this.repo.samlCache(SSO_TTL), SSO_TTL)
        .getAuthorizeUrlAsync(state, undefined, {})
        .catch((e: Error) => {
          throw fail(502, `${sso.name} sign-in could not start: ${e.message}`)
        })
      await this.repo.createLink('sso', sha256(state), JSON.stringify({ next, binding: sha256(binding), saml: true }), SSO_TTL)
      return { url, binding }
    }
    const meta = await discover(sso.issuer).catch((e: Error) => {
      throw fail(502, `${sso.name} could not be reached: ${e.message}`)
    })
    const [state, nonce, binding] = [randomToken(), randomToken(), randomToken()]
    const { verifier, challenge } = pkce()
    await this.repo.createLink('sso', sha256(state), JSON.stringify({ nonce, verifier, next, binding: sha256(binding), redirectUri }), SSO_TTL)
    return { url: authorizeUrl(meta, sso, { redirectUri, state, nonce, challenge }), binding }
  }

  /** Finishes it: checks the answer and the ID token, then signs in, creating the account where allowed. */
  async ssoFinish(state: string, code: string, binding: string | undefined, ip: string, userAgent = '') {
    const sso = this.sso
    if ((await this.repo.hit(`signin:ip:${ip}`, 60)) > this.config.limits.signinsPerMinute) throw fail(429, 'too many sign-in attempts from this address; wait a minute')
    const raw = await this.repo.takeLink('sso', sha256(state))
    if (!raw) throw fail(400, 'this sign-in has expired or was already used; start again')
    const pending = JSON.parse(raw) as { nonce: string; verifier: string; next: string; binding: string; redirectUri: string }
    if (!binding || sha256(binding) !== pending.binding) throw fail(400, 'this sign-in was started in another browser; start again')
    const claims = await (async () => {
      const meta = await discover(sso.issuer)
      const idToken = await exchange(meta, sso, code, pending.verifier, pending.redirectUri)
      return verifyIdToken(idToken, { issuer: sso.issuer, clientId: sso.clientId, nonce: pending.nonce, key: providerKey(meta) })
    })().catch((e: Error) => {
      throw fail(401, `${sso.name} sign-in failed: ${e.message}`)
    })
    const email = claims.email?.trim().toLowerCase()
    if (!email) throw fail(401, `${sso.name} did not share an email address: allow the email scope for Opklar`)
    const domain = email.split('@')[1] ?? ''
    // An address the provider has not verified is trusted only for the domains the server names.
    const verified = claims.email_verified === true || claims.email_verified === 'true' || sso.domains.includes(domain)
    if (!verified) throw fail(401, `${sso.name} has not verified ${email}`)
    return { ...(await this.ssoSignIn(sso, email, claims.name, userAgent)), next: pending.next }
  }

  /** Signs in the person a provider vouched for: their account, or a new one where the server allows. */
  private async ssoSignIn(sso: SsoConfig, email: string, name: string | undefined, userAgent: string) {
    const userId = (await this.repo.userIdByEmail(email)) ?? (await this.ssoAccount(sso, email, name))
    const user = await this.repo.user(userId)
    if (!user) throw fail(401, 'this account no longer exists')
    const token = await this.startSession(user.id, userAgent, { sso: '1', ...(sso.trustMfa ? { mfa: '1' } : {}) })
    return { user: this.public(user), token }
  }

  /**
   * SAML: the provider's signed answer, posted from its site. It is checked here, but the browser binding cookie
   * does not come on a cross-site POST, so the sign-in finishes on the next, same-site request (samlFinish).
   */
  async samlAnswer(samlResponse: string, relayState: string, origin: string, ip: string) {
    const sso = this.sso
    if (!sso.saml) throw fail(404, 'SAML sign-on is not set up on this server')
    if ((await this.repo.hit(`signin:ip:${ip}`, 60)) > this.config.limits.signinsPerMinute) throw fail(429, 'too many sign-in attempts from this address; wait a minute')
    const { profile } = await samlClient(sso.saml, origin, this.repo.samlCache(SSO_TTL), SSO_TTL)
      .validatePostResponseAsync({ SAMLResponse: samlResponse })
      .catch((e: Error) => {
        throw fail(401, `${sso.name} sign-in failed: ${e.message}`)
      })
    if (!profile) throw fail(401, `${sso.name} sent no assertion`)
    const email = emailOf(profile)
    if (!email) throw fail(401, `${sso.name} did not send an email address: map one to the email attribute or the name id`)
    const handoff = randomToken()
    await this.repo.createLink('sso', sha256(`answer:${handoff}`), JSON.stringify({ email, name: nameOf(profile), state: relayState }), 120)
    return handoff
  }

  /** SAML, second step: this browser must be the one that started the sign-in. */
  async samlFinish(handoff: string, binding: string | undefined, userAgent = '') {
    const sso = this.sso
    const answer = await this.repo.takeLink('sso', sha256(`answer:${handoff}`))
    if (!answer) throw fail(400, 'this sign-in has expired or was already used; start again')
    const { email, name, state } = JSON.parse(answer) as { email: string; name?: string; state: string }
    const raw = state ? await this.repo.takeLink('sso', sha256(state)) : null
    if (!raw) throw fail(400, 'this sign-in was not started here, or has expired; start again')
    const pending = JSON.parse(raw) as { next: string; binding: string }
    if (!binding || sha256(binding) !== pending.binding) throw fail(400, 'this sign-in was started in another browser; start again')
    return { ...(await this.ssoSignIn(sso, email, name, userAgent)), next: pending.next }
  }

  /** This server's SAML metadata, for setting it up at the provider. */
  samlMetadata(origin: string) {
    const sso = this.sso
    if (!sso.saml) throw fail(404, 'SAML sign-on is not set up on this server')
    return samlClient(sso.saml, origin, this.repo.samlCache(SSO_TTL), SSO_TTL).generateServiceProviderMetadata(null)
  }

  /** A first sign-in from an allowed domain: an account, in the configured project or one of its own. */
  private async ssoAccount(sso: SsoConfig, email: string, name: string | undefined) {
    if (!sso.domains.includes(email.split('@')[1] ?? '')) throw fail(403, `no account on this server uses ${email}; ask an admin to invite you`)
    const id = randomUUID()
    if (!(await this.repo.claimEmail(email, id))) return (await this.repo.userIdByEmail(email))!
    const created_at = new Date().toISOString()
    const display = (name?.trim() || email.split('@')[0]!).slice(0, 100)
    // No password anyone knows: the provider is how this account signs in (a reset link can set one).
    await this.repo.createUser({ id, email, name: display, created_at, verified_at: created_at }, await hashPassword(randomToken()))
    const project = sso.project ? await this.repo.project(sso.project) : null
    if (project) await this.repo.joinProject(project, id, sso.role)
    else await this.createProject(id, `${display}'s project`)
    log.info({ user: id, project: project?.id ?? 'own' }, 'account created by single sign-on')
    return id
  }

  /** The short-lived cookie that ties a provider's answer to the browser that asked. */
  ssoCookie(value: string | null) {
    // Lax, not Strict: it must come back on the provider's redirect, a top-level navigation from another site.
    const attributes = ['Path=/v1/auth/sso', 'HttpOnly', 'SameSite=Lax', `Max-Age=${value ? SSO_TTL : 0}`, ...(this.config.secureCookies ? ['Secure'] : [])]
    return `opklar_sso=${value ?? ''}; ${attributes.join('; ')}`
  }

  // ---------- two-factor sign-in: setting it up and turning it off ----------

  async twoFactor(identity: Identity) {
    const user = await this.repo.user(identity.user.id)
    return { enabled: !!user?.totp, since: user?.totp_since ?? null, recovery_left: user?.totp ? await this.repo.recoveryLeft(identity.user.id) : 0 }
  }

  /** A new secret for the authenticator app; it counts once a first code from the app confirms it. */
  async startTwoFactor(identity: Identity) {
    const user = await this.repo.user(identity.user.id)
    if (user?.totp) throw fail(409, 'two-factor sign-in is already on')
    const secret = newSecret()
    await this.repo.setPendingTotp(identity.user.id, secret)
    return { secret, uri: otpauthUri(secret, identity.user.email, 'Opklar') }
  }

  /** Turns it on with a first code, and answers with the recovery codes: shown this once, kept only as hashes. */
  async enableTwoFactor(identity: Identity, code: string) {
    const user = await this.repo.user(identity.user.id)
    if (!user?.totp_pending) throw fail(400, 'start the setup first')
    const step = verifyTotp(user.totp_pending, code.replace(/\s/g, ''))
    if (step === null) throw fail(400, 'that code is not right: check the phone’s clock, and use the newest code')
    const recovery = recoveryCodes()
    await this.repo.enableTotp(user.id, user.totp_pending, step, recovery.map(sha256))
    log.info({ user: user.id }, 'two-factor sign-in turned on')
    return { recovery }
  }

  /** Turns it off: the password and a current code (or a recovery code), unless the server requires it. */
  async disableTwoFactor(identity: Identity, password: string, code: string | undefined) {
    if (security().require_2fa) throw fail(403, 'this server requires two-factor sign-in for everyone')
    const user = await this.confirm(identity, password, code)
    await this.repo.disableTotp(user.id)
    log.info({ user: user.id }, 'two-factor sign-in turned off')
  }

  /** New recovery codes, the old ones no longer working. */
  async newRecoveryCodes(identity: Identity, password: string, code: string | undefined) {
    const user = await this.confirm(identity, password, code)
    if (!user.totp) throw fail(400, 'two-factor sign-in is off')
    const recovery = recoveryCodes()
    await this.repo.replaceRecovery(user.id, recovery.map(sha256))
    return { recovery }
  }

  /** The person themselves, again: their password, and a code when two-factor sign-in is on. */
  private async confirm(identity: Identity, password: string, code: string | undefined) {
    const user = await this.repo.user(identity.user.id)
    if (!user || !(await verifyPassword(password, user.password))) throw fail(403, 'password is incorrect')
    if (user.totp && !(code && (await this.secondFactor(user, code)))) throw fail(403, 'enter a current code from your authenticator, or a recovery code')
    return user
  }

  /** The signed-in user for a session token, or null. */
  async identify(token: string | undefined): Promise<Identity | null> {
    if (!token || token.length > 100) return null
    const digest = sha256(token)
    const session = await this.repo.session(digest)
    // Automatic logoff: a sign-in unused past the server's idle limit, or older than its lifetime, is over.
    if (session && expired(session)) {
      await this.repo.deleteSession(digest, session.user)
      return null
    }
    const user = session ? await this.repo.user(session.user) : null
    // When it was last used, to the nearest five minutes: enough to tell devices apart, without a write per request.
    if (session && user && Date.now() - Date.parse(session.last_seen ?? session.created_at) > 5 * 60_000) void this.repo.touchSession(digest, new Date().toISOString()).catch(() => {})
    if (!user) return null
    // Deactivated (by the identity provider, through SCIM): its sessions end with it.
    if (user.disabled_at) return null
    // A provider sign-in the server trusts as two-factor counts as having it, for servers that require it.
    const pub = this.public(user)
    return { user: session?.mfa === '1' ? { ...pub, two_factor: true } : pub, digest }
  }

  // ---------- the person's own profile and devices ----------

  async updateProfile(identity: Identity, name: string, title: string) {
    await this.repo.setProfile(identity.user.id, name, title)
    return { ...identity.user, name, ...(title ? { title } : { title: undefined }) }
  }

  /** Stores a new picture (already a small square, made by the console), or removes it with null. */
  async setAvatar(identity: Identity, image: string | null) {
    return { avatar: await this.repo.setAvatar(identity.user.id, image) }
  }

  /** Someone's picture, as bytes and type, for anyone signed in to this server. */
  async avatar(userId: string) {
    const image = await this.repo.avatar(userId)
    const m = image ? /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(image) : null
    if (!m) throw fail(404, 'no picture')
    return { type: m[1]!, bytes: Buffer.from(m[2]!, 'base64') }
  }

  /** Where the person is signed in: each browser, since when and when last used; this one marked. */
  async sessions(identity: Identity) {
    const all = await this.repo.sessions(identity.user.id)
    return all
      .filter((s) => !expired(s))
      .map((s) => ({ id: s.digest.slice(0, 16), created_at: s.created_at, last_seen: s.last_seen ?? s.created_at, user_agent: s.user_agent ?? '', current: s.digest === identity.digest }))
      .sort((a, b) => Number(b.current) - Number(a.current) || b.last_seen.localeCompare(a.last_seen))
  }

  /** Signs out one other browser, or (no id) every browser but this one. */
  async endSessions(identity: Identity, id?: string) {
    const all = await this.repo.sessions(identity.user.id)
    const targets = all.filter((s) => s.digest !== identity.digest && (!id || s.digest.startsWith(id)))
    if (id && !targets.length) throw fail(404, 'no such session')
    for (const s of targets) await this.repo.deleteSession(s.digest, identity.user.id)
    return targets.length
  }

  async signout(identity: Identity) {
    await this.repo.deleteSession(identity.digest, identity.user.id)
  }

  /** Changes the password and ends every other session. */
  /** What was stored, read back through the schema: a field from an older version that no longer fits is dropped. */
  async preferences(identity: Identity): Promise<Preferences> {
    const stored = await this.repo.preferences(identity.user.id)
    const out: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(stored)) {
      const field = preferenceFields[k as keyof typeof preferenceFields]
      if (field?.safeParse(v).success) out[k] = v
    }
    return out as Preferences
  }

  /** Merges a change into what is stored: fields not named stay, null clears one. */
  async updatePreferences(identity: Identity, change: Record<string, unknown>) {
    const next: Record<string, unknown> = { ...(await this.preferences(identity)) }
    for (const [k, v] of Object.entries(change)) {
      if (v === null) delete next[k]
      else if (v !== undefined) next[k] = v
    }
    await this.repo.setPreferences(identity.user.id, next)
    return next as Preferences
  }

  async changePassword(identity: Identity, current: string, next: string) {
    const user = await this.repo.user(identity.user.id)
    if (!user || !(await verifyPassword(current, user.password))) throw fail(403, 'current password is incorrect')
    this.checkStrength(next, user.email)
    await this.repo.setPassword(user.id, await hashPassword(next))
    await this.repo.deleteSessions(user.id, identity.digest)
  }

  /**
   * Starts a password reset. The answer is the same whether or not the address has an account, and the
   * email goes out after the answer, so neither the reply nor its timing says who is registered.
   */
  async forgotPassword(email: string, ip: string) {
    if (!this.canMail) throw fail(404, 'password reset is not available on this server; ask an owner')
    if ((await this.repo.hit(`reset:ip:${ip}`, 3600)) > this.config.limits.signupsPerHour) throw fail(429, 'too many requests from this address; try again later')
    // Per address too, counted for unknown ones alike, so nobody's inbox can be flooded.
    if ((await this.repo.hit(`reset:email:${email}`, 3600)) > RESETS_PER_HOUR) return
    void this.sendReset(email).catch((err: Error) => log.warn({ err: err.message }, 'password reset email failed'))
  }

  private async sendReset(email: string) {
    const userId = await this.repo.userIdByEmail(email)
    if (!userId) return
    const token = randomBytes(32).toString('base64url')
    await this.repo.createLink('reset', sha256(token), userId, RESET_TTL)
    const link = this.mailer.link(`/console/#reset=${token}`)!
    const text = `Someone asked to reset the password of your Opklar account (${email}).\n\nTo choose a new one, open this link within an hour:\n${link}\n\nIf it was not you, ignore this email: your password stays as it is.`
    const html = letter({
      title: 'Reset your password',
      body: ['Someone asked to reset the password of your Opklar account. The link works for an hour.'],
      button: { label: 'Choose a new password', to: link },
      foot: 'If it was not you, ignore this email: your password stays as it is.',
    })
    await this.mailer.mail(email, 'Reset your Opklar password', { text, html })
  }

  /** Sets a new password from a reset link: once, within the hour. Every session ends, and the lockout clears. */
  async resetPassword(token: string, password: string) {
    const userId = await this.repo.takeLink('reset', sha256(token))
    const user = userId ? await this.repo.user(userId) : null
    if (!user) throw fail(400, 'this reset link has expired or was already used; ask for a new one')
    this.checkStrength(password, user.email)
    await this.repo.setPassword(user.id, await hashPassword(password))
    await this.repo.deleteSessions(user.id)
    await this.repo.clear(`signin:fail:${user.email}`)
    // The link reached the inbox, which confirms the address as well.
    if (!user.verified_at) await this.repo.setVerified(user.id)
  }

  // ---------- email confirmation ----------

  private async sendVerification(user: User) {
    const token = randomBytes(32).toString('base64url')
    await this.repo.createLink('verify', sha256(token), user.id, VERIFY_TTL)
    const link = this.mailer.link(`/console/#verify=${token}`)!
    const text = `Welcome to Opklar. To confirm that ${user.email} is your address, open this link within 2 days:\n${link}\n\nIf you did not create an account, ignore this email.`
    const html = letter({
      title: 'Welcome to Opklar',
      body: ['One step is left: confirm that this address is yours. The link works for 2 days.'],
      button: { label: 'Confirm this address', to: link },
      foot: 'If you did not create an account, ignore this email.',
    })
    await this.mailer.mail(user.email, 'Confirm your Opklar email address', { text, html })
  }

  /** Sends a new confirmation link, a few an hour at most. Nothing to do when already confirmed. */
  async resendVerification(identity: Identity) {
    if (identity.user.verified) return
    if ((await this.repo.hit(`verify:user:${identity.user.id}`, 3600)) > VERIFIES_PER_HOUR) throw fail(429, 'a few links were sent already; check your inbox, or try again in an hour')
    await this.sendVerification(identity.user)
  }

  /** Confirms an address from its emailed link: once, within 2 days. Works from any browser, signed in or not. */
  async verifyEmail(token: string) {
    const userId = await this.repo.takeLink('verify', sha256(token))
    if (!userId || !(await this.repo.user(userId))) throw fail(400, 'this confirmation link has expired or was already used; sign in to send a new one')
    await this.repo.setVerified(userId)
  }

  // ---------- projects and keys ----------

  /** The user's projects, each with their role in it and what that role allows. */
  async projects(userId: string): Promise<Project[]> {
    const projects = await this.repo.projectsOf(userId)
    return Promise.all(projects.map(async (p) => ({ ...p, ...(await this.grant(p.id, userId)) })))
  }

  /** A member's role, and the scopes it grants. A role that no longer exists grants nothing. */
  private async grant(projectId: string, userId: string) {
    const [role, defs] = await Promise.all([this.repo.role(projectId, userId), this.roleDefs(projectId)])
    return { role, scopes: defs.find((d) => d.id === role)?.scopes ?? [] }
  }

  /**
   * Whether a member may do what a scope allows: 404 when not a member (a project you cannot see does not
   * exist for you), 403 when the role does not grant it. Every scoped route goes through here.
   */
  async authorize(projectId: string, userId: string, scope: Scope) {
    await this.assertMember(projectId, userId)
    if (!(await this.grant(projectId, userId)).scopes.includes(scope)) throw fail(403, `your role in this project does not allow this: ${SCOPES[scope].toLowerCase()}`)
  }

  async createProject(userId: string, name: string): Promise<Project> {
    if ((await this.repo.projectsOf(userId)).length >= 20) throw fail(400, 'at most 20 projects per account')
    const project: Project = { id: randomUUID(), name, created_at: new Date().toISOString() }
    await this.repo.createProject(project, userId)
    return project
  }

  async renameProject(userId: string, projectId: string, name: string) {
    await this.assertManageable(projectId, userId, 'project:manage')
    await this.repo.renameProject(projectId, name)
  }

  async keys(userId: string, projectId: string) {
    await this.assertMember(projectId, userId)
    return (await this.repo.keys(projectId)).map(({ digest: _, ...k }) => k)
  }

  /** A new key; its secret is in this answer only. */
  async createKey(projectId: string, userId: string, name: string, scope: 'ingest' | 'query') {
    await this.assertManageable(projectId, userId, 'keys:manage')
    if ((await this.repo.keys(projectId)).length >= MAX_KEYS) throw fail(400, `at most ${MAX_KEYS} keys per project`)
    const secret = `opklar_${scope}_${randomBytes(24).toString('base64url')}`
    const digest = sha256(secret)
    const info: KeyInfo = { id: digest.slice(0, 12), name, scope, prefix: `${secret.slice(0, 17)}…`, created_at: new Date().toISOString(), created_by: userId }
    await this.repo.createKey(digest, { ...info, project: projectId })
    return { ...info, key: secret }
  }

  /** Revokes a key. Services that cached it stop accepting it within 10 seconds. */
  async revokeKey(userId: string, projectId: string, keyId: string) {
    await this.assertManageable(projectId, userId, 'keys:manage')
    const key = (await this.repo.keys(projectId)).find((k) => k.id === keyId)
    if (!key) throw fail(404, 'no such key in this project')
    await this.repo.deleteKey(projectId, key.digest, key.scope)
  }

  // ---------- members and invitations ----------

  async members(userId: string, projectId: string) {
    await this.assertMember(projectId, userId)
    const [members, roles] = await Promise.all([this.repo.members(projectId), this.repo.roles(projectId)])
    return members.map((m) => ({ ...m, role: roles[m.id] ?? ('admin' as Role) })).sort((a, b) => a.created_at.localeCompare(b.created_at))
  }

  /** Removes a member, or yourself (anyone may leave). A project always keeps an admin. */
  async removeMember(userId: string, projectId: string, memberId: string) {
    if (memberId === userId) await this.assertMember(projectId, userId)
    else await this.assertManageable(projectId, userId, 'members:manage')
    const members = await this.members(userId, projectId)
    const member = members.find((m) => m.id === memberId)
    if (!member) throw fail(404, 'no such member')
    if (members.length === 1) throw fail(400, 'the last member cannot leave a project')
    this.keepAnAdmin(members, member)
    await this.repo.leaveProject(projectId, memberId)
  }

  /** Changes a member's role. The last admin cannot step down. */
  async setRole(userId: string, projectId: string, memberId: string, role: Role) {
    await this.assertManageable(projectId, userId, 'members:manage')
    await this.assertRole(projectId, role)
    const members = await this.members(userId, projectId)
    const member = members.find((m) => m.id === memberId)
    if (!member) throw fail(404, 'no such member')
    if (role !== 'admin') this.keepAnAdmin(members, member)
    await this.repo.setRole(projectId, memberId, role)
  }

  // ---------- roles ----------

  /** Every role of a project: the built-in ones (viewer and editor as the project changed them), then its own. */
  async roleDefs(projectId: string): Promise<RoleDef[]> {
    const stored = await this.repo.roleDefs(projectId)
    const builtin = BUILTIN_ROLES.map((b) => (b.id !== 'admin' && stored[b.id] ? { ...b, scopes: stored[b.id]!.scopes, description: stored[b.id]!.description } : b))
    const own = Object.values(stored).filter((d) => !BUILTIN_ROLES.some((b) => b.id === d.id))
    return [...builtin, ...own.sort((a, b) => a.name.localeCompare(b.name))]
  }

  async roles(userId: string, projectId: string) {
    await this.assertMember(projectId, userId)
    const [defs, members] = await Promise.all([this.roleDefs(projectId), this.members(userId, projectId)])
    const counts = new Map<string, number>()
    for (const m of members) counts.set(m.role, (counts.get(m.role) ?? 0) + 1)
    return { roles: defs.map((d) => ({ ...d, members: counts.get(d.id) ?? 0 })), scopes: Object.entries(SCOPES).map(([id, description]) => ({ id, description })) }
  }

  async createRole(userId: string, projectId: string, input: { name: string; description: string; scopes: Scope[] }) {
    await this.assertManageable(projectId, userId, 'roles:manage')
    const defs = await this.roleDefs(projectId)
    if (defs.filter((d) => !d.builtin).length >= MAX_ROLES) throw fail(400, `at most ${MAX_ROLES} roles of your own per project`)
    if (defs.some((d) => d.name.toLowerCase() === input.name.toLowerCase())) throw fail(409, 'a role with this name already exists')
    const def: RoleDef = { id: `r_${randomBytes(4).toString('hex')}`, name: input.name, description: input.description, scopes: [...new Set(input.scopes)] }
    await this.repo.saveRoleDef(projectId, def)
    return def
  }

  /** Changes what a role allows. Admin always allows everything, so a project can never lock itself out. */
  async updateRole(userId: string, projectId: string, roleId: string, input: { name: string; description: string; scopes: Scope[] }) {
    await this.assertManageable(projectId, userId, 'roles:manage')
    const def = (await this.roleDefs(projectId)).find((d) => d.id === roleId)
    if (!def) throw fail(404, 'no such role')
    if (def.id === 'admin') throw fail(400, 'the admin role always allows everything')
    if (!def.builtin && (await this.roleDefs(projectId)).some((d) => d.id !== roleId && d.name.toLowerCase() === input.name.toLowerCase())) throw fail(409, 'a role with this name already exists')
    // Built-in roles keep their names; only what they allow, and how they are described, change.
    const next: RoleDef = { id: def.id, name: def.builtin ? def.name : input.name, description: input.description, scopes: [...new Set(input.scopes)] }
    await this.repo.saveRoleDef(projectId, next)
    return { ...next, builtin: def.builtin }
  }

  async deleteRole(userId: string, projectId: string, roleId: string) {
    await this.assertManageable(projectId, userId, 'roles:manage')
    const def = (await this.roleDefs(projectId)).find((d) => d.id === roleId)
    if (!def) throw fail(404, 'no such role')
    if (def.builtin) throw fail(400, 'built-in roles cannot be deleted')
    const holders = Object.values(await this.repo.roles(projectId)).filter((r) => r === roleId).length
    if (holders) throw fail(409, `${holders} ${holders === 1 ? 'member has' : 'members have'} this role; give them another first`)
    await this.repo.deleteRoleDef(projectId, roleId)
  }

  private async assertRole(projectId: string, role: Role) {
    if (!(await this.roleDefs(projectId)).some((d) => d.id === role)) throw fail(400, 'no such role in this project')
  }

  private keepAnAdmin(members: { id: string; role: Role }[], leaving: { id: string; role: Role }) {
    if (leaving.role === 'admin' && !members.some((m) => m.role === 'admin' && m.id !== leaving.id)) throw fail(400, 'a project needs an admin; make someone else admin first')
  }

  /**
   * An invitation for one email address, good for 7 days and one use. Its secret is in this answer only:
   * the link is passed on by the person inviting. An address already a member is refused.
   */
  async invite(userId: string, projectId: string, email: string, role: Role = 'editor') {
    await this.assertManageable(projectId, userId, 'members:manage')
    await this.assertRole(projectId, role)
    // Invitations email any address: only people who have confirmed their own may send them.
    const sender = await this.repo.user(userId)
    if (!sender || !this.public(sender).verified) throw fail(403, 'confirm your email address before inviting people')
    const [members, pending] = await Promise.all([this.repo.members(projectId), this.repo.invites(projectId)])
    if (members.some((m) => m.email === email)) throw fail(409, 'already a member of this project')
    if (pending.length >= MAX_INVITES) throw fail(400, `at most ${MAX_INVITES} pending invitations per project`)
    // One live invitation per address: a new one replaces the old.
    for (const old of pending.filter((i) => i.email === email)) await this.repo.deleteInvite(projectId, old.digest)
    const secret = randomBytes(32).toString('base64url')
    const invite = { project: projectId, email, role, invited_by: userId, created_at: new Date().toISOString() }
    await this.repo.createInvite(sha256(secret), invite, INVITE_TTL)
    // Emailed too where the server can, from its configured address only; the link is also shown to copy.
    const link = this.mailer.link(`/console/#invite=${secret}`)
    const emailed = !!link && this.mailer.email
    if (emailed) void this.sendInvite(email, userId, projectId, link).catch((err: Error) => log.warn({ err: err.message }, 'invitation email failed'))
    return { id: sha256(secret).slice(0, 12), email, role, created_at: invite.created_at, expires_at: new Date(Date.now() + INVITE_TTL * 1000).toISOString(), invite: secret, emailed }
  }

  private async sendInvite(email: string, userId: string, projectId: string, link: string) {
    const [inviter, project] = await Promise.all([this.repo.user(userId), this.repo.projectsOf(userId).then((ps) => ps.find((p) => p.id === projectId))])
    const who = inviter ? `${inviter.name} (${inviter.email})` : 'Someone'
    const what = project?.name ?? 'a project'
    const text = `${who} invited you to ${what} on Opklar.\n\nOpen this link within 7 days to join, signing in or creating an account with this address:\n${link}`
    const html = letter({
      title: `Join ${what} on Opklar`,
      body: [`${esc(who)} invited you. Sign in or create an account with this address; the link works for 7 days.`],
      button: { label: `Join ${what}`, to: link },
    })
    await this.mailer.mail(email, `${inviter?.name ?? 'Someone'} invited you to ${what} on Opklar`, { text, html })
  }

  async invites(userId: string, projectId: string) {
    await this.assertMember(projectId, userId)
    return (await this.repo.invites(projectId)).map((i) => ({ id: i.digest.slice(0, 12), email: i.email, role: i.role ?? 'editor', created_at: i.created_at, expires_at: new Date(Date.now() + i.ttl * 1000).toISOString() }))
  }

  async revokeInvite(userId: string, projectId: string, inviteId: string) {
    await this.assertManageable(projectId, userId, 'members:manage')
    const invite = (await this.repo.invites(projectId)).find((i) => i.digest.startsWith(inviteId) && inviteId.length === 12)
    if (!invite) throw fail(404, 'no such invitation')
    await this.repo.deleteInvite(projectId, invite.digest)
  }

  /** A signed-in person takes up an invitation sent to their address. */
  async acceptInvite(identity: Identity, secret: string) {
    return this.useInvite(secret, identity.user)
  }

  private async useInvite(secret: string, user: User) {
    const digest = sha256(secret)
    const invite = await this.repo.invite(digest)
    // The same answer for expired, used, unknown and someone else's: nothing to learn by guessing.
    if (!invite || invite.email !== user.email) throw fail(404, 'this invitation is not valid for your account; it may have expired or been used')
    await this.repo.deleteInvite(invite.project, digest)
    const project = { id: invite.project, name: '', created_at: '' }
    // A role deleted since the invitation was sent falls back to the least one.
    const roles = await this.roleDefs(invite.project)
    await this.repo.joinProject(project, user.id, roles.some((d) => d.id === invite.role) ? invite.role! : 'viewer')
    return (await this.projects(user.id)).find((p) => p.id === invite.project)
  }

  /** For managing a project (its name, keys, members, roles): the scope, and not the server's own project, which is read-only. */
  async assertManageable(projectId: string, userId: string, scope: Scope) {
    await this.authorize(projectId, userId, scope)
    if ((await this.repo.projectKind(projectId)) === 'self') throw fail(403, "the server's own project is read-only")
  }

  /** 404, not 403: whether a project you cannot see exists is not yours to know. */
  async assertMember(projectId: string, userId: string) {
    if (!(await this.repo.isMember(projectId, userId))) throw fail(404, 'no such project')
  }

  // ---------- helpers ----------

  private async startSession(userId: string, userAgent = '', how: { sso?: string; mfa?: string } = {}) {
    // Every way in ends here: a deactivated account gets no session, however it signed in.
    if ((await this.repo.user(userId))?.disabled_at) throw fail(403, 'this account has been deactivated; ask an admin')
    const token = randomBytes(32).toString('base64url')
    const now = new Date().toISOString()
    await this.repo.createSession(sha256(token), { user: userId, created_at: now, last_seen: now, user_agent: userAgent.slice(0, 300), ...how }, SESSION_TTL)
    return token
  }

  private checkStrength(password: string, email: string) {
    const lower = password.toLowerCase()
    const local = email.split('@')[0] ?? ''
    if (COMMON.has(lower) || new Set(lower).size < 5) throw fail(400, 'password: too easy to guess; use a longer passphrase')
    if (local.length >= 4 && lower.includes(local)) throw fail(400, 'password: must not contain your email address')
  }

  private public(user: User & { verified_at?: string; totp?: string }): User {
    return { id: user.id, email: user.email, name: user.name, created_at: user.created_at, verified: !!user.verified_at || !this.canMail, two_factor: !!user.totp, ...(user.title ? { title: user.title } : {}), ...(user.avatar ? { avatar: user.avatar } : {}) }
  }
}
