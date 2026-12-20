import { z } from 'zod'
import { Token } from '../../../shared/di.ts'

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

export const signupBody = z.strictObject({ name, email, password, project: name.optional() })
export const signinBody = z.strictObject({ email, password: z.string().min(1).max(256) })
export const passwordBody = z.strictObject({ current: z.string().min(1).max(256), next: password })
export const keyBody = z.strictObject({ name: name, scope: z.enum(['ingest', 'query']) })
export const projectBody = z.strictObject({ name })

export type User = { id: string; email: string; name: string; created_at: string }
/** kind self: Oriel's own telemetry, shared with the accounts the server chooses. */
export type Project = { id: string; name: string; created_at: string; kind?: 'self' }
export type KeyInfo = { id: string; name: string; scope: 'ingest' | 'query'; prefix: string; created_at: string; created_by: string }
