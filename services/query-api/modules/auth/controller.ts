import type { FastifyReply, FastifyRequest } from 'fastify'
import { Controller, Delete, Get, Post, Put } from '../../../shared/di.ts'
import { BaseController } from '../../../shared/layers.ts'
import { formerly } from '../../../shared/names.ts'
import { fail } from '../../../shared/validation.ts'
import { challengeBody, codeBody, confirmBody, acceptBody, forgotBody, inviteBody, keyBody, passwordBody, preferencesBody, projectBody, resetBody, roleBody, roleDefBody, signinBody, signupBody, verifyBody, avatarBody, profileBody } from './schema.ts'
import { AuthService, type Identity } from './service.ts'

/** The session cookie's value from a request, if any: by its name, or by the one it had before. */
export function sessionToken(req: Pick<FastifyRequest, 'headers'>, name: string) {
  const cookies = (req.headers.cookie ?? '').split(';').map((part) => part.trim())
  for (const n of [name, formerly(name)]) {
    const found = cookies.find((c) => c.startsWith(`${n}=`))
    if (found) return found.slice(n.length + 1)
  }
  return undefined
}

/** Sign-up, sign-in and the signed-in account. Mounted outside the API's key check: these come before a session. */
@Controller('/v1/auth', AuthService)
export class AuthController extends BaseController<AuthService> {
  /** What the sign-in page needs: whether sign-up is open, and where to send telemetry. */
  @Get('/config')
  config() {
    return this.service.settings()
  }

  @Post('/signup', { status: 201 })
  async signup(req: FastifyRequest, reply: FastifyReply) {
    const { token, ...account } = await this.service.signup(this.parse(signupBody, req.body), req.ip, req.headers['user-agent'] ?? '')
    reply.header('set-cookie', this.service.cookie(token))
    return account
  }

  @Post('/signin')
  async signin(req: FastifyRequest, reply: FastifyReply) {
    const result = await this.service.signin(this.parse(signinBody, req.body), req.ip, req.headers['user-agent'] ?? '')
    actedAs(req, result.user)
    // Two-factor sign-in: no session yet, only the challenge the code is sent back with.
    if (result.challenge) return { two_factor: true, challenge: result.challenge }
    reply.header('set-cookie', this.service.cookie(result.token!))
    return { user: result.user, projects: await this.service.projects(result.user.id) }
  }

  /** Single sign-on: off to the provider, with a cookie tying its answer to this browser. */
  @Get('/sso/start')
  async ssoStart(req: FastifyRequest<{ Querystring: { next?: string } }>, reply: FastifyReply) {
    try {
      const { url, binding } = await this.service.ssoStart(consolePath(req.query.next), this.ssoRedirect(req), originOf(req))
      return reply.header('set-cookie', this.service.ssoCookie(binding)).redirect(url)
    } catch (err) {
      const e = err as Error & { statusCode?: number }
      return onward(reply, e.statusCode ?? 500, `/console/sign-in?sso_error=${encodeURIComponent(e.statusCode ? e.message : 'sign-in could not start; try again')}`)
    }
  }

  /**
   * The provider's answer. A small page moves the browser on rather than a redirect: a redirect would continue
   * the navigation that began on the provider's site, and the SameSite=Strict session cookie would not go with it.
   */
  @Get('/sso/callback')
  async ssoCallback(req: FastifyRequest<{ Querystring: Record<string, string | undefined> }>, reply: FastifyReply) {
    const q = req.query
    try {
      if (q.error) throw Object.assign(new Error(`the provider refused: ${(q.error_description ?? q.error).slice(0, 200)}`), { statusCode: 401 })
      if (!q.code || !q.state) throw Object.assign(new Error('the provider sent no code; start again'), { statusCode: 400 })
      const { user, token, next } = await this.service.ssoFinish(q.state, q.code, sessionToken(req, 'opklar_sso'), req.ip, req.headers['user-agent'] ?? '')
      actedAs(req, user)
      reply.header('set-cookie', [...this.service.cookie(token), this.service.ssoCookie(null)])
      return onward(reply, 200, `/console${next}`)
    } catch (err) {
      const e = err as Error & { statusCode?: number }
      reply.header('set-cookie', this.service.ssoCookie(null))
      return onward(reply, e.statusCode ?? 500, `/console/sign-in?sso_error=${encodeURIComponent(e.statusCode ? e.message : 'sign-in failed; try again')}`)
    }
  }

  /** SAML, second step: back on this site (so the binding cookie comes), the checked answer becomes a session. */
  @Get('/sso/saml/finish')
  async samlFinish(req: FastifyRequest<{ Querystring: { handoff?: string } }>, reply: FastifyReply) {
    try {
      const { user, token, next } = await this.service.samlFinish(req.query.handoff ?? '', sessionToken(req, 'opklar_sso'), req.headers['user-agent'] ?? '')
      actedAs(req, user)
      reply.header('set-cookie', [...this.service.cookie(token), this.service.ssoCookie(null)])
      return onward(reply, 200, `/console${next}`)
    } catch (err) {
      const e = err as Error & { statusCode?: number }
      reply.header('set-cookie', this.service.ssoCookie(null))
      return onward(reply, e.statusCode ?? 500, `/console/sign-in?sso_error=${encodeURIComponent(e.statusCode ? e.message : 'sign-in failed; try again')}`)
    }
  }

  /** This server as a SAML service provider, for the identity provider's setup. */
  @Get('/sso/saml/metadata')
  samlMetadata(req: FastifyRequest, reply: FastifyReply) {
    return reply.type('application/samlmetadata+xml; charset=utf-8').send(this.service.samlMetadata(originOf(req)))
  }

  private ssoRedirect(req: FastifyRequest) {
    return this.service.ssoRedirectUrl ?? `${req.protocol}://${req.host}/v1/auth/sso/callback`
  }

  @Post('/signin/code')
  async signinCode(req: FastifyRequest, reply: FastifyReply) {
    const { challenge, code } = this.parse(challengeBody, req.body)
    const { token, user } = await this.service.signinCode(challenge, code, req.ip, req.headers['user-agent'] ?? '')
    actedAs(req, user)
    reply.header('set-cookie', this.service.cookie(token))
    return { user, projects: await this.service.projects(user.id) }
  }

  @Get('/me/2fa')
  async twoFactor(req: FastifyRequest) {
    return this.service.twoFactor(await this.signedIn(req))
  }

  @Post('/me/2fa/setup')
  async startTwoFactor(req: FastifyRequest) {
    return this.service.startTwoFactor(await this.signedIn(req))
  }

  @Post('/me/2fa/enable')
  async enableTwoFactor(req: FastifyRequest) {
    return this.service.enableTwoFactor(await this.signedIn(req), this.parse(codeBody, req.body).code)
  }

  @Post('/me/2fa/disable', { status: 204 })
  async disableTwoFactor(req: FastifyRequest) {
    const { password, code } = this.parse(confirmBody, req.body)
    await this.service.disableTwoFactor(await this.signedIn(req), password, code)
  }

  @Post('/me/2fa/recovery')
  async newRecoveryCodes(req: FastifyRequest) {
    const { password, code } = this.parse(confirmBody, req.body)
    return this.service.newRecoveryCodes(await this.signedIn(req), password, code)
  }

  @Post('/signout', { status: 204 })
  async signout(req: FastifyRequest, reply: FastifyReply) {
    const identity = await this.service.identify(sessionToken(req, this.service.cookieName))
    if (identity) {
      actedAs(req, identity.user)
      await this.service.signout(identity)
    }
    reply.header('set-cookie', this.service.cookie(null))
  }

  @Get('/me')
  async me(req: FastifyRequest) {
    const identity = await this.signedIn(req)
    const [projects, preferences] = await Promise.all([this.service.projects(identity.user.id), this.service.preferences(identity)])
    return { user: identity.user, projects, preferences }
  }

  /** Changes some of the signed-in person's preferences and answers with all of them. */
  @Put('/me/preferences')
  async setPreferences(req: FastifyRequest) {
    return { preferences: await this.service.updatePreferences(await this.signedIn(req), this.parse(preferencesBody, req.body)) }
  }

  /** The person's name and title. */
  @Put('/me/profile')
  async profile(req: FastifyRequest) {
    const { name, title } = this.parse(profileBody, req.body)
    return { user: await this.service.updateProfile(await this.signedIn(req), name, title) }
  }

  @Put('/me/avatar')
  async setAvatar(req: FastifyRequest) {
    return this.service.setAvatar(await this.signedIn(req), this.parse(avatarBody, req.body).image)
  }

  @Delete('/me/avatar', { status: 204 })
  async removeAvatar(req: FastifyRequest) {
    await this.service.setAvatar(await this.signedIn(req), null)
  }

  /** Someone's picture, for anyone signed in here: shown beside their name in the console. */
  @Get('/avatars/:user')
  async avatar(req: FastifyRequest<{ Params: { user: string } }>, reply: FastifyReply) {
    await this.signedIn(req)
    const { type, bytes } = await this.service.avatar(req.params.user)
    return reply.header('content-type', type).header('content-security-policy', "default-src 'none'").send(bytes)
  }

  @Get('/me/sessions')
  async sessions(req: FastifyRequest) {
    return { sessions: await this.service.sessions(await this.signedIn(req)) }
  }

  /** Signs out every other browser. */
  @Delete('/me/sessions', { status: 200 })
  async endOthers(req: FastifyRequest) {
    return { ended: await this.service.endSessions(await this.signedIn(req)) }
  }

  @Delete('/me/sessions/:id', { status: 200 })
  async endOne(req: FastifyRequest<{ Params: { id: string } }>) {
    return { ended: await this.service.endSessions(await this.signedIn(req), req.params.id.slice(0, 64)) }
  }

  @Put('/password', { status: 204 })
  async password(req: FastifyRequest) {
    const { current, next } = this.parse(passwordBody, req.body)
    await this.service.changePassword(await this.signedIn(req), current, next)
  }

  /** Emails a reset link if the address has an account; answers the same either way. */
  @Post('/password/forgot', { status: 202 })
  async forgot(req: FastifyRequest) {
    await this.service.forgotPassword(this.parse(forgotBody, req.body).email, req.ip)
    return { sent: true }
  }

  @Post('/password/reset', { status: 204 })
  async reset(req: FastifyRequest) {
    const { token, password } = this.parse(resetBody, req.body)
    await this.service.resetPassword(token, password)
  }

  /** Confirms an email address from its emailed link; no session needed, it may open in another browser. */
  @Post('/verify', { status: 204 })
  async verify(req: FastifyRequest) {
    await this.service.verifyEmail(this.parse(verifyBody, req.body).token)
  }

  @Post('/verify/resend', { status: 202 })
  async resend(req: FastifyRequest) {
    await this.service.resendVerification(await this.signedIn(req))
    return { sent: true }
  }

  /** Joins the project an invitation was sent for; the invitation must be for this account's address. */
  @Post('/invites/accept')
  async accept(req: FastifyRequest) {
    const identity = await this.signedIn(req)
    return { project: await this.service.acceptInvite(identity, this.parse(acceptBody, req.body).invite) }
  }

  private async signedIn(req: FastifyRequest): Promise<Identity> {
    const identity = await this.service.identify(sessionToken(req, this.service.cookieName))
    if (!identity) throw fail(401, 'not signed in')
    actedAs(req, identity.user)
    return identity
  }
}

type ByProject = FastifyRequest<{ Params: { project: string } }>
type ByKey = FastifyRequest<{ Params: { project: string; key: string } }>
type ByMember = FastifyRequest<{ Params: { project: string; member: string } }>
type ByInvite = FastifyRequest<{ Params: { project: string; invite: string } }>
type ByRole = FastifyRequest<{ Params: { project: string; role: string } }>

/** Projects and their API keys, for the signed-in user (an API key cannot manage keys). */
@Controller('/v1/projects', AuthService)
export class ProjectController extends BaseController<AuthService> {
  @Get()
  async list(req: FastifyRequest) {
    return { projects: await this.service.projects(this.user(req)) }
  }

  // A new project of one's own: nothing in an existing project changes.
  @Post('', { status: 201, scope: false })
  create(req: FastifyRequest) {
    return this.service.createProject(this.user(req), this.parse(projectBody, req.body).name)
  }

  @Put('/:project', { status: 204, scope: 'project:manage' })
  rename(req: ByProject) {
    return this.service.renameProject(this.user(req), req.params.project, this.parse(projectBody, req.body).name)
  }

  @Get('/:project/keys')
  async keys(req: ByProject) {
    return { keys: await this.service.keys(this.user(req), req.params.project) }
  }

  /** The new key's secret is in this answer only. */
  @Post('/:project/keys', { status: 201, scope: 'keys:manage' })
  createKey(req: ByProject) {
    const { name, scope } = this.parse(keyBody, req.body)
    return this.service.createKey(req.params.project, this.user(req), name, scope)
  }

  @Delete('/:project/keys/:key', { scope: 'keys:manage' })
  revokeKey(req: ByKey) {
    return this.service.revokeKey(this.user(req), req.params.project, req.params.key)
  }

  @Get('/:project/members')
  async members(req: ByProject) {
    return { members: await this.service.members(this.user(req), req.params.project) }
  }

  // Anyone may leave; removing someone else needs members:manage, which the service checks.
  @Delete('/:project/members/:member', { scope: false })
  removeMember(req: ByMember) {
    return this.service.removeMember(this.user(req), req.params.project, req.params.member)
  }

  @Put('/:project/members/:member', { status: 204, scope: 'members:manage' })
  setRole(req: ByMember) {
    return this.service.setRole(this.user(req), req.params.project, req.params.member, this.parse(roleBody, req.body).role)
  }

  @Get('/:project/invites')
  async invites(req: ByProject) {
    return { invites: await this.service.invites(this.user(req), req.params.project) }
  }

  /** The invitation's secret is in this answer only. */
  @Post('/:project/invites', { status: 201, scope: 'members:manage' })
  invite(req: ByProject) {
    const { email, role } = this.parse(inviteBody, req.body)
    return this.service.invite(this.user(req), req.params.project, email, role)
  }

  @Delete('/:project/invites/:invite', { scope: 'members:manage' })
  revokeInvite(req: ByInvite) {
    return this.service.revokeInvite(this.user(req), req.params.project, req.params.invite)
  }

  /** The project's roles, what each allows, and every scope there is. */
  @Get('/:project/roles')
  roles(req: ByProject) {
    return this.service.roles(this.user(req), req.params.project)
  }

  @Post('/:project/roles', { status: 201, scope: 'roles:manage' })
  createRole(req: ByProject) {
    return this.service.createRole(this.user(req), req.params.project, this.parse(roleDefBody, req.body))
  }

  @Put('/:project/roles/:role', { scope: 'roles:manage' })
  updateRole(req: ByRole) {
    return this.service.updateRole(this.user(req), req.params.project, req.params.role, this.parse(roleDefBody, req.body))
  }

  @Delete('/:project/roles/:role', { scope: 'roles:manage' })
  deleteRole(req: ByRole) {
    return this.service.deleteRole(this.user(req), req.params.project, req.params.role)
  }

  private user(req: FastifyRequest) {
    if (!req.user) throw fail(403, 'API keys cannot manage projects or keys; sign in to the console')
    return req.user
  }
}

/** Who the audit trail names for this request: these routes sit outside the API's own sign-in check. */
function actedAs(req: FastifyRequest, user: { id: string; email: string }) {
  req.user = user.id
  req.userEmail = user.email
}

/** Where to go in the console after signing in: a console page, never another site or the sign-in page. */
function consolePath(next: string | undefined) {
  return next && /^\/(?![/\\])[^\s]*$/.test(next) && !next.startsWith('/sign-in') ? next.slice(0, 500) : '/'
}

/** This server as the browser reached it. */
const originOf = (req: FastifyRequest) => `${req.protocol}://${req.host}`

/**
 * SAML's answer, posted by the browser from the identity provider's site: so mounted apart from the auth routes,
 * which refuse cross-site posts. The signed response is all it trusts; it carries no session and changes nothing
 * but a one-time handoff, which the browser then brings back to /v1/auth/sso/saml/finish.
 */
@Controller('/v1/auth/sso/saml', AuthService)
export class SamlAnswerController extends BaseController<AuthService> {
  @Post('', { bodyLimit: 1024 * 1024 })
  async answer(req: FastifyRequest, reply: FastifyReply) {
    const form = (req.body ?? {}) as Record<string, string | undefined>
    try {
      if (!form.SAMLResponse) throw Object.assign(new Error('no SAMLResponse in the request'), { statusCode: 400 })
      const handoff = await this.service.samlAnswer(form.SAMLResponse, form.RelayState ?? '', originOf(req), req.ip)
      return onward(reply, 200, `/v1/auth/sso/saml/finish?handoff=${handoff}`)
    } catch (err) {
      const e = err as Error & { statusCode?: number }
      return onward(reply, e.statusCode ?? 500, `/console/sign-in?sso_error=${encodeURIComponent(e.statusCode ? e.message : 'sign-in failed; try again')}`)
    }
  }
}

/** A page that sends the browser on to the console at once. */
function onward(reply: FastifyReply, status: number, to: string) {
  const href = to.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')
  return reply
    .code(status)
    .header('content-type', 'text/html; charset=utf-8')
    .header('content-security-policy', "default-src 'none'")
    .header('cache-control', 'no-store')
    .send(`<!doctype html><meta charset="utf-8"><meta http-equiv="refresh" content="0;url=${href}"><title>Signing in…</title><p><a href="${href}">Continue to Opklar</a></p>`)
}
