import assert from 'node:assert/strict'
import { test } from 'node:test'
import { routeByHost } from '../../app.ts'
import { pageSchema } from './schema.ts'

const domains = new Map([['status.acme.com', 'acme']])

test("a status page's own domain serves that page, and only it", () => {
  const at = (url: string, host = 'status.acme.com:443') => routeByHost(domains, host, url)
  assert.equal(at('/'), '/status/acme')
  assert.equal(at('/?x=1'), '/status/acme?x=1')
  assert.equal(at('/summary.json'), '/status/acme/summary.json')
  // The page's own links, as rendered, stay as they are.
  assert.equal(at('/status/acme/subscribe'), '/status/acme/subscribe')
  assert.equal(at('/status/acme'), '/status/acme')
  // Anything else of Opklar is not reachable there: it lands under the page, where nothing answers.
  assert.equal(at('/v1/auth/me'), '/status/acme/v1/auth/me')
  assert.equal(at('/console/'), '/status/acme/console/')
  assert.equal(at('/status/other'), '/status/acme/status/other')
  // Other hosts, the console's included, are untouched.
  assert.equal(at('/v1/auth/me', 'opklar.acme.com'), '/v1/auth/me')
  assert.equal(at('/', 'STATUS.ACME.COM'), '/status/acme')
})

test('a domain is a host name, or nothing', () => {
  const page = { title: 'Acme', slug: 'acme', components: [{ check_id: 'c', name: 'API' }] }
  assert.equal(pageSchema.parse({ ...page, domain: ' Status.Acme.com ' }).domain, 'status.acme.com')
  assert.equal(pageSchema.parse(page).domain, '')
  for (const bad of ['acme', '10.0.0.1', 'https://status.acme.com', 'status.acme.com/x', '-x.acme.com'])
    assert.equal(pageSchema.safeParse({ ...page, domain: bad }).success, false, bad)
})
