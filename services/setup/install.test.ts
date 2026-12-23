import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { chmodSync, copyFileSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

test('the installer refuses a folder that holds another project, and leaves its files alone', () => {
  for (const [name, text] of [
    ['docker-compose.yml', 'services: { shop: { image: shop } }\n'],
    ['.env', 'DATABASE_URL=postgres://shop\n'],
  ] as const) {
    const dir = mkdtempSync(join(tmpdir(), 'install-'))
    try {
      copyFileSync('deploy/install.sh', join(dir, 'install.sh'))
      writeFileSync(join(dir, name), text)
      // Stands in for Docker: answers every question with 8 GB and starts nothing.
      writeFileSync(join(dir, 'docker'), '#!/bin/sh\necho 8589934592\n')
      chmodSync(join(dir, 'docker'), 0o755)
      const run = spawnSync('bash', [join(dir, 'install.sh'), '--yes'], { encoding: 'utf8', env: { ...process.env, PATH: `${dir}:${process.env.PATH}` } })
      assert.equal(run.status, 1, run.stdout)
      assert.match(run.stderr, /belongs to something else/)
      assert.equal(readFileSync(join(dir, name), 'utf8'), text)
      assert.deepEqual(readdirSync(dir).sort(), [name, 'docker', 'install.sh'].sort())
    } finally {
      rmSync(dir, { recursive: true })
    }
  }
  // Its own files, which it finds again at every upgrade, pass.
  for (const f of ['deploy/docker-compose.yml', 'deploy/.env.example']) assert.match(readFileSync(f, 'utf8'), /ORIEL_/)
})
