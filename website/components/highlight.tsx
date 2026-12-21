// A small syntax highlighter for the snippets on these pages: env files, YAML, TypeScript, shell and Fluent Bit
// config. One regular expression per language, tried in order at each position; good enough for short snippets.
export type Lang = 'env' | 'yaml' | 'ts' | 'sh' | 'conf' | 'html' | 'json'

type Rule = [cls: string, re: RegExp]
const STRING: Rule = ['s', /^(?:"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`)/]
const NUMBER: Rule = ['n', /^\b\d+(?:\.\d+)?\b/]
const VAR: Rule = ['v', /^\$(?:\{[^}\n]*\}|\(\w[^)\n]*\)|\w+)/]
const HASH_COMMENT: Rule = ['c', /^#.*/]

const RULES: Record<Lang, Rule[]> = {
  env: [HASH_COMMENT, ['k', /^[A-Z_][A-Z0-9_]*(?==)/], ['p', /^=/], VAR, ['s', /^[^\s$#]+/]],
  yaml: [HASH_COMMENT, ['k', /^[\w./-]+(?=:(?:\s|$))/], STRING, VAR, NUMBER, ['p', /^[{}[\],:]/], ['b', /^\b(?:true|false|null)\b/]],
  ts: [
    ['c', /^\/\/.*/],
    STRING,
    ['kw', /^\b(?:import|from|export|const|let|new|await|async|return|function|if|else)\b/],
    ['t', /^\b[A-Z]\w*\b/],
    ['f', /^\b\w+(?=\()/],
    NUMBER,
    ['p', /^[{}()[\],.:;]/],
  ],
  sh: [
    HASH_COMMENT,
    STRING,
    VAR,
    ['kw', /^(?<=^|\s|\|\s?)(?:curl|kubectl|helm|docker|chmod|for|do|done|in|cd)\b/],
    ['f', /^\s-{1,2}[\w-]+/],
    ['p', /^(?:\\$|&&|\||;)/],
    NUMBER,
  ],
  conf: [HASH_COMMENT, ['kw', /^\[[A-Z]+\]/], ['k', /^(?<=^\s*)[A-Z][\w]*(?=\s)/], VAR, NUMBER],
  html: [['c', /^<!--.*?-->/], ['kw', /^<\/?[\w-]+/], ['k', /^[\w-]+(?==)/], STRING, ['p', /^\/?>/]],
  json: [['k', /^"(?:[^"\\\n]|\\.)*"(?=\s*:)/], STRING, NUMBER, ['b', /^\b(?:true|false|null)\b/], ['p', /^[{}[\],:]/]],
}

/** The code, as spans with token classes (hl-k, hl-s, ...): styled by .hl in the stylesheet. */
export function Highlight({ code, lang }: { code: string; lang: Lang }) {
  const rules = RULES[lang]
  const out: React.ReactNode[] = []
  let plain = ''
  let i = 0
  let key = 0
  const flush = () => {
    if (plain) out.push(plain)
    plain = ''
  }
  while (i < code.length) {
    const rest = code.slice(i)
    // Lookbehinds read the whole line so far: run the rule on the line from its start.
    const lineStart = code.lastIndexOf('\n', i - 1) + 1
    let hit: [string, string] | null = null
    for (const [cls, re] of rules) {
      const sticky = new RegExp(re.source.replace(/^\^/, ''), 'y' + (re.flags.includes('m') ? 'm' : ''))
      sticky.lastIndex = i - lineStart
      const m = sticky.exec(code.slice(lineStart, code.indexOf('\n', i) === -1 ? code.length : code.indexOf('\n', i)))
      if (m && m.index === i - lineStart && m[0]) {
        hit = [cls, m[0]]
        break
      }
    }
    if (hit) {
      flush()
      out.push(<span key={key++} className={`hl-${hit[0]}`}>{hit[1]}</span>)
      i += hit[1].length
    } else {
      plain += rest[0]
      i += 1
    }
  }
  flush()
  return <code className="hl">{out}</code>
}
