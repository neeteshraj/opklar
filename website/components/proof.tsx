import type { Picture } from './breaks'
import { Icon } from './mac'

const wide = (width: number) => ({ width: `${width}%` })

/** One piece of evidence, drawn small, the way the view it comes from shows it. */
export function Proof({ picture: p }: { picture: Picture }) {
  switch (p.kind) {
    case 'spans':
      return p.rows.map(([name, bars, time, look]) => (
        <span key={name} className={`span ${look ?? ''}`}>
          <b>{name}</b><em>{time}</em>
          <span className="lane">{bars.map(([from, width]) => <i key={from} style={{ left: `${from}%`, ...wide(width) }} />)}</span>
        </span>
      ))
    case 'count':
      return <><strong>{p.count}<small>times</small></strong><code>{p.line}</code></>
    case 'versus':
      return p.rows.map(([name, width, value], i) => (
        <span key={name} className={i ? 'span bad' : 'span'}>
          <b>{name}</b><em>{value}</em>
          <span className="lane"><i style={wide(width)} /></span>
        </span>
      ))
    case 'pods':
      return <span className="cubes">{Array.from({ length: p.all }, (_, i) => <i key={i} className={i === p.bad ? 'red' : undefined} />)}</span>
    case 'flame':
      return <span className="flames">{p.rows.map(([name, width, bad]) => <i key={name} className={bad ? 'red' : undefined} style={wide(width)}>{name}</i>)}</span>
    case 'share':
      return <><span className="each">{Array.from({ length: p.all }, (_, i) => <i key={i} className={i === p.other ? 'other' : undefined} />)}</span><code>{p.line.split(/(\{\w+\})/).map((w, i) => (w.startsWith('{') ? <u key={i}>{w.slice(1, -1)}</u> : w))}</code></>
    case 'lines':
      return <code className="lines">{p.lines.map(([text, look], i) => <span key={i} className={look}>{text}</span>)}</code>
    case 'screen':
      return <span className="seen"><b>Oslo S to Bergen</b><i>Pay</i><span>payment failed</span><Icon name="cursor-fill" /></span>
    case 'nights':
      return <><span className="nights">{Array.from({ length: p.good + 1 }, (_, i) => <i key={i} className={i === p.good ? 'red' : undefined} />)}</span><span className="ends"><span>{p.label}</span><b>Last night</b></span></>
    case 'rise':
      return (
        <>
          <strong>{p.value}</strong>
          <svg viewBox="0 0 100 30" preserveAspectRatio="none"><path className="fill" d="M0 30L100 1V30Z" /><path d="M0 30L100 1" /></svg>
          <span className="ends"><span>{p.from}</span><span>{p.to}</span></span>
        </>
      )
    case 'places':
      return p.places.map(([name, answer, bad]) => <span key={name} className={bad ? 'place bad' : 'place'}><i className={bad ? 'lamp red' : 'lamp'} /><b>{name}</b><em>{answer}</em></span>)
    case 'talk':
      return <><span className="talk">{Array.from({ length: p.before }, (_, i) => <i key={i} />)}</span><span className="says">{p.last}</span></>
    case 'same':
      return p.rows.map(([name, before, after]) => <span key={name} className={before === after ? 'place' : 'place bad'}><i className={before === after ? 'lamp' : 'lamp amber'} /><b>{name}</b><em><small>was {before}</small>{after}</em></span>)
  }
}
