import assert from 'node:assert/strict'
import { test } from 'node:test'
import { failingLine, foldLibraries, readStack, SCRIPT_FRAME } from './stack-lines.ts'

/** The trace as it is shown: a run of library frames is how many it holds. */
const shown = (text: string) => foldLibraries(readStack(text)).map((l) => (Array.isArray(l) ? l.filter((x) => x.frame).length : l.text.trim()))

test('packages and the runtime fold, the app stays, in each language', () => {
  assert.deepEqual(shown('Error: no\n    at pay (/app/src/pay.ts:3:1)\n    at next (/app/node_modules/express/lib/router.js:1:2)\n    at node:internal/process/task_queues:95:5\n    at main (/app/src/main.ts:9:1)'), ['Error: no', 'at pay (/app/src/pay.ts:3:1)', 2, 'at main (/app/src/main.ts:9:1)'])
  assert.deepEqual(shown('Traceback (most recent call last):\n  File "/usr/lib/python3.12/site-packages/flask/app.py", line 1, in run\n    return f()\n           ^^^\n  File "/app/pay.py", line 7, in pay\n    raise No()\nNo: gone'), ['Traceback (most recent call last):', 1, 'File "/app/pay.py", line 7, in pay', 'raise No()', 'No: gone'])
  assert.deepEqual(shown('panic: no\n\ngoroutine 1 [running]:\nmain.pay(0x1)\n\t/app/pay.go:12 +0x1d\nnet/http.HandlerFunc.ServeHTTP(0x2)\n\t/usr/local/go/src/net/http/server.go:2136 +0x29'), ['panic: no', '', 'goroutine 1 [running]:', 'main.pay(0x1)', '/app/pay.go:12 +0x1d', 1])
  assert.deepEqual(shown('java.lang.Error: no\n\tat com.acme.Pay.run(Pay.java:4)\n\tat java.base/java.lang.Thread.run(Thread.java:833)\nCaused by: No\n\t... 1 more'), ['java.lang.Error: no', 'at com.acme.Pay.run(Pay.java:4)', 1, 'Caused by: No', '... 1 more'])
})

test('a trace with library frames only is shown whole', () => {
  assert.equal(shown('Error: no\n    at node:net:1:2\n    at node:events:3:4').length, 3)
})

test('it broke at the first own frame, in Python at the last', () => {
  assert.equal(failingLine(readStack('E: no\n    at x (node:net:1:2)\n    at pay (/app/pay.ts:3:1)\n    at main (/app/main.ts:9:1)')), 2)
  assert.equal(failingLine(readStack('Traceback (most recent call last):\n  File "/app/main.py", line 1, in main\n    pay()\n  File "/app/pay.py", line 7, in pay\n    raise No()\nNo')), 3)
})

test('asks for source maps only where the server can use them', () => {
  for (const frame of ['    at a (https://x.example/app.js:1:14)', '    at https://x.example/app.js?v=2:1:14', 'pay@https://x.example/app.js:1:14', '    at async pay (file:///app/src/pay.ts:8:1)', '    at pay (/app/dist/pay.cjs:8:1)']) assert.ok(SCRIPT_FRAME.test(`E: no\n${frame}`), frame)
  for (const frame of ['    at pay (/srv/app/src/pay.ts:8:1)', '    at node:net:1:2', '\tat com.acme.Pay.run(Pay.java:4)', '  File "/app/pay.py", line 7, in pay']) assert.ok(!SCRIPT_FRAME.test(`E: no\n${frame}`), frame)
})
