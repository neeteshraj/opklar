import type { Metadata } from 'next'
import Link from 'next/link'

import { Mark, NAME } from '@/components/brand'
import { GITHUB } from '@/components/links'
import { Site, Top } from '@/components/site'
import { Terminal } from '@/components/terminal'

export const metadata: Metadata = {
  title: `Get started · ${NAME}`,
  description: `Install ${NAME} on your own server with one Docker script, or on Kubernetes with the Helm chart. MIT licensed, no hosted version, and it never phones home.`,
}

const STEPS: [string, React.ReactNode][] = [
  ['Install it', 'The script checks Docker and the ports, makes the secrets, starts everything and prints the address of your console. Run it again in the same folder to upgrade: your settings and data stay.'],
  ['Make your account', <>The first account owns the server, and everyone after it is invited. To open the console from other machines, <Link href="/docs/install#https">put HTTPS in front</Link>.</>],
  ['Point your apps at it', 'Set the address and the key of your project. The console shows the exact lines for 28 languages and tools.'],
]

const TRUE: [string, string][] = [
  ['MIT licensed', 'Every feature is in the repository under the MIT licence. There is no paid edition and nothing held back. The databases it installs keep their own licences.'],
  ['Only on your servers', 'There is no cloud of ours and no hosted plan. You run it on a laptop, a machine or your cluster.'],
  ['It never phones home', 'No usage data, no crash reports, no licence check. What you collect goes to your database and stays there.'],
]

export default function SelfHost() {
  return (
    <Site>
      <Top title="Install it on your own server.">
        One script on any machine with Docker and about 6&nbsp;GB of memory. Or a Helm chart, for the Kafka, ClickHouse and Redis you already run.
      </Top>
      <section>
        <div className="wrap narrow">
          <Terminal />
          <ol className="numbered">{STEPS.map(([t, text]) => <li key={t}><h2>{t}</h2><p>{text}</p></li>)}</ol>
        </div>
      </section>
      <section className="truths">
        <div className="wrap">
          <h2 className="rise">Yours to run</h2>
          <div className="three rise">{TRUE.map(([t, text]) => <div key={t}><h3>{t}</h3><p>{text}</p></div>)}</div>
        </div>
      </section>
      <section className="end">
        <div className="wrap rise">
          <Mark size={72} />
          <h2>Need a hand?</h2>
          <div className="ctas">
            <Link className="btn primary" href="/docs">Documentation</Link>
            <a className="btn" href={`${GITHUB}/issues`} rel="noopener">Ask on GitHub</a>
          </div>
        </div>
      </section>
    </Site>
  )
}
