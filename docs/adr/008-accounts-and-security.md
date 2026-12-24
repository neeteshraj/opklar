# 008: Accounts, sessions and API keys

**Status:** accepted.

## Context

The console signed in with a query API key pasted into the browser, and keys came only from an environment variable. People need their own accounts. Each account needs projects whose keys it creates and revokes, so that anyone running Oriel can connect their own systems to their own data.

## Decision

- **Accounts in Redis**, beside the API keys it already held.
  - Uniqueness of email addresses is an atomic `SET NX`.
  - Sessions expire through TTLs.
  - Redis runs with an append-only log.
  - Postgres would be the step for multi-node, highly available deployments. It is not worth a new dependency yet.
- **Passwords:**
  - Hashed with scrypt (N=65536, r=8, p=1), with a random salt each, and compared in constant time.
  - At least 12 characters and at most 256, so hashing cost stays bounded.
  - Common passwords, and passwords containing the email address, are refused.
- **Sign-in gives nothing away:**
  - A wrong password, an unknown email and a locked address get the same answer, in about the same time: a dummy hash is checked for unknown addresses.
  - Five failures lock an address for 15 minutes, whether or not it has an account.
  - Attempts per client address are limited (`SIGNINS_PER_MINUTE`, `SIGNUPS_PER_HOUR`).
- **Sessions:**
  - 32 random bytes in an HttpOnly, `SameSite=Strict` cookie. It is `Secure` and `__Host-` prefixed unless `COOKIE_SECURE=false` (plain-HTTP local development).
  - Only the token's SHA-256 is stored, with a 7-day TTL.
  - Sign-in always issues a new token, so there is no session fixation.
  - Sign-out deletes it on the server.
  - A password change ends every other session.
- **CSRF:** every request that changes something and carries the cookie must come from the console's own origin (or `TRUSTED_ORIGINS`). That includes sign-in, sign-up and sign-out, which prevents login CSRF. JSON bodies also rule out plain form posts.
- **Projects:** every query is scoped to one project. A session picks one with `x-oriel-project` and must be a member. A project you cannot see answers 404, so existence does not leak.
- **API keys:**
  - `oriel_ingest_…` keys only send; `oriel_query_…` keys only read.
  - Keys cannot manage projects or keys.
  - 24 random bytes, shown once; only the SHA-256 is stored.
  - Revoked keys stop working within 10 seconds, the services' key cache.
- **Sign-up:** `SIGNUP=first` by default (the chart's), which lets only the first person sign up. Also `open` and `closed`.
- **Invitations:**
  - A member invites by email address. The invitation is 32 random bytes, emailed (where the server can send mail) and shown once as a link to copy. Only its SHA-256 is stored, and it expires after 7 days.
  - It works once, and only for an account with that address, signed in or signing up. It opens sign-up for that address even when sign-up is closed.
  - The secret travels in the link's fragment (`#invite=`), which browsers never send to a server. It stays out of access logs and Referer headers, and the console removes it from the address bar at once.
  - An unknown, used, expired or someone else's invitation gets the same 404.
  - Members can remove members or leave. Removal takes effect on the next request. The last member cannot leave.
- **Roles and scopes:**
  - A scope is one thing a person may change, such as `dashboards:write`, `alerts:write`, `keys:manage` or `members:manage`. The list lives in `modules/auth/schema.ts`. Every member reads everything in their project.
  - A role is a named set of scopes, defined per project. Viewer (no scopes), editor (the data) and admin (everything) exist in every project. Projects can change what viewer and editor allow, and add roles of their own. Admin always allows everything, so a project can never lock itself out.
  - Each route that changes something declares its scope in its decorator (`@Post('', { scope: 'dashboards:write' })`). One request hook checks it against the person's role in the project the route acts on. A route that only asks, with a question too long for a GET, declares `reads: true` instead, and the audit trail treats it as a read. Startup fails if a route other than a GET declares neither a scope, `scope: false` nor `reads: true`, so a new route cannot forget it.
  - Invitations carry a role; one deleted before the invitation is used joins as viewer. Anyone may leave a project, and a project always keeps an admin. Members from before roles existed count as admins, which is what they could do then.
  - The console reads the scopes from the account and hides what would be refused. That is only for looks: the API decides.
- **Password reset:**
  - Offered only when the server can send email and has `ORIEL_PUBLIC_URL`. Links are built from that URL, never from a request's Host or Origin, so a forged request cannot make the email point elsewhere (reset poisoning).
  - Asking always gets the same 202, and the email goes out after the answer. Neither the reply nor its timing says whether an address has an account.
  - At most three emails an hour per address, counted for unknown addresses too, and the per-IP limit applies.
  - The token is 32 random bytes, stored as a hash, good for an hour and one use (`GETDEL`). Resetting ends every session and clears the lockout.
- **Email confirmation:**
  - Where the server can send email, a new account is sent a link to confirm its address. The token is 32 random bytes, stored as a hash, good for 2 days and one use, and built from `ORIEL_PUBLIC_URL` only.
  - The link works from any browser, signed in or not. Signing up from an invitation, or resetting the password, confirms the address too: the link reached that inbox.
  - Until confirmed, an account cannot invite people, so nobody can use the server to email strangers from an address they do not own. New links can be asked for three times an hour.
  - Where the server cannot send email, there is nothing to confirm and every account counts as confirmed.
- **Headers:** every API answer carries `nosniff`, `X-Frame-Options: DENY`, `no-store` and `no-referrer`, plus HSTS when cookies are Secure. The console's CSP allows only its own scripts.

`tests/security.test.ts` attacks all of this against the running stack.

## Consequences

- A fresh install shows only your own data: an empty project until you send telemetry with its key. The `demo` project and its fixed keys exist only for `make demo` and development.
- Every service caches valid keys for 10 seconds, to keep ingesting through a Redis blip. That is also how long a revoked key can still be used.
- Every member of a project has the same rights. Roles (viewer, admin) come when teams need them.
- Not yet: email verification and SSO.
