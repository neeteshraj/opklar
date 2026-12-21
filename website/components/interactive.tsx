'use client'

import { useEffect, useState } from 'react'

/** Sections rise in once as they arrive, and `.count` numbers count up the first time they show. */
export function Reveals() {
  useEffect(() => {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue
          e.target.classList.add('in')
          io.unobserve(e.target)
        }
      },
      { rootMargin: '0px 0px -8% 0px' },
    )
    document.querySelectorAll<HTMLElement>('.reveal').forEach((el, i) => {
      el.style.transitionDelay = `${(i % 4) * 60}ms`
      io.observe(el)
    })
    const counter = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (!e.isIntersecting) continue
          counter.unobserve(e.target)
          if (reduce) continue
          const el = e.target as HTMLElement
          const to = Number(el.dataset.to)
          const t0 = performance.now()
          const tick = (now: number) => {
            const k = Math.min(1, (now - t0) / 1400)
            el.textContent = Math.round(to * (1 - (1 - k) ** 3)).toLocaleString('en-US')
            if (k < 1) requestAnimationFrame(tick)
          }
          requestAnimationFrame(tick)
        }
      },
      { threshold: 0.6 },
    )
    document.querySelectorAll('.count').forEach((el) => counter.observe(el))
    return () => {
      io.disconnect()
      counter.disconnect()
    }
  }, [])
  return null
}

// An illustrative live tail: invented lines, made in the browser, shown for the look of it.
const LINES: [string, string, string][] = [
  ['info', 'checkout', 'order placed order_id=9921 items=3 total=84.20'],
  ['info', 'gateway', 'POST /api/orders 201 412ms'],
  ['debug', 'inventory', 'reserved sku=4411 qty=1 warehouse=ams-2'],
  ['warn', 'payments', 'authorize timed out after 40ms, retrying attempt=2'],
  ['info', 'payments', 'charge captured amount=84.20 currency=EUR'],
  ['info', 'notify', 'receipt email queued template=order-confirmation'],
  ['error', 'search', 'upstream returned 503 from /v1/rank, serving cached results'],
  ['info', 'web', 'GET /checkout 200 420ms'],
  ['debug', 'checkout', 'cache hit key=cart:5f1e ttl=287s'],
  ['warn', 'inventory', 'slow query SELECT stock took 182ms'],
  ['info', 'auth', 'session refreshed user=u_7c2 method=passkey'],
  ['info', 'kafka', 'consumer group notify caught up lag=0'],
  ['error', 'payments', 'card declined code=insufficient_funds order_id=9930'],
  ['info', 'llm-gateway', 'chat model=small-1 tokens_in=812 tokens_out=96 1.2s'],
]
type Line = { key: number; time: string; level: string; service: string; message: string; trace: string }
let seq = 0
const hex = (n: number) => Array.from({ length: n }, () => '0123456789abcdef'[(Math.random() * 16) | 0]).join('')
function line(): Line {
  const [level, service, message] = LINES[(Math.random() * LINES.length) | 0]
  const d = new Date()
  return { key: seq++, time: `${d.toTimeString().slice(0, 8)}.${String(d.getMilliseconds()).padStart(3, '0')}`, level, service, message, trace: hex(8) }
}

export function Tail() {
  const [lines, setLines] = useState<Line[]>([])
  useEffect(() => {
    setLines(Array.from({ length: 18 }, line))
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) return
    let timer = 0
    const next = () => {
      if (!document.hidden) setLines((l) => [...l.slice(-21), line()])
      timer = window.setTimeout(next, 300 + Math.random() * 700)
    }
    next()
    return () => clearTimeout(timer)
  }, [])
  return (
    <div className="tail" aria-hidden="true">
      {lines.map((l) => (
        <div key={l.key}>
          <span className="t">{l.time}</span>{'  '}
          <span className={`lv-${l.level}`}>{l.level.toUpperCase().padEnd(5, '\u00a0')}</span>{'  '}
          <span className="svc">{l.service}</span>{'  '}
          {l.message}{'  '}
          <span className="tid">trace={l.trace}</span>
        </div>
      ))}
    </div>
  )
}

const DOCKER = 'curl -fsSLO https://raw.githubusercontent.com/neeteshraj/oriel/main/deploy/install.sh && chmod +x install.sh\n./install.sh'
const HELM = 'helm install oriel charts/oriel \\\n  --set kafka.brokers=redpanda:9092 \\\n  --set clickhouse.url=http://user:password@clickhouse:8123/oriel \\\n  --set redis.url=redis://redis:6379'

function CopyButton({ text }: { text: string }) {
  const [label, setLabel] = useState('Copy')
  return (
    <button
      type="button"
      className="btn small copy-btn"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text)
          setLabel('Copied')
        } catch {
          setLabel('Select and copy')
        }
        setTimeout(() => setLabel('Copy'), 1600)
      }}
    >
      {label}
    </button>
  )
}

const C = ({ children }: { children: React.ReactNode }) => <span className="c">{children}</span>
const P = () => <span className="p">$ </span>

export function Install() {
  const [tab, setTab] = useState<'docker' | 'helm'>('docker')
  return (
    <div className="reveal">
      <div className="tabs" role="tablist" aria-label="Install method">
        <button type="button" role="tab" id="b-docker" aria-controls="t-docker" aria-selected={tab === 'docker'} onClick={() => setTab('docker')}>Docker</button>
        <button type="button" role="tab" id="b-helm" aria-controls="t-helm" aria-selected={tab === 'helm'} onClick={() => setTab('helm')}>Kubernetes</button>
      </div>
      <div className="code" id="t-docker" role="tabpanel" aria-labelledby="b-docker" hidden={tab !== 'docker'}>
        <CopyButton text={DOCKER} />
        <pre>
          <C># Needs Docker with about 6 GB of memory</C>{'\n'}
          <P />{'curl -fsSLO \\\n    https://raw.githubusercontent.com/neeteshraj/oriel/main/deploy/install.sh\n'}
          <P />{'chmod +x install.sh\n'}
          <P />{'./install.sh\n\n'}
          <C>{'# Checks Docker and the ports, generates the secrets,\n# starts the stack, waits until every service is healthy,\n# then prints the address of your console.'}</C>
        </pre>
      </div>
      <div className="code" id="t-helm" role="tabpanel" aria-labelledby="b-helm" hidden={tab !== 'helm'}>
        <CopyButton text={HELM} />
        <pre>
          <C># From a clone of the repository</C>{'\n'}
          <P />{'helm install oriel charts/oriel \\\n    --set kafka.brokers=redpanda:9092 \\\n    --set clickhouse.url=http://user:password@clickhouse:8123/oriel \\\n    --set redis.url=redis://redis:6379\n\n'}
          <C>{'# Each pod runs an idempotent setup step first:\n# topics, schema and keys. No install order to manage.'}</C>
        </pre>
      </div>
    </div>
  )
}
