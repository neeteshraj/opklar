import { z } from 'zod'
import { Token } from '../../../shared/di.ts'
import type { SamlSettings } from './saml.ts'

export type AuthConfig = {
  /** open: anyone may sign up. first: only while no account exists (then invite-only). closed: never. */
  signup: 'open' | 'first' | 'closed'
  /** Mark the session cookie Secure (and __Host-). On whenever the console is served over HTTPS. */
  secureCookies: boolean
  /** Where clients send telemetry, shown to people setting up a project. */
  ingestUrl: string
  grpcUrl: string
  /** Origins allowed to make cookie-authenticated changes, besides this server's own. */
  trustedOrigins: string[]
  /** The project Oriel's own telemetry goes to, and who sees it: the first account, or every account. */
  selfProject?: { id: string; access: 'first' | 'all' }
  /** Per client address: sign-ups an hour, sign-in attempts a minute. */
  limits: { signupsPerHour: number; signinsPerMinute: number }
  /** Single sign-on with an OpenID Connect provider (OIDC_* settings) or a SAML one (SAML_* settings), when configured. */
  sso?: SsoConfig
  /** SCIM 2.0 provisioning from the identity provider, when SCIM_TOKEN is set: its bearer token, and where new accounts join. */
  scim?: { token: string; project?: string; role: 'viewer' | 'editor' | 'admin'; groups?: Record<string, { project: string; role: 'viewer' | 'editor' | 'admin' }[]> }
}

export type SsoConfig = {
  /** What the sign-in button says: "Continue with <name>". */
  name: string
  /** Set for a SAML provider; the OpenID Connect fields below are then unused. */
  saml?: SamlSettings
  issuer: string
  clientId: string
  clientSecret: string
  /** Where the provider sends people back; by default this server's /v1/auth/sso/callback. */
  redirectUrl?: string
  /** Email domains whose people get an account on first sign-in. Others must be invited first. */
  domains: string[]
  /** Where new accounts join, and as what; without it, each gets a project of their own. */
  project?: string
  role: 'viewer' | 'editor' | 'admin'
  /** Count a sign-in through the provider as two-factor, for servers that require it. */
  trustMfa: boolean
  /** Turn off password sign-in for everyone but the server's owner (who keeps it, for when the provider is down). */
  only: boolean
}
export const AUTH_CONFIG = new Token<AuthConfig>('auth settings')

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254)
  .pipe(z.email('must be an email address'))
// Long passphrases beat complex short ones; a ceiling keeps hashing cost bounded.
const password = z.string().min(12, 'must be at least 12 characters').max(256)
const name = z.string().trim().min(1).max(100)

// An invitation's secret, from the link someone was sent.
const invite = z.string().regex(/^[A-Za-z0-9_-]{40,64}$/, 'not an invitation')
export const signupBody = z.strictObject({ name, email, password, project: name.optional(), invite: invite.optional() })
/**
 * What a role can allow, beyond reading (every member reads everything in a project). Routes name the scope
 * they need; roles are named sets of these, defined per project.
 */
export const SCOPES = {
  'dashboards:write': 'Create, change and delete dashboards',
  'alerts:write': 'Create, change, silence and delete alert rules',
  'slos:write': 'Create, change and delete SLOs',
  'views:write': 'Save and delete shared views',
  'sourcemaps:write': 'Upload and delete source maps',
  'pipelines:write': 'Create, change and delete log pipelines, which change or drop logs before they are stored',
  'services:configure': 'Set a service\'s Apdex threshold and key operations, and record its deploys',
  'exceptions:triage': 'Resolve, ignore and reopen exceptions',
  'keys:manage': 'Create and revoke API keys',
  'members:manage': 'Invite and remove members, and change their roles',
  'roles:manage': 'Create roles and change what they allow',
  'project:manage': 'Rename the project',
  'audit:read': 'Read the audit trail: who did what in the project, and when',
  'people:erase': 'Erase everything stored about one person (a right-to-erasure request)',
} as const
export type Scope = keyof typeof SCOPES
export const ALL_SCOPES = Object.keys(SCOPES) as Scope[]

/** A role: a named set of scopes. Built-in ones exist in every project; admin always has every scope. */
export type RoleDef = { id: string; name: string; description: string; scopes: Scope[]; builtin?: boolean }
export const BUILTIN_ROLES: RoleDef[] = [
  { id: 'viewer', name: 'Viewer', description: 'Sees everything; changes nothing', scopes: [], builtin: true },
  { id: 'editor', name: 'Editor', description: 'Works with the data: dashboards, alerts, SLOs, views, exceptions and service settings', scopes: ['dashboards:write', 'alerts:write', 'slos:write', 'views:write', 'exceptions:triage', 'services:configure', 'sourcemaps:write'], builtin: true },
  { id: 'admin', name: 'Admin', description: 'Everything, including keys, members and roles', scopes: ALL_SCOPES, builtin: true },
]
/** A role's id: a built-in name, or r_ and random hex for one a project made. */
export type Role = string
const role = z.string().regex(/^[a-z0-9_]{1,40}$/, 'not a role')
export const inviteBody = z.strictObject({ email, role: role.default('editor') })
export const roleBody = z.strictObject({ role })
export const roleDefBody = z.strictObject({
  name,
  description: z.string().trim().max(200).default(''),
  scopes: z.array(z.enum(ALL_SCOPES as [Scope, ...Scope[]])).max(ALL_SCOPES.length),
})
export const acceptBody = z.strictObject({ invite })
export const forgotBody = z.strictObject({ email })
const emailed = z.string().regex(/^[A-Za-z0-9_-]{43}$/, 'not a link this server sent')
export const resetBody = z.strictObject({ token: emailed, password })
export const verifyBody = z.strictObject({ token: emailed })
export const signinBody = z.strictObject({ email, password: z.string().min(1).max(256) })
// A code from an authenticator app (6 digits) or a recovery code (xxxxx-xxxxx).
const code = z.string().trim().min(6).max(16)
export const challengeBody = z.strictObject({ challenge: z.string().regex(/^[A-Za-z0-9_-]{40,64}$/), code })
export const codeBody = z.strictObject({ code })
export const confirmBody = z.strictObject({ password: z.string().min(1).max(256), code: code.optional() })
export const passwordBody = z.strictObject({ current: z.string().min(1).max(256), next: password })
export const keyBody = z.strictObject({ name: name, scope: z.enum(['ingest', 'query']) })
export const projectBody = z.strictObject({ name })

/** verified: the address is confirmed, or this server cannot send email so nothing can be confirmed. */
/** A person. `avatar` is the version of their picture, when they have one: it changes with each upload. */
/** deactivated: by the identity provider, through SCIM; shown in member lists. */
export type User = { id: string; email: string; name: string; created_at: string; verified?: boolean; title?: string; avatar?: string; two_factor?: boolean; deactivated?: boolean }
/** kind self: Oriel's own telemetry, shared with the accounts the server chooses. */
export type Project = { id: string; name: string; created_at: string; kind?: 'self'; role?: Role; scopes?: Scope[] }
/** An invitation to join a project, for one email address. */
export type Invite = { project: string; email: string; invited_by: string; created_at: string; role?: Role }
export type KeyInfo = { id: string; name: string; scope: 'ingest' | 'query'; prefix: string; created_at: string; created_by: string }

const zoneExists = (zone: string) => {
  try {
    new Intl.DateTimeFormat('en', { timeZone: zone })
    return true
  } catch {
    return false
  }
}

/**
 * One person's console settings, the same in every browser they sign in from. Every field is optional:
 * a missing one means the console's default. In an update, null clears a field.
 */
export const preferenceFields = {
  theme: z.enum(['system', 'dark', 'light']),
  // An IANA zone such as Europe/Berlin; absent means the browser's own.
  timezone: z.string().max(64).refine(zoneExists, 'not a time zone'),
  clock: z.enum(['24h', '12h']),
  // The time range a page opens with when its link names none.
  range: z.enum(['5m', '15m', '1h', '6h', '24h', '7d', '30d', '90d', '1y']),
  // The page / opens: a console path such as /services or /dashboards/abc.
  home: z.string().max(160).regex(/^\/[A-Za-z0-9/_-]*$/, 'a console path such as /services'),
  wrap_logs: z.boolean(),
  density: z.enum(['comfortable', 'compact']),
  // The console's main colour, in both themes.
  accent: z.enum(['violet', 'blue', 'teal', 'green', 'amber', 'rose']),
  // The whole interface, scaled: 90 to 125 per cent.
  scale: z.enum(['90', '100', '110', '125']),
  // Animations and transitions: the system's choice, or as few as possible.
  motion: z.enum(['system', 'reduce']),
  // Times in tables and lists: "3m ago", or the clock time.
  times: z.enum(['relative', 'exact']),
  // Pages start each browser session live, refreshing this often (seconds).
  live: z.union([z.literal(5), z.literal(10), z.literal(30), z.literal(60)]),
  // The getting-started journey: what the person wants to watch and moves from, where they got to, and
  // whether they put the setup checklist away.
  watch: z.array(z.enum(['services', 'logs', 'infrastructure', 'product'])).max(4),
  coming_from: z.enum(['datadog', 'new-relic', 'grafana', 'elastic', 'signoz', 'cloudwatch', 'honeycomb', 'other', 'none']),
  onboarded: z.boolean(),
  checklist_hidden: z.boolean(),
}
export const preferencesSchema = z.strictObject(preferenceFields).partial()
export type Preferences = z.infer<typeof preferencesSchema>
export const preferencesBody = z.strictObject(
  Object.fromEntries(Object.entries(preferenceFields).map(([k, v]) => [k, v.nullable().optional()])) as {
    [K in keyof typeof preferenceFields]: z.ZodOptional<z.ZodNullable<(typeof preferenceFields)[K]>>
  },
)

/** The signed-in person's own details. */
export const profileBody = z.strictObject({ name, title: z.string().trim().max(80).default('') })
/** A picture, as the console makes it: a small square image, already resized. */
export const avatarBody = z.strictObject({
  image: z
    .string()
    .max(400_000, 'the picture is too large: at most about 300 KB')
    .regex(/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+=*$/, 'a PNG, JPEG or WebP image'),
})
