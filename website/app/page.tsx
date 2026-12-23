import Link from 'next/link'

import { NAME } from '@/components/brand'
import { Follow } from '@/components/follow'
import { GITHUB } from '@/components/links'
import { Icon, Points } from '@/components/mac'
import { End, Site } from '@/components/site'
import { Terminal } from '@/components/terminal'
import { Why } from '@/components/why'
import { Widgets } from '@/components/widgets'
import { You } from '@/components/you'

// Go and .NET write their names in their logos.
const LOGOS: [string, string][] = [
  ['opentelemetry', 'OpenTelemetry'], ['prometheus', 'Prometheus'], ['kubernetes', 'Kubernetes'], ['docker', 'Docker'], ['fluentbit', 'Fluent Bit'], ['logstash', 'Logstash'],
  ['nodedotjs', 'Node.js'], ['python', 'Python'], ['go', 'Go'], ['openjdk', 'Java'], ['dotnet', '.NET'], ['react', 'React'],
]

const QUESTIONS: [string, string][] = [
  ['What does it cost?', 'Nothing. Every feature is in the repository under the MIT licence. You pay for the machines you run it on.'],
  ['Is there a hosted version?', 'No. You run it on your own servers, and what it collects stays there.'],
  ['Do I have to change my code?', 'Not if it speaks OpenTelemetry already: point it at your server and add a key. Prometheus, Logstash and Fluent Bit send to it as they are.'],
  ['I use Datadog or New Relic. What moves over?', 'What already speaks OpenTelemetry moves by changing an address and a key, and so do Prometheus and your log shippers. Their own agents are replaced by OpenTelemetry’s. Dashboards, alerts and old data stay behind.'],
  ['What do I need to start?', 'One machine with Docker and about 6\u00a0GB of memory. The installer brings the databases and prints the address of your console.'],
  ['Does it send anything to you?', 'No. There is no usage data, no update check and no licence server.'],
]

export default function Home() {
  return (
    <Site className="home">
      <section className="hero">
        <div className="wrap">
          <h1>When it breaks, see why.</h1>
          <p className="lede">Open-source observability that runs on your own servers: logs, metrics, traces, errors, session replay, uptime and on-call in one place.</p>
          <div className="ctas">
            <Link className="btn primary" href="/self-host">Get started</Link>
            <Link className="btn" href="/features">See every feature</Link>
          </div>
          <Why />
          <p className="note">An example system. {NAME} shows the evidence under the chart. The conclusion above it is yours to draw.</p>
        </div>
      </section>

      <section className="with">
        <div className="wrap rise">
          <h2>Works with what you already run</h2>
          <ul>
            {LOGOS.map(([id, name]) => ['go', 'dotnet'].includes(id)
              ? <li key={id}><svg role="img" aria-label={name}><use href={`/logos.svg#${id}`} /></svg></li>
              : <li key={id}><svg aria-hidden="true"><use href={`/logos.svg#${id}`} /></svg>{name}</li>)}
          </ul>
        </div>
      </section>

      <section className="split">
        <div className="wrap">
          <div className="say rise">
            <h2>Watch what your users saw</h2>
            <p>Play back any visit: the page, the pointer, every press. This one is yours. It was recorded in this tab and stays in it.</p>
            <Points of={['What people type is masked in their browser', 'Every request opens the trace behind it', 'Errors and rage clicks are found for you']} />
          </div>
          <div className="rise"><You /></div>
        </div>
      </section>

      <section className="split flip">
        <div className="wrap">
          <div className="say rise">
            <h2>Follow a request to the line of code</h2>
            <p>One request through every service it touched, with its logs beside it and your own code at the end.</p>
            <Points of={['See what the failed requests have in common', 'See which release it started with', 'Source maps turn browser errors into your code']} />
          </div>
          <div className="rise"><Follow /></div>
        </div>
      </section>

      <section className="desk">
        <div className="wrap">
          <h2 className="rise">And everything else you watch</h2>
          <Widgets />
          <p className="rise">Incidents, dashboards, funnels, web vitals, profiles and status pages are in there too. <Link href="/features">See every feature</Link></p>
        </div>
      </section>

      <section className="run">
        <div className="wrap">
          <div className="rise">
            <h2>Runs on your own servers</h2>
            <p>One script on one machine with Docker and about 6&nbsp;GB of memory. MIT licensed, every feature included.</p>
          </div>
          <div className="rise"><Terminal /></div>
        </div>
      </section>

      <section className="test">
        <div className="wrap">
          <ol>
            <li className="rise"><i className="lamp red" />We killed {NAME}’s database.</li>
            <li className="rise"><i className="lamp amber" />We froze its cache.</li>
            <li className="rise"><i className="lamp" />It still kept all 450,050 events.</li>
          </ol>
          <p className="rise">Both happened while the events were coming in, and each one was stored exactly once. The test is in the repository, so you can <a href={`${GITHUB}#benchmarks`} rel="noopener">run it yourself</a>.</p>
        </div>
      </section>

      <section className="ask">
        <div className="wrap">
          <h2 className="rise">Before you ask</h2>
          <div className="group rise">
            {QUESTIONS.map(([q, a]) => (
              <details key={q} name="ask">
                <summary>{q}<Icon name="caret-down-bold" /></summary>
                <p>{a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      <End>Next time, see why.</End>
    </Site>
  )
}
