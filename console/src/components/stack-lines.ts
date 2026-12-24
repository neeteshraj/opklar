// A stack trace line by line: which of its lines are the app's own code, and which are packages and the language itself.

export type StackLine = { text: string; frame: boolean; library: boolean }

/** A script or a URL with a line and a column: the frames source maps can resolve, the same ones the server reads. */
export const SCRIPT_FRAME = /(?:^\s*at .*|@)(?:\S+:\/\/\S+|\S+\.[mc]?js(?:[?#]\S*)?):\d+:\d+\)?\s*$/m
// JavaScript, Java and .NET write "at", Python "File", Go and Ruby the path, Firefox and Safari "name@path".
const FRAME = /^\s*(?:at\s|File ")|\.go:\d+|:\d+:in\s|@\S+:\d+:\d+\s*$/
const LIBRARY = /node_modules|\bnode:\w|\/(?:site|dist)-packages\/|\/usr\/(?:local\/)?(?:lib|go)\/|<frozen |\/pkg\/mod\/|\/gems\/|java\.base|^\s*at (?:java|javax|jdk|sun|kotlin|System|Microsoft)\./

export function readStack(text: string): StackLine[] {
  let file = ''
  return text.split('\n').map((line, i, all) => {
    const frame = FRAME.test(line)
    // Python writes the code under its place, Go the function above it: such a line goes with that place.
    if (frame || !/^ {4}/.test(line)) file = /^\s*File "/.test(line) ? line : ''
    const place = frame ? line : file || (/^\s.*\.go:\d+/.test(all[i + 1] ?? '') ? all[i + 1]! : '')
    return { text: line, frame, library: LIBRARY.test(place) }
  })
}

/** The same lines with each run of library frames as one group; a trace with nothing else in it stays as it is. */
export function foldLibraries<T extends StackLine>(lines: T[]): (T | T[])[] {
  if (!lines.some((l) => l.frame && !l.library)) return lines
  const out: (T | T[])[] = []
  for (const line of lines) {
    const last = out.at(-1)
    if (!line.library) out.push(line)
    else if (Array.isArray(last)) last.push(line)
    else out.push([line])
  }
  return out
}

/** Where it broke: the topmost frame of the app's own code, or the last one in Python, which writes the newest call last. */
export const failingLine = (lines: StackLine[]) => {
  const own = (l: StackLine) => l.frame && !l.library
  return lines.some((l) => l.text.startsWith('Traceback')) ? lines.findLastIndex(own) : lines.findIndex(own)
}
