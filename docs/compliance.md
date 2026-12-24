# HIPAA and SOC 2 with Opklar

Opklar is open-source software that you run on your own infrastructure. This guide is for the people who
answer for that infrastructure: security engineers, compliance leads and auditors. It explains which
controls Opklar gives you, how they map to the HIPAA Security Rule and the SOC 2 Trust Services Criteria,
and what remains yours to do.

**Opklar is not "HIPAA compliant" or "SOC 2 certified", and no software can be.** HIPAA compliance belongs
to a covered entity or business associate and the way it runs its systems. A SOC 2 report is an auditor's
opinion about an organisation's controls over a period of time. Opklar is built to help you meet both: the
controls an auditor will ask about are in the product, and this guide shows where to find them and how to
turn them on.

- [Who is responsible for what](#who-is-responsible-for-what)
- [Setting up a server for regulated data](#setting-up-a-server-for-regulated-data)
- [HIPAA Security Rule: technical safeguards](#hipaa-security-rule-technical-safeguards)
- [SOC 2 Trust Services Criteria](#soc-2-trust-services-criteria)
- [The controls in detail](#the-controls-in-detail)
- [Known limits](#known-limits)
- [Evidence for an audit](#evidence-for-an-audit)

## Who is responsible for what

Opklar's maintainers never receive, store or process your data. There is no hosted Opklar and no telemetry
sent to the project, so the project is not a business associate and has no business associate agreement
(BAA) to sign. Where a BAA is needed, it is with whoever hosts the machines Opklar runs on, such as your
cloud provider.

| Area | Opklar provides | You provide |
| --- | --- | --- |
| Identity and access | Accounts, single sign-on, roles and permissions, API keys, two-factor sign-in, session limits | Deciding who gets access, and reviewing it |
| Audit | A record of every change, sign-in and refusal, and optionally every read | Reviewing it, and keeping it as long as your policy requires |
| Data lifecycle | Retention per kind of data, erasure of one person, masking with log pipelines | Choosing retention, handling requests, keeping identifiers out at the source |
| Encryption in transit | TLS to ClickHouse, Redis, Kafka and SMTP; HSTS and secure cookies | Certificates, and TLS at your load balancer or ingress |
| Encryption at rest | Works with encrypted disks and object storage | Encrypting the disks of ClickHouse, Redis and Kafka |
| Availability | Stateless services that run as several replicas | Backups, restore tests, capacity, monitoring of the hosts |
| Administrative and physical safeguards | Nothing: these are about your organisation | Risk analysis, policies, training, facility security, incident response |

## Setting up a server for regulated data

Do these before any regulated data arrives:

1. **Serve the console over HTTPS only.** Terminate TLS at your ingress or load balancer and keep
   `COOKIE_SECURE` at its default (`true`). The session cookie is then `__Host-`, `Secure`, `HttpOnly` and
   `SameSite=Strict`, and every response carries `Strict-Transport-Security`.
2. **Encrypt every connection inside the cluster:**
   - ClickHouse: an `https://` URL in `CLICKHOUSE_URL`.
   - Redis: a `rediss://` URL in `REDIS_URL`.
   - Kafka or Redpanda: `KAFKA_TLS=true`, plus `KAFKA_CA_FILE` for a private CA, and `KAFKA_SASL_MECHANISM`,
     `KAFKA_SASL_USERNAME` and `KAFKA_SASL_PASSWORD` for authentication. In the Helm chart these are the
     `kafka.tls`, `kafka.caFile` and `kafka.sasl.*` values.
   - SMTP: `smtps://`, or `smtp://` with STARTTLS.
3. **Encrypt data at rest.** Put ClickHouse, Redis and Kafka on encrypted volumes: your cloud's disk
   encryption, or LUKS. ClickHouse can also encrypt its own storage with a disk of type `encrypted`
   (AES-128 or AES-256 in CTR mode) layered over its local or S3 disk. If you
   move older data to object storage, turn on the bucket's server-side encryption.
4. **Sign in as the first account and open Settings → Security.** The first account owns the server, and
   only it can change these settings.
   - Turn on two-factor sign-in for your own account (Settings → Account), then turn on **Require it for
     everyone**.
   - Set **When left unused** (for example 15 or 30 minutes) and **At the latest** (for example 8 or 24
     hours).
   - Turn on **Record reads of data too** if your telemetry can hold protected health information.
5. **Optionally, sign in through your identity provider.** Set the `OIDC_*` settings (Helm: `oidc.*`) for
   Okta, Entra ID, Google Workspace, Keycloak or any OpenID Connect provider, or the `SAML_*` settings
   (Helm: `saml.*`) for a SAML 2.0 one; the `SAML_` forms of the settings below work the same. With `OIDC_ONLY=true`, only
   the server owner can still use a password, as the way in when the provider is down. With
   `OIDC_TRUST_MFA=true`, a sign-in through the provider counts as two-factor; turn it on only if the
   provider requires multi-factor authentication itself.
6. **Set retention** in Settings → Data retention to the shortest your purposes allow.
7. **Keep identifiers out of telemetry.** Send only what you need. Mask the rest before it is stored with log
   pipelines (Pipeline → Log pipelines): they can replace emails, tokens and card numbers in messages and
   attributes, remove fields, or drop records.
8. **Give people the least access they need.** Viewers read everything in a project and change nothing.
   Keep admins few. Use separate projects to keep data apart.
9. **Back up ClickHouse and Redis**, encrypt the backups, and test a restore (see
   [Availability](#availability-and-backups)).
10. **Keep the audit trail beyond Opklar.** Export it regularly, or ship it to a store that people with
   ClickHouse access cannot change (see [Known limits](#known-limits)).

## HIPAA Security Rule: technical safeguards

The technical safeguards of 45 CFR §164.312, and what answers each one. "Required" and "addressable" are
the rule's own terms. An addressable specification must be implemented where reasonable and appropriate,
or its alternative documented.

| Standard | Specification | How it is met |
| --- | --- | --- |
| §164.312(a)(1) Access control | Unique user identification (required) | Every person has their own account, identified by a unique email address. API keys are per project, named, and listed with who created them. |
| | Emergency access procedure (required) | Your procedure. Opklar supplies the means: the server owner and project admins always keep full access, and a password reset by email works when SMTP is configured. |
| | Automatic logoff (addressable) | Settings → Security: sign-out after a period unused (from 15 minutes) and a maximum session lifetime (up to 7 days). |
| | Encryption and decryption (addressable) | Encrypted volumes or ClickHouse encrypted disks, which you provide (step 3 above). |
| §164.312(b) Audit controls | (required) | The audit trail records every change, sign-in, failed sign-in and refused request, and optionally every read. Entries cannot be changed or deleted through Opklar. |
| §164.312(c)(1) Integrity | Mechanism to authenticate ePHI (addressable) | Telemetry cannot be edited through Opklar, only erased under the `people:erase` permission, and each erasure is audited. TLS protects data in transit; ClickHouse checksums every data part on disk. |
| §164.312(d) Person or entity authentication | (required) | Single sign-on through your identity provider, or passwords of at least 12 characters hashed with scrypt. Two-factor sign-in with an authenticator app, which the server can require. Lockouts after repeated failures. API keys are stored only as hashes. |
| §164.312(e)(1) Transmission security | Integrity controls; encryption (addressable) | HTTPS to the console and API, with HSTS. TLS to ClickHouse, Redis, Kafka and SMTP (step 2 above). |

Related rules that Opklar helps with:

- **Minimum necessary (§164.502(b)):** roles limit who may change what, projects separate data, log
  pipelines mask or drop fields before storage, and retention limits how long anything is kept.
- **Information system activity review (§164.308(a)(1)(ii)(D)):** the audit trail can be filtered by person,
  outcome and action, and exported as CSV for review.
- **Log-in monitoring (§164.308(a)(5)(ii)(C)):** failed sign-ins and refused requests are in the server-wide
  trail, which the server owner can read.

The administrative (§164.308) and physical (§164.310) safeguards are about your organisation and your
facilities: risk analysis, workforce training, contingency planning, facility access. Opklar cannot meet them
for you.

## SOC 2 Trust Services Criteria

How Opklar supports the 2017 Trust Services Criteria (revised 2022) that bear on a system like it. Your
auditor tests your controls; these are the parts Opklar supplies.

| Criterion | What it asks | What Opklar supplies |
| --- | --- | --- |
| CC6.1 | Logical access security over protected information | Accounts, single sign-on with your identity provider, project roles with named permissions, custom roles, API keys stored as hashes, two-factor sign-in |
| CC6.2 | Registering and authorising new users | Invitation by email to a single address, with a one-use link and a chosen role; sign-up closed or limited to the first account |
| CC6.3 | Changing and removing access | Role changes and member removal by admins; a person can end their own sessions; changes take effect at the next request |
| CC6.6 | Protection against threats from outside the system | Origin checks on every change (CSRF), a strict Content-Security-Policy on the console, rate limits on sign-in and sign-up, lockouts |
| CC6.7 | Restricting and protecting information in transmission | HTTPS with HSTS; TLS to every store and broker |
| CC7.2 | Monitoring for anomalies and security events | The audit trail; Opklar's own telemetry in the "Opklar (this server)" project; alert rules on any signal |
| CC7.3 and CC7.4 | Evaluating and responding to incidents | Alerts with severities, on-call schedules and escalation, acknowledgement, and who an incident affected |
| CC8.1 | Authorising and controlling changes | Your change process. Opklar's releases are versioned and published with their source; pin a version and upgrade deliberately. |
| A1.2 | Recovery infrastructure and backups | Stateless services in replicas; ClickHouse and Redis backups, which you run |
| C1.1 | Identifying and keeping confidential information | Projects separate data; roles limit who reads it |
| C1.2 | Disposing of confidential information | Retention applied by ClickHouse; erasure of one person's data |
| P4.2 and P4.3 | Retaining and disposing of personal information | Retention per kind of data; erasure that also removes the data from disk |
| P5.1 | Access to personal information by the people it describes | A person's timeline (Product → People) gathers everything about them for a subject access request |

## The controls in detail

### Accounts and sign-in

- **Passwords:** at least 12 characters. Common passwords, passwords with fewer than five different
  characters, and passwords containing the account's email name are refused. They are hashed with scrypt (N=2^16, r=8, p=1) and a random salt per password.
- **Lockouts:**
  - 5 failed sign-ins for an email address lock it for 15 minutes. The count is kept whether or not the
    address has an account, so a lockout says nothing about who is registered.
  - Each client address may try at most `SIGNINS_PER_MINUTE` sign-ins a minute (20 by default).
- **Two-factor sign-in:**
  - Time-based codes (RFC 6238) from any authenticator app. A code is accepted once only, allowing one
    30-second step either side for clock drift.
  - After the password, a five-minute challenge allows 5 wrong codes. An account allows 10 wrong codes per
    15 minutes, however many challenges are started.
  - Ten one-use recovery codes are shown once and stored only as hashes.
  - Turning two-factor sign-in off, or making new recovery codes, needs the password and a current code.
- **Sessions:**
  - Random 256-bit tokens, stored only as SHA-256 hashes, in a `__Host-` cookie that is `HttpOnly`,
    `Secure` and `SameSite=Strict`.
  - A new session is made at every sign-in, so a token planted beforehand is never upgraded.
  - Changing the password ends every other session; a password reset ends them all.
  - People can see where they are signed in and end any session.
- **Single sign-on:** OpenID Connect's authorization code flow with PKCE, a nonce, and a state value bound to
  the browser by a short-lived cookie, so nobody can sign someone else in to an account of their own.
  Opklar checks the ID token itself: its signature against the provider's published keys (RS256, PS256,
  ES256 and related; never unsigned or shared-secret tokens), its issuer, audience, expiry and nonce. The
  email address must be verified by the provider, or belong to a domain the server names. New accounts are
  made only for those domains (`OIDC_ALLOWED_DOMAINS`), in a set project and role, or in a project of
  their own; anyone else must be invited first. Sign-ins through the provider are in the audit trail.
- **SAML single sign-on:** requests by HTTP-Redirect, answers by HTTP-POST, checked by @node-saml/node-saml:
  every assertion must carry the provider's signature (by the configured certificate), answer a request this
  server made (each request answered once), name this server as its audience and destination, be within
  its validity window, and not have been seen before. The answer arrives from the provider's site, so it is
  checked there and the sign-in finishes on the next, same-site request, which must come from the browser
  that started it (the same short-lived cookie as above).
- **Automatic sign-out:** set by the server owner. The time a browser was last used is recorded to the
  nearest five minutes, so the idle limit applies within five minutes of its setting.

### Access control

- **Projects:** each project's data is kept apart. Every query is limited to the project it was asked for,
  and a person must be a member of a project to use it.
- **Roles:** viewers read everything in the project and change nothing. Editors also work with dashboards,
  alerts, SLOs, views, exceptions, service settings and source maps. Admins can do everything, including
  keys, members, roles, reading the audit trail and erasing a person. Projects can define their own roles
  from named permissions.
- **Server-wide settings** (retention, security, object storage) can be changed only by the server's owner,
  its first account, since they cover every project.
- **API keys:** ingest keys can only send telemetry. Query keys use the API on behalf of their project,
  including changes, so keep them private. Keys are shown once when created and stored only as SHA-256
  hashes. Revoking a key takes effect within 10 seconds on every service. An API key cannot read the audit
  trail.

### Audit trail

What is recorded:

- Every change through the API, including changes that were refused or failed.
- Every sign-in, failed sign-in, sign-up and sign-out.
- With **Record reads of data too** on, every read of data as well. Requests that are part of using the
  console, such as loading the signed-in account, are not counted as reads. Trying something without saving
  it is a read: the preview of an alert rule or a log pipeline, a rule's replay over past days, a stack trace
  mapped to source, and a dry run of a setup import. If it was refused, it is always recorded.

Each entry holds:

- the time;
- who acted: the user's id and email address, the API key's id, or "not signed in" with the address they
  tried;
- what was done: the method and route, and the ids in the path;
- the names of the fields the request set;
- the HTTP status and the outcome (allowed, refused, failed);
- the client's IP address and user agent.

What is never recorded: request bodies. Only field names are kept, so passwords, codes, keys and the data
itself stay out of the trail. A person's id is replaced by its SHA-256 hash in entries about people, such as
an erasure.

Where it is kept: entries are batched into the `audit_log` table in ClickHouse every two seconds and kept for
400 days. If ClickHouse cannot be reached, entries wait in memory (up to 50,000) and are retried.

Who reads it:

- Admins read their project's trail under Settings → Audit log, filtered by person, outcome and action, and
  can export it as CSV.
- The server owner also reads the server-wide trail: sign-ins and changes to server settings.

### Data lifecycle

- **Retention:** set per kind of data under Settings → Data retention:
  - traces, logs and exceptions: 15 days by default;
  - metrics: 30 days;
  - product events: kept until deleted, unless a limit is set.

  ClickHouse deletes older data in the background. Older data can instead move to an S3-compatible bucket
  first, and be deleted there when its time is up.
- **Session replay:** masking happens in the visitor's browser, before anything is sent, and `data-masking` on
  the script tag sets how much. Use `strict` for pages that show health or other personal data: all text, form
  fields and choices, images and media, custom attributes, query strings, ids in addresses, and error messages
  are hidden. `fields`, the default, hides form fields and choices only. `off` records what people type, except
  passwords, card numbers and similar fields, recognised by their type, autocomplete and name; do not use it
  where personal data is entered. Nothing inside an element with class `opklar-block` is recorded, and
  `data-mask` and `data-block` choose more by CSS selector. Strict still records host names, words in address
  paths, element ids and class names, clicks, and the user id given to `identify`: keep personal data out of
  those. The player shows what each recording hides. Recordings are kept 30 days, reading them is audited when reads are recorded, and erasing a
  person erases their recordings.
- **Masking before storage:** log pipelines run before a log is stored. They can replace pattern matches in
  the message and attributes, remove attributes, or drop the record.
- **Erasure of one person:** an admin, or a role given `people:erase`, can delete everything stored about a
  person. The id given is resolved to the person and every device id linked to them, and the erasure
  covers:
  - their product events and the links between their devices and their account;
  - the requests (spans) and logs tagged with `enduser.id` or `user.id`;
  - the exceptions they hit.

  Their rows disappear from queries at once. ClickHouse then rewrites the parts that held them, so the bytes
  leave the disk and object storage too. The API answers with what was removed. It is also available as
  `DELETE /v1/people/{id}` for scripted requests.

### Encryption

- **In transit:** see step 2 of the setup. The console and API also send `X-Content-Type-Options`,
  `X-Frame-Options: DENY`, `Referrer-Policy: no-referrer` and a strict Content-Security-Policy, and API
  responses are not cached.
- **At rest:** Opklar writes to ClickHouse, Redis and Kafka and relies on their storage being encrypted (see
  step 3 of the setup).

### Availability and backups

The ingestion API, stream worker and query API are stateless and run as several replicas. The state is in
three places:

- **ClickHouse:** telemetry, dashboards, alerts, SLOs, pipelines, source maps and the audit trail. Back it up
  with `BACKUP ... TO S3(...)` or clickhouse-backup, to an encrypted bucket.
- **Redis:** accounts, projects, members, roles, API keys, sessions and settings. Keep AOF or RDB
  persistence on and copy the snapshots. Losing Redis means signing everyone up again and issuing new keys.
- **Kafka or Redpanda:** telemetry in flight, held only until it is stored. Replication factor 3 is the
  chart's default.

Test a restore at least once a year, and record that you did.

## Known limits

These are what an auditor should hear from you before finding them.

- **Opklar does not encrypt data at rest itself.** It relies on encrypted volumes, ClickHouse encrypted disks
  and bucket encryption.
- **Authenticator secrets are stored unencrypted in Redis**, as are password hashes and session hashes.
  Anyone who can read Redis could make valid codes, but would still need the password to sign in. Restrict
  Redis to Opklar's services, require a password, and encrypt its disk.
- **The audit trail lives in the same ClickHouse as the telemetry.** Opklar cannot change or delete entries,
  but anyone with direct write access to ClickHouse can. Give that access to as few people as possible, and
  regularly copy the trail somewhere they cannot reach:
  - a scheduled CSV export;
  - a `SELECT` from the `audit_log` table into your SIEM;
  - a ClickHouse backup to a bucket with object lock.
- **The audit trail is kept for 400 days.** HIPAA requires its documentation to be kept for six years, and
  your policy may treat audit records the same way. Copy the trail out before entries age out.
- **Erasure works by identity, not by content:**
  - It finds a person through their user and device ids and the `enduser.id` and `user.id` attributes. An
    email address written inside a log message is not found that way; mask such values with a log pipeline
    before they are stored.
  - Telemetry sent about the person after the erasure is stored again, so stop the source first.
  - Ingestion failures kept for diagnosis (30 days) are not searched.
  - ClickHouse keeps the text of its last 100 finished mutations per table (`system.mutations`) and its query
    log, and both can contain the erased ids until they age out. Clear them, or shorten their retention, if
    that matters to you.
- **Without SCIM, removing someone from your identity provider only stops new sign-ins;** a session already
  open runs until it ends. Set `SCIM_TOKEN` and provisioning in your provider, so that deactivating someone
  there deactivates the Opklar account and ends its sessions at once; otherwise keep the session lifetime
  short and remove the account in Opklar too (Settings → Members, per project).
- **Sign-up should be closed on a regulated server.** Leave it at `first`, so only the first account signs
  itself up and everyone else is invited.

## Evidence for an audit

What to collect, and where it is:

| Evidence | Where |
| --- | --- |
| Who has access, and with which role | Settings → Members, per project |
| What each role allows | Settings → Roles and access |
| Two-factor sign-in required; sign-out limits | Settings → Security (screenshot, with the audit entry for the change) |
| Retention in force | Settings → Data retention; `SHOW CREATE TABLE` shows the TTL ClickHouse applies |
| Access reviews and activity reviews | Settings → Audit log, exported as CSV for the period |
| Failed sign-ins and refused requests | Settings → Audit log, outcome Refused (server-wide view for sign-ins) |
| Erasure requests carried out | Audit entries `DELETE /v1/people/:id`, with the person's id as a hash; compare with the hash of the id in the request |
| Encryption in transit | Your ingress configuration; the `https://`, `rediss://` and `KAFKA_TLS` settings |
| Encryption at rest | Your disk, ClickHouse and bucket configuration |
| Backups and restore tests | Your backup jobs and restore records |
| The version running | The image tag, or the release in the Helm chart |

Questions and corrections to this guide are welcome as GitHub issues. Report security problems privately,
through the repository's private vulnerability reporting.
