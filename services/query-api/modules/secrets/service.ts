// Secrets for checks: values sealed under the server's SECRETS_KEY, used as {{secret.name}}, never shown again.
import { Service, Token } from '../../../shared/di.ts'
import { fail } from '../../lib/http.ts'
import { open, seal } from '../../lib/seal.ts'
import { SecretRepository } from './repository.ts'

export const SECRETS_KEY = new Token<Buffer | null>('the key secrets are sealed with')
const MAX_SECRETS = 100

/** The secret names a text uses: {{secret.name}}. */
export const secretNames = (text: string) => [...text.matchAll(/\{\{\s*secret\.([A-Za-z_]\w{0,40})\s*\}\}/g)].map((m) => m[1]!)

@Service(SecretRepository, SECRETS_KEY)
export class SecretService {
  private readonly repo: SecretRepository
  private readonly key: Buffer | null

  constructor(repo: SecretRepository, key: Buffer | null) {
    this.repo = repo
    this.key = key
  }

  get enabled() {
    return !!this.key
  }

  private need() {
    if (!this.key) throw fail(400, 'secrets are off on this server: set SECRETS_KEY (openssl rand -base64 32)')
    return this.key
  }

  /** Names and when they changed: never the values. */
  async list(project: string) {
    const all = await this.repo.all(project)
    return Object.entries(all)
      .map(([name, s]) => ({ name, updated_at: s.updated_at, updated_by: s.updated_by }))
      .sort((a, b) => a.name.localeCompare(b.name))
  }

  async put(project: string, name: string, value: string, by: string) {
    const key = this.need()
    const existing = await this.repo.all(project)
    if (!(name in existing) && Object.keys(existing).length >= MAX_SECRETS) throw fail(400, `at most ${MAX_SECRETS} secrets a project`)
    await this.repo.save(project, name, { ...seal(key, value, `${project}/${name}`), updated_at: new Date().toISOString(), updated_by: by })
    return { name, updated_at: new Date().toISOString(), updated_by: by }
  }

  async remove(project: string, name: string) {
    if (!(await this.repo.remove(project, name))) throw fail(404, `no secret ${name}`)
  }

  /**
   * The values of the named secrets, for running checks: as secret.<name>. One that cannot be opened (no key, or
   * a key changed since) is left out, so its {{secret.name}} stays as it is and the step fails visibly.
   */
  async values(project: string, names: string[]): Promise<Record<string, string>> {
    if (!this.key || !names.length) return {}
    const all = await this.repo.all(project)
    const out: Record<string, string> = {}
    for (const n of new Set(names)) {
      const s = all[n]
      if (!s) continue
      try {
        out[`secret.${n}`] = open(this.key, s, `${project}/${n}`)
      } catch {
        // A changed SECRETS_KEY: the step shows {{secret.name}} unresolved rather than sending garbage.
      }
    }
    return out
  }
}
