import type { Metadata } from 'next'
import Link from 'next/link'
import { GITHUB } from '@/components/chrome'
import { Site } from '@/components/site'

export const metadata: Metadata = {
  title: 'Security and compliance · Oriel',
  description:
    'Oriel is built to help you meet HIPAA and SOC 2 on your own servers: two-factor sign-in, automatic sign-out, an audit trail, least-privilege roles, retention, masking and erasure of one person’s data.',
}

const GUIDE = `${GITHUB}/blob/main/docs/compliance.md`

const CONTROLS: { k: string; title: string; text: string; refs: string[] }[] = [
  {
    k: 'sign-in',
    title: 'Single sign-on and two-factor',
    text: 'Sign in through Okta, Entra ID, Google Workspace or any OpenID Connect or SAML 2.0 provider. Or a password and a code from an authenticator app, which the server owner can require for everyone.',
    refs: ['HIPAA §164.312(d)', 'SOC 2 CC6.1'],
  },
  {
    k: 'sessions',
    title: 'Automatic sign-out',
    text: 'Sessions end after a period unused and after a maximum lifetime, both set by the server owner. People see every browser they are signed in on.',
    refs: ['HIPAA §164.312(a)(2)(iii)', 'SOC 2 CC6.1'],
  },
  {
    k: 'audit',
    title: 'Audit trail',
    text: 'Every change, sign-in, failed sign-in and refused request, and every read if you ask for it. Field names only, never request bodies. Nothing in Oriel can edit or delete it.',
    refs: ['HIPAA §164.312(b)', 'SOC 2 CC7.2'],
  },
  {
    k: 'access',
    title: 'Least privilege',
    text: 'Viewers, editors, admins and roles of your own, per project. API keys are scoped, shown once and stored as hashes.',
    refs: ['HIPAA §164.312(a)(1)', 'SOC 2 CC6.1–CC6.3'],
  },
  {
    k: 'erasure',
    title: 'Erase one person',
    text: 'Everything stored about someone, under every id linked to them, removed from queries at once and then from disk. The audit trail keeps only a hash of their id.',
    refs: ['SOC 2 C1.2, P4.3', 'GDPR Art. 17'],
  },
  {
    k: 'retention',
    title: 'Retention and disposal',
    text: 'How long each kind of data is kept, set once for the server and applied by ClickHouse. Older data can move to your own encrypted bucket first.',
    refs: ['SOC 2 C1.2, P4.2', 'HIPAA minimum necessary'],
  },
  {
    k: 'masking',
    title: 'Masking before storage',
    text: 'Log pipelines replace emails, tokens and card numbers, remove fields or drop records before anything is written.',
    refs: ['HIPAA §164.502(b)', 'SOC 2 C1.1'],
  },
  {
    k: 'transit',
    title: 'Encrypted in transit',
    text: 'HTTPS with HSTS and strict cookies for people; TLS to ClickHouse, Redis, Kafka and SMTP inside your network.',
    refs: ['HIPAA §164.312(e)(1)', 'SOC 2 CC6.7'],
  },
]

const TRAIL: [string, string, string, 'ok' | 'denied' | 'failed', string][] = [
  ['09:41:07', 'maya@clinic.example', 'Changed alerts › ack', 'ok', '10.0.4.12'],
  ['09:40:52', 'API key 3f9a1c0e7b2d', 'Created sourcemaps', 'ok', '10.0.7.31'],
  ['09:38:19', 'jon@clinic.example', 'Deleted people · sha256:de6e…', 'ok', '10.0.4.18'],
  ['09:31:44', 'unknown@example.net', 'Signed in', 'denied', '203.0.113.9'],
  ['09:30:02', 'li@clinic.example', 'Changed server › security', 'denied', '10.0.4.22'],
  ['09:12:36', 'maya@clinic.example', 'Signed in', 'ok', '10.0.4.12'],
]

const HIPAA: [string, string][] = [
  ['§164.312(a)(1) Access control', 'Personal accounts, project roles, automatic sign-out. Encryption at rest on your disks.'],
  ['§164.312(b) Audit controls', 'The audit trail, with reads recorded when you turn them on.'],
  ['§164.312(c)(1) Integrity', 'Telemetry is never edited through Oriel; erasure needs its own permission and is audited.'],
  ['§164.312(d) Authentication', 'scrypt-hashed passwords, lockouts, two-factor sign-in that can be required.'],
  ['§164.312(e)(1) Transmission security', 'HTTPS and HSTS outside; TLS to every store and broker inside.'],
]

const SOC2: [string, string][] = [
  ['CC6.1–CC6.3 Logical access', 'Accounts, invitations to one address, roles, removal, sessions you can end.'],
  ['CC6.6–CC6.7 Boundaries and transit', 'Origin checks on every change, a strict CSP, rate limits, TLS.'],
  ['CC7.2–CC7.4 Monitoring and incidents', 'Audit trail, alerts, on-call with escalation, who an incident affected.'],
  ['C1 Confidentiality', 'Projects keep data apart; retention and erasure dispose of it.'],
  ['P4–P5 Privacy', 'Retention, erasure, and one person’s full timeline for access requests.'],
]

export default function Security() {
  return (
    <Site>
      <section className="block page-top sec-hero">
        <div className="wrap">
          <div className="eyebrow">Security and compliance</div>
          <h1>
            Built to help you meet <em>HIPAA</em> and <em>SOC 2</em>.
          </h1>
          <p className="sec-lead">
            Oriel runs on your servers, so your telemetry never reaches anyone else. The controls an auditor asks about are in the product, ready to turn on.
          </p>
          <div className="sec-badges">
            <span>HIPAA-ready by design</span>
            <span>SOC 2-ready by design</span>
            <span>Self-hosted only</span>
          </div>
          <div className="sec-note">
            <b>What that means, plainly.</b>
            <p>
              No software is “HIPAA compliant” or “SOC 2 certified” on its own: those describe how an organisation runs its systems, and a SOC 2 report is an auditor’s opinion of one.
              Oriel gives you the technical controls and a guide that maps them to both. The Oriel project never sees your data, so there is no business associate agreement to sign with us.
            </p>
          </div>
        </div>
      </section>

      <section className="block">
        <div className="wrap">
          <div className="head reveal">
            <h2>The controls, built in.</h2>
            <p>Each one is a setting in the console or on by default, not a plan you pay more for. Every feature is MIT licensed.</p>
          </div>
          <div className="sec-grid">
            {CONTROLS.map((c) => (
              <article key={c.k} className="reveal">
                <span className="k">/ {c.k}</span>
                <h3>{c.title}</h3>
                <p>{c.text}</p>
                <div className="refs">
                  {c.refs.map((r) => (
                    <span key={r} className="tag">{r}</span>
                  ))}
                </div>
              </article>
            ))}
          </div>
        </div>
      </section>

      <section className="block">
        <div className="wrap sec-split">
          <div className="reveal">
            <div className="eyebrow">Audit trail</div>
            <h2 className="sec-h2">Who did what, when, from where.</h2>
            <p className="sec-p">
              Admins read their project’s trail and export it as CSV for access reviews. The server owner also sees every sign-in and every change to server settings.
            </p>
            <ul className="sec-list">
              <li>Kept for 400 days, written in batches every two seconds</li>
              <li>Field names only: passwords, keys and patient data stay out</li>
              <li>A person’s id kept as a hash in entries about them</li>
              <li>Readable only by people, never with an API key</li>
            </ul>
          </div>
          <div className="trail reveal" role="img" aria-label="An example of the audit log in the Oriel console">
            <div className="trail-bar">
              <span>Settings › Audit log</span>
              <span className="trail-export">Export CSV</span>
            </div>
            <div className="trail-head">
              <span>When</span>
              <span>Who</span>
              <span>What</span>
              <span>Outcome</span>
            </div>
            {TRAIL.map(([t, who, what, outcome, ip]) => (
              <div key={t} className="trail-row">
                <span className="mono">{t}</span>
                <span>{who}</span>
                <span>{what}</span>
                <span className={`out ${outcome}`}>
                  <i />
                  {outcome === 'ok' ? 'Allowed' : outcome === 'denied' ? 'Refused' : 'Failed'}
                  <small className="mono">{ip}</small>
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="block">
        <div className="wrap">
          <div className="head reveal">
            <h2>Mapped, line by line.</h2>
            <p>A summary. The compliance guide has every specification, the evidence to collect, and where to find it.</p>
          </div>
          <div className="sec-maps">
            <div className="reveal">
              <h3>HIPAA Security Rule <span>technical safeguards</span></h3>
              <dl>
                {HIPAA.map(([a, b]) => (
                  <div key={a}>
                    <dt>{a}</dt>
                    <dd>{b}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="reveal">
              <h3>SOC 2 <span>Trust Services Criteria</span></h3>
              <dl>
                {SOC2.map(([a, b]) => (
                  <div key={a}>
                    <dt>{a}</dt>
                    <dd>{b}</dd>
                  </div>
                ))}
              </dl>
            </div>
          </div>
        </div>
      </section>

      <section className="block">
        <div className="wrap">
          <div className="head reveal">
            <h2>Who does what.</h2>
            <p>Self-hosting puts the infrastructure in your hands. That is the point, and it comes with work only you can do.</p>
          </div>
          <div className="own">
            <div className="reveal">
              <span className="k">/ oriel gives you</span>
              <h3>The controls.</h3>
              <p>Accounts, single sign-on, roles and two-factor sign-in; session limits; the audit trail; retention, masking and erasure; TLS to every store; secure cookies, HSTS and a strict CSP.</p>
            </div>
            <div className="reveal">
              <span className="k">/ you bring</span>
              <h3>The infrastructure.</h3>
              <p>TLS at your ingress, encrypted disks and buckets, backups and restore tests, network rules, and access to ClickHouse and Redis kept to the few who need it.</p>
            </div>
            <div className="reveal">
              <span className="k">/ your organisation</span>
              <h3>The programme.</h3>
              <p>Risk analysis, policies, training, access reviews and incident response. And the auditor, if you want a SOC 2 report.</p>
            </div>
          </div>
        </div>
      </section>

      <section className="block">
        <div className="wrap sec-split">
          <div className="reveal">
            <div className="eyebrow">Known limits</div>
            <h2 className="sec-h2">What we would tell your auditor.</h2>
            <p className="sec-p">Better heard from us than found in an audit. The guide explains each one and what to do about it.</p>
          </div>
          <ul className="sec-limits reveal">
            <li><b>Encryption at rest is your disks’ job.</b> Oriel writes to ClickHouse, Redis and Kafka and relies on their volumes, or ClickHouse’s encrypted disks, to encrypt what they store.</li>
            <li><b>The audit trail lives in ClickHouse.</b> Oriel cannot change it, but someone with write access to the database can. Copy it somewhere they cannot reach, and keep it as long as your policy says.</li>
            <li><b>Erasure follows identity, not content.</b> It finds a person by their ids. An email address written inside a log line needs a masking pipeline before it is stored.</li>
            <li><b>Turn on SCIM provisioning.</b> Without it, removing someone from your identity provider stops their next sign-in but a session already open runs until it ends; with it, deactivating them there ends their Oriel sessions at once.</li>
          </ul>
        </div>
      </section>

      <section className="closing">
        <div className="wrap">
          <h2 className="reveal">Read the guide. Run it yourself.</h2>
          <p className="reveal">Setup steps for regulated data, every control mapped to HIPAA and SOC 2, and the evidence to collect for an audit.</p>
          <div className="ctas reveal">
            <a className="btn primary" href={GUIDE} rel="noopener">Read the compliance guide</a>
            <Link className="btn" href="/self-host">Self-host Oriel</Link>
          </div>
          <p className="fine sec-fine">
            Found a security problem? Report it privately through the repository’s vulnerability reporting, not in a public issue.
          </p>
        </div>
      </section>
    </Site>
  )
}
