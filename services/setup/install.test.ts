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
})

test('a new installation is called opklar; one from when Opklar was called Oriel keeps its names, whichever Compose file it has', () => {
  const compose = readFileSync('deploy/docker-compose.yml', 'utf8')
  const former = 'ORIEL_SELF_KEY=k1\nCLICKHOUSE_PASSWORD=p1\nREDIS_PASSWORD=p2\nORIEL_PUBLIC_URL=https://watch.example.com\nORIEL_PORT=18911\n'
  for (const [files, project] of [
    [{}, 'opklar'],
    [{ '.env': 'OPKLAR_SELF_KEY=k2\nORIEL_PUBLIC_URL=https://watch.example.com\n', 'docker-compose.yml': compose }, 'opklar'],
    [{ '.env': former, 'docker-compose.yml': compose.replace(/OPKLAR/g, 'ORIEL') }, 'oriel'],
    [{ '.env': former, 'docker-compose.yml': compose }, 'oriel'],
  ] as [Record<string, string>, string][]) {
    const dir = mkdtempSync(join(tmpdir(), 'install-'))
    try {
      copyFileSync('deploy/install.sh', join(dir, 'install.sh'))
      for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
      writeFileSync(join(dir, 'docker'), `#!/bin/sh\necho "$@" >> ${dir}/calls\necho 8589934592\n`)
      chmodSync(join(dir, 'docker'), 0o755)
      const run = spawnSync('bash', [join(dir, 'install.sh'), '--yes'], { encoding: 'utf8', env: { ...process.env, COMPOSE_PROJECT_NAME: '', PATH: `${dir}:${process.env.PATH}`, OPKLAR_RAW_URL: `file://${process.cwd()}/deploy` } })
      assert.equal(run.status, 0, run.stdout + run.stderr)
      assert.match(readFileSync(join(dir, 'calls'), 'utf8'), new RegExp(`^compose -p ${project} up -d`, 'm'))
      const env = readFileSync(join(dir, '.env'), 'utf8')
      assert.equal(/^ORIEL_SELF_KEY=/m.test(env), project === 'oriel', env)
      assert.equal(/^OPKLAR_/m.test(env), project === 'opklar', env)
      if (project === 'oriel') assert.match(env, /^ORIEL_SELF_KEY=k1$/m, 'its key is kept')
    } finally {
      rmSync(dir, { recursive: true })
    }
  }
})

test('Compose 2 can read the files: it evaluates a default even when it is not needed, so nothing in one is required', () => {
  for (const file of ['docker-compose.yml', 'deploy/docker-compose.yml', 'examples/docker-compose.yml'])
    assert.doesNotMatch(readFileSync(file, 'utf8'), /\$\{[^}]*\$\{[^}]*\?/, file)
})
