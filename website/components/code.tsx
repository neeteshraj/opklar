import { Copy } from './copy'
import { Highlight, type Lang } from './highlight'

/** A piece of code in the documentation, under the name of its file, ready to copy. */
export function Code({ lang, children, file }: { lang: Lang; children: string; file?: string }) {
  const code = children.trim()
  return (
    <div className="doc-code">
      {file && <div className="doc-file">{file}</div>}
      <Copy text={code} />
      <pre tabIndex={0}><Highlight lang={lang} code={code} /></pre>
    </div>
  )
}
