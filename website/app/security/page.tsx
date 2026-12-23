import type { Metadata } from 'next'
import Link from 'next/link'

import { Mark, NAME } from '@/components/brand'
import { GITHUB } from '@/components/links'
import { Icon, Lights, Points } from '@/components/mac'
import { Site, Top } from '@/components/site'

export const metadata: Metadata = {
  title: `Security and compliance · ${NAME}`,
  description: `Built to help you meet HIPAA and SOC 2 on your own servers: two-factor sign-in, automatic sign-out, an audit trail, roles, retention, masking and erasure.`,
}

const GUIDE = `${GITHUB}/blob/main/docs/compliance.md`

// The settings of the console under Security and Data retention, as someone with regulated data would have them.
const SETTINGS: [string, string, string | true][] = [
  ['Require two-factor sign-in', 'A code from an authenticator app, as well as the password', true],
  ['Record reads of data too', 'Every page and query that opens traces, logs, events or people', true],
  ['Sign out when left unused', 'A browser nobody has used for this long', '15 minutes'],
  ['Sign out at the latest', 'However much it is used', '8 hours'],
  ['Keep logs and traces for', 'Older ones are deleted, or moved to your own bucket first', '15 days'],
]

const CONTROLS: { icon: string; title: string; text: string; refs: string }[] = [
  { icon: 'identification-card', title: 'Single sign-on and two-factor', text: 'Okta, Entra ID, Google Workspace, or any OpenID Connect or SAML 2.0 provider. Or a password and a code, which you can require of everyone.', refs: 'HIPAA §164.312(d), SOC 2 CC6.1' },
  { icon: 'clock-countdown', title: 'Automatic sign-out', text: 'After a time unused, and at the latest after a time you set. People see every browser they are signed in on.', refs: 'HIPAA §164.312(a)(2)(iii), SOC 2 CC6.1' },
  { icon: 'list-magnifying-glass', title: 'Audit trail', text: 'Every change, sign-in and refused request, and every read if you ask for it. Nothing in the console can edit or delete it.', refs: 'HIPAA §164.312(b), SOC 2 CC7.2' },
  { icon: 'users-three', title: 'Least privilege', text: 'Viewers, editors, admins and roles of your own, for each project. API keys have a scope, are shown once and stored as hashes.', refs: 'HIPAA §164.312(a)(1), SOC 2 CC6.1 to CC6.3' },
  { icon: 'trash', title: 'Erase one person', text: 'Everything stored about someone, under every id linked to them: gone from queries at once, and then from disk.', refs: 'GDPR Art. 17, SOC 2 C1.2 and P4.3' },
  { icon: 'calendar-dots', title: 'Retention and disposal', text: 'How long traces, logs, exceptions, metrics and events are kept, set once for the server. Session replays go after 30 days. Older data can move to your own encrypted bucket first.', refs: 'HIPAA minimum necessary, SOC 2 C1.2 and P4.2' },
  { icon: 'eye-slash', title: 'Masking before storage', text: 'Log pipelines replace emails, tokens and card numbers, remove fields or drop records before anything is written.', refs: 'HIPAA §164.502(b), SOC 2 C1.1' },
  { icon: 'lock-simple', title: 'Encrypted in transit', text: 'HTTPS with HSTS and strict cookies for people. TLS to ClickHouse, Redis, Kafka and your mail server.', refs: 'HIPAA §164.312(e)(1), SOC 2 CC6.7' },
]

const TRAIL: [string, string, string, boolean][] = [
  ['09:41:07', 'maya@clinic.example', 'Acknowledged an alert', true],
  ['09:40:52', 'API key 3f9a1c0e', 'Uploaded source maps', true],
  ['09:38:19', 'jon@clinic.example', 'Erased a person', true],
  ['09:31:44', 'unknown@example.net', 'Tried to sign in', false],
  ['09:30:02', 'li@clinic.example', 'Tried to change the security settings', false],
  ['09:12:36', 'maya@clinic.example', 'Signed in', true],
]

const HIPAA: [string, string, string][] = [
  ['Access control', '§164.312(a)(1)', 'Personal accounts, project roles, automatic sign-out. Encryption at rest on your disks.'],
  ['Audit controls', '§164.312(b)', 'The audit trail, with reads recorded when you turn them on.'],
  ['Integrity', '§164.312(c)(1)', 'Telemetry is never edited through the console. Erasure needs its own permission and is audited.'],
  ['Authentication', '§164.312(d)', 'Passwords hashed with scrypt, lockouts, two-factor sign-in that can be required.'],
  ['Transmission security', '§164.312(e)(1)', 'HTTPS and HSTS outside. TLS to every store and broker inside.'],
]
const SOC2: [string, string, string][] = [
  ['Logical access', 'CC6.1 to CC6.3', 'Accounts, invitations to one address, roles, removal, sessions you can end.'],
  ['Boundaries and transit', 'CC6.6, CC6.7', 'Origin checks on every change, a strict CSP, rate limits, TLS.'],
  ['Monitoring and incidents', 'CC7.2 to CC7.4', 'Audit trail, alerts, on-call with escalation, who an incident affected.'],
  ['Confidentiality', 'C1', 'Projects keep data apart. Retention and erasure dispose of it.'],
  ['Privacy', 'P4, P5', 'Retention, erasure, and the full timeline of one person for access requests.'],
]

const WHO: [string, string][] = [
  ['The product', 'Accounts, single sign-on, roles and two-factor sign-in; session limits; the audit trail; retention, masking and erasure; TLS to every store; secure cookies, HSTS and a strict CSP.'],
  ['Whoever runs the server', 'HTTPS at your ingress, encrypted disks and buckets, backups and restore tests, network rules, and access to ClickHouse and Redis kept to the few who need it.'],
  ['Your organisation', 'Risk analysis, policies, training, access reviews and incident response. And the auditor, if you want a SOC 2 report.'],
]

const LIMITS: [string, string][] = [
  ['Encryption at rest is the job of your disks', 'What is collected goes to ClickHouse, Redis and Kafka, and relies on their volumes, or on the encrypted disks of ClickHouse, to be encrypted there.'],
  ['The audit trail lives in ClickHouse', 'The console cannot change it, but someone with write access to the database can. Copy it somewhere they cannot reach, and keep it as long as your policy says.'],
  ['The audit trail is kept for 400 days', 'HIPAA asks for six years of documentation. Export the trail, or copy it to a store of your own, before entries age out.'],
  ['Authenticator secrets are not encrypted in Redis', 'Someone who can read Redis could make valid codes, though they would still need the password. Let only this server reach Redis, give it a password and encrypt its disk.'],
  ['Erasure follows identity, not content', 'It finds a person by their ids. An email address written inside a log line needs a masking pipeline before it is stored.'],
  ['Turn on SCIM provisioning', 'Without it, removing someone from your identity provider stops their next sign-in, but a session already open runs until it ends. With it, their sessions end at once.'],
]

const Terms = ({ of }: { of: [string, string, string][] }) => (
  <dl className="group">{of.map(([t, ref, text]) => <div key={t}><dt>{t}<small>{ref}</small></dt><dd>{text}</dd></div>)}</dl>
)

export default function Security() {
  return (
    <Site>
      <Top title="Built to help you meet HIPAA and SOC 2.">
        It runs on your servers, so your data reaches nobody else. What an auditor asks about is in the product, ready to turn on.
      </Top>
      <section>
        <div className="wrap narrow">
          <div className="win settings" role="img" aria-label="An example: the security settings of the console">
            <div className="bar"><Lights /><b>Security</b></div>
            <div className="group">
              {SETTINGS.map(([name, what, value]) => (
                <p key={name}><span><b>{name}</b>{what}</span>{value === true ? <i className="switch" /> : <em>{value}</em>}</p>
              ))}
            </div>
          </div>
          <p className="after">
            No software is “HIPAA compliant” or “SOC 2 certified” on its own: those describe how an organisation runs its systems. {NAME} gives you the technical controls, and <a href={GUIDE} rel="noopener">a guide</a> that maps them to both. The project never sees your data, so there is no business associate agreement to sign with it.
          </p>
        </div>
      </section>

      <section className="controls">
        <div className="wrap">
          <h2 className="rise">The controls are built in</h2>
          <dl>
            {CONTROLS.map((c) => <div key={c.title} className="rise"><dt><Icon name={c.icon} />{c.title}</dt><dd>{c.text}<small>{c.refs.split(', ').map((r) => <span key={r}>{r}</span>)}</small></dd></div>)}
          </dl>
        </div>
      </section>

      <section className="split flip">
        <div className="wrap">
          <div className="say rise">
            <h2>See who did what</h2>
            <p>Admins read the trail of their project and export it for access reviews. The owner of the server also sees every sign-in and every change to its settings.</p>
            <Points of={['Kept for 400 days', 'Names of fields, never their values', 'Read by people, never with an API key']} />
          </div>
          <div className="win trail rise" role="img" aria-label="An example: the audit log of the console">
            <div className="bar"><Lights /><b>Audit log</b><span>Today</span></div>
            <div className="rows">
              {TRAIL.map(([at, who, what, ok]) => (
                <div key={at}><time>{at}</time><b>{who}</b><span>{what}</span><span className="named"><i className={ok ? 'lamp' : 'lamp red'} />{ok ? 'Allowed' : 'Refused'}</span></div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="maps">
        <div className="wrap">
          <h2 className="rise">How it maps to HIPAA and SOC 2</h2>
          <p className="rise">A summary. <a href={GUIDE} rel="noopener">The compliance guide</a> has every specification, the evidence to collect, and where to find it.</p>
          <div className="two">
            <div className="rise"><h3>HIPAA Security Rule</h3><Terms of={HIPAA} /></div>
            <div className="rise"><h3>SOC 2 Trust Services Criteria</h3><Terms of={SOC2} /></div>
          </div>
        </div>
      </section>

      <section className="truths">
        <div className="wrap">
          <h2 className="rise">Who is responsible for what</h2>
          <div className="three rise">{WHO.map(([who, what]) => <div key={who}><h3>{who}</h3><p>{what}</p></div>)}</div>
        </div>
      </section>

      <section className="ask">
        <div className="wrap">
          <div className="rise">
            <h2>What we would tell your auditor</h2>
            <p>Better heard from us than found in an audit. The guide lists them all.</p>
          </div>
          <dl className="group rise">{LIMITS.map(([t, text]) => <div key={t}><dt>{t}</dt><dd>{text}</dd></div>)}</dl>
        </div>
      </section>

      <section className="end">
        <div className="wrap rise">
          <Mark size={72} />
          <h2>See it with your own data.</h2>
          <div className="ctas">
            <Link className="btn primary" href="/self-host">Get started</Link>
            <a className="btn" href={GUIDE} rel="noopener">Compliance guide</a>
          </div>
          <p className="fine">Found a security problem? Report it privately through the vulnerability reporting of the repository, not in a public issue.</p>
        </div>
      </section>
    </Site>
  )
}
