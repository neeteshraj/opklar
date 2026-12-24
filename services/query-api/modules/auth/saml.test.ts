// SAML single sign-on end to end: the real AuthService and @node-saml/node-saml against responses signed here the
// way an identity provider signs them (xml-crypto, an openssl-made certificate), with an in-memory store.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inflateRawSync } from 'node:zlib'
import { before, test } from 'node:test'
import { SignedXml } from 'xml-crypto'
import type { AuthConfig, SsoConfig } from './schema.ts'
import { AuthService } from './service.ts'

const ORIGIN = 'https://opklar.example'
const SP = `${ORIGIN}/v1/auth/sso/saml/metadata`
const ACS = `${ORIGIN}/v1/auth/sso/saml`
const IDP = 'https://idp.example/saml'

const keys = (name: string) => {
  const dir = mkdtempSync(join(tmpdir(), 'opklar-saml-'))
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '2', '-subj', `/CN=${name}`], { stdio: 'ignore' })
  const pair = { key: readFileSync(join(dir, 'k.pem'), 'utf8'), cert: readFileSync(join(dir, 'c.pem'), 'utf8') }
  rmSync(dir, { recursive: true })
  return pair
}
let idp: { key: string; cert: string }
let stranger: { key: string; cert: string }
before(() => {
  idp = keys('idp')
  stranger = keys('stranger')
})

function memoryRepo() {
  const kv = new Map<string, string>()
  const users = new Map<string, Record<string, string>>()
  const emails = new Map<string, string>()
  const projects = new Map<string, { project: Record<string, string>; members: Map<string, string> }>()
  return {
    users,
    projects,
    hit: async () => 1,
    createLink: async (kind: string, digest: string, value: string) => void kv.set(`${kind}:${digest}`, value),
    takeLink: async (kind: string, digest: string) => {
      const v = kv.get(`${kind}:${digest}`) ?? null
      kv.delete(`${kind}:${digest}`)
      return v
    },
    samlCache: () => ({
      saveAsync: async (k: string, value: string) => {
        kv.set(`saml:${k}`, value)
        return { value, createdAt: Date.now() }
      },
      getAsync: async (k: string) => kv.get(`saml:${k}`) ?? null,
      removeAsync: async (k: string | null) => {
        const v = k ? (kv.get(`saml:${k}`) ?? null) : null
        if (k) kv.delete(`saml:${k}`)
        return v
      },
      consumeAsync: async (k: string) => {
        const v = kv.get(`saml:${k}`) ?? null
        kv.delete(`saml:${k}`)
        return v
      },
      saveIfAbsentAsync: async (k: string, value: string) => {
        if (kv.has(`saml:${k}`)) return false
        kv.set(`saml:${k}`, value)
        return true
      },
    }),
    userIdByEmail: async (email: string) => emails.get(email) ?? null,
    claimEmail: async (email: string, id: string) => {
      if (emails.has(email)) return false
      emails.set(email, id)
      return true
    },
    createUser: async (user: Record<string, string>, password: string) => void users.set(user.id!, { ...user, password }),
    user: async (id: string) => users.get(id) ?? null,
    project: async (id: string) => projects.get(id)?.project ?? null,
    createProject: async (project: Record<string, string>, owner: string) => void projects.set(project.id!, { project, members: new Map([[owner, 'admin']]) }),
    joinProject: async (project: Record<string, string>, userId: string, role: string) => void projects.get(project.id!)!.members.set(userId, role),
    createSession: async () => {},
  }
}

let repo: ReturnType<typeof memoryRepo>
const sso = (over: Partial<SsoConfig> = {}): SsoConfig => ({
  name: 'Acme SAML',
  saml: { entryPoint: `${IDP}/sso`, idpCert: idp.cert, idpIssuer: IDP },
  issuer: '',
  clientId: '',
  clientSecret: '',
  domains: ['acme.example'],
  project: 'p1',
  role: 'editor',
  trustMfa: false,
  only: false,
  ...over,
})
const service = (over: Partial<SsoConfig> = {}) => {
  const config: AuthConfig = { signup: 'first', secureCookies: true, ingestUrl: '', grpcUrl: '', trustedOrigins: [], limits: { signupsPerHour: 10, signinsPerMinute: 20 }, sso: sso(over) }
  return new AuthService(repo as never, config, {} as never)
}

/** A response as the identity provider would post it: the assertion signed, for the given request. */
function response(o: { inResponseTo?: string; email?: string; audience?: string; signer?: { key: string; cert: string }; tamper?: (xml: string) => string }) {
  const now = new Date()
  const at = (ms: number) => new Date(now.getTime() + ms).toISOString()
  const irt = o.inResponseTo ? ` InResponseTo="${o.inResponseTo}"` : ''
  const id = `_a${randomBytes(8).toString('hex')}`
  const xml =
    `<samlp:Response xmlns:samlp="urn:oasis:names:tc:SAML:2.0:protocol" xmlns:saml="urn:oasis:names:tc:SAML:2.0:assertion" ID="_r${randomBytes(8).toString('hex')}" Version="2.0" IssueInstant="${at(0)}" Destination="${ACS}"${irt}>` +
    `<saml:Issuer>${IDP}</saml:Issuer><samlp:Status><samlp:StatusCode Value="urn:oasis:names:tc:SAML:2.0:status:Success"/></samlp:Status>` +
    `<saml:Assertion ID="${id}" Version="2.0" IssueInstant="${at(0)}"><saml:Issuer>${IDP}</saml:Issuer>` +
    `<saml:Subject><saml:NameID Format="urn:oasis:names:tc:SAML:1.1:nameid-format:emailAddress">${o.email ?? 'bo@acme.example'}</saml:NameID>` +
    `<saml:SubjectConfirmation Method="urn:oasis:names:tc:SAML:2.0:cm:bearer"><saml:SubjectConfirmationData${irt} NotOnOrAfter="${at(300_000)}" Recipient="${ACS}"/></saml:SubjectConfirmation></saml:Subject>` +
    `<saml:Conditions NotBefore="${at(-60_000)}" NotOnOrAfter="${at(300_000)}"><saml:AudienceRestriction><saml:Audience>${o.audience ?? SP}</saml:Audience></saml:AudienceRestriction></saml:Conditions>` +
    `<saml:AuthnStatement AuthnInstant="${at(0)}" SessionIndex="_s1"><saml:AuthnContext><saml:AuthnContextClassRef>urn:oasis:names:tc:SAML:2.0:ac:classes:Password</saml:AuthnContextClassRef></saml:AuthnContext></saml:AuthnStatement>` +
    `<saml:AttributeStatement><saml:Attribute Name="displayName"><saml:AttributeValue>Bo Lind</saml:AttributeValue></saml:Attribute></saml:AttributeStatement>` +
    `</saml:Assertion></samlp:Response>`
  const signer = o.signer ?? idp
  const sig = new SignedXml({ privateKey: signer.key, publicCert: signer.cert, signatureAlgorithm: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256', canonicalizationAlgorithm: 'http://www.w3.org/2001/10/xml-exc-c14n#' })
  sig.addReference({ xpath: "//*[local-name(.)='Assertion']", digestAlgorithm: 'http://www.w3.org/2001/04/xmlenc#sha256', transforms: ['http://www.w3.org/2000/09/xmldsig#enveloped-signature', 'http://www.w3.org/2001/10/xml-exc-c14n#'] })
  sig.computeSignature(xml, { location: { reference: "//*[local-name(.)='Assertion']/*[local-name(.)='Issuer']", action: 'after' } })
  return Buffer.from((o.tamper ?? ((x) => x))(sig.getSignedXml())).toString('base64')
}

/** Start: where the browser goes, the request's id, and the RelayState and binding the browser keeps. */
async function start(s: AuthService, next = '/') {
  const { url, binding } = await s.ssoStart(next, '', ORIGIN)
  const u = new URL(url)
  const request = inflateRawSync(Buffer.from(u.searchParams.get('SAMLRequest')!, 'base64')).toString()
  return { url: u, request, id: /ID="([^"]+)"/.exec(request)![1]!, state: u.searchParams.get('RelayState')!, binding }
}

test('a SAML sign-in: request to the provider, signed answer, account made in the configured project', async () => {
  repo = memoryRepo()
  repo.projects.set('p1', { project: { id: 'p1', name: 'Clinic' }, members: new Map() })
  const s = service()
  const f = await start(s, '/traces')
  assert.equal(f.url.origin + f.url.pathname, `${IDP}/sso`)
  assert.match(f.request, new RegExp(`AssertionConsumerServiceURL="${ACS}"`))
  assert.match(f.request, new RegExp(`<saml:Issuer[^>]*>${SP}</saml:Issuer>`))
  const handoff = await s.samlAnswer(response({ inResponseTo: f.id }), f.state, ORIGIN, '127.0.0.1')
  const done = await s.samlFinish(handoff, f.binding)
  assert.equal(done.user.email, 'bo@acme.example')
  assert.equal(done.user.name, 'Bo Lind')
  assert.equal(done.next, '/traces')
  assert.equal(repo.projects.get('p1')?.members.get(done.user.id), 'editor')
  // The handoff is used up.
  await assert.rejects(s.samlFinish(handoff, f.binding), /expired or was already used/)
})

test('SAML refusals: replays, tampering, a stranger’s key, the wrong audience, unsolicited answers, another browser', async () => {
  repo = memoryRepo()
  repo.projects.set('p1', { project: { id: 'p1', name: 'Clinic' }, members: new Map() })
  const s = service()
  const answer = (b64: string, state: string) => s.samlAnswer(b64, state, ORIGIN, '127.0.0.1')

  const f = await start(s)
  const good = response({ inResponseTo: f.id })
  await answer(good, f.state)
  await assert.rejects(answer(good, f.state), /InResponseTo is not valid/)

  const g = await start(s)
  await assert.rejects(answer(response({ inResponseTo: g.id, tamper: (x) => x.replace('bo@acme.example', 'own@acme.example') }), g.state), /Invalid signature/)
  await assert.rejects(answer(response({ inResponseTo: g.id, signer: stranger }), g.state), /Invalid signature/)
  await assert.rejects(answer(response({ inResponseTo: g.id, audience: 'https://elsewhere.example' }), g.state), /audience mismatch/)
  await assert.rejects(answer(response({}), g.state), /InResponseTo is missing/)
  await assert.rejects(answer('not base64 xml at all', g.state), /Not a valid XML document/)

  const h = await start(s)
  const handoff = await answer(response({ inResponseTo: h.id }), h.state)
  await assert.rejects(s.samlFinish(handoff, 'someone-else'), /another browser/)

  const i = await start(s)
  await assert.rejects(s.samlFinish(await answer(response({ inResponseTo: i.id, email: 'eve@elsewhere.example' }), i.state), i.binding), /ask an admin to invite you/)
})

test('SAML metadata describes this server for the provider', () => {
  repo = memoryRepo()
  const xml = service().samlMetadata(ORIGIN)
  assert.match(xml, new RegExp(`entityID="${SP}"`))
  assert.match(xml, new RegExp(`Location="${ACS}"`))
  assert.match(xml, /urn:oasis:names:tc:SAML:2.0:bindings:HTTP-POST/)
})
