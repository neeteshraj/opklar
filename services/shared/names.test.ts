import assert from 'node:assert/strict'
import { test } from 'node:test'
import { databaseOf, formerly, installedAs, setting } from './names.ts'

test('former names: settings, cookies, headers, addresses, gRPC paths', () => {
  assert.equal(formerly('OPKLAR_PUBLIC_URL'), 'ORIEL_PUBLIC_URL')
  assert.equal(formerly('__Host-opklar_session'), '__Host-oriel_session')
  assert.equal(formerly('/console/opklar-replay.js'), '/console/oriel-replay.js')
  assert.equal(formerly('SMTP_URL'), 'SMTP_URL')
})

test('a setting is read by its name, or by its former one', () => {
  process.env.ORIEL_TRY = 'then'
  assert.equal(setting('OPKLAR_TRY'), 'then')
  process.env.OPKLAR_TRY = 'now'
  assert.equal(setting('OPKLAR_TRY'), 'now')
  delete process.env.ORIEL_TRY
  delete process.env.OPKLAR_TRY
  assert.equal(setting('OPKLAR_TRY'), undefined)
})

test('the database is the one the address names', () => {
  assert.equal(databaseOf('http://u:p%2Fq@clickhouse:8123/oriel'), 'oriel')
  assert.equal(databaseOf('https://clickhouse:8443/my_data?wait=1'), 'my_data')
  for (const url of ['http://clickhouse:8123', 'http://clickhouse:8123/']) assert.throws(() => databaseOf(url), /must name the database/)
  assert.throws(() => databaseOf('http://opklaroriel:p@clickhouse:8123/opklaroriel'), /both set in \.env/, 'never an empty installation beside the old one')
  assert.equal(installedAs('http://clickhouse:8123/oriel'), 'oriel')
  assert.equal(installedAs('http://clickhouse:8123/opklar'), 'opklar')
  assert.equal(installedAs('http://clickhouse:8123/telemetry'), 'opklar')
})
