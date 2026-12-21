import { createCipheriv, createDecipheriv, randomBytes, createHash } from 'node:crypto'
import { withFileLock, writeFileAtomic } from '@deepseek-ai/dsh-atomic-write'
import { mkdirSync, readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { AsyncEntry } from '@napi-rs/keyring'
import { fail, saved, type State } from './domain.ts'

export function keyring(path: string) {
  return new AsyncEntry('Code2Api Harness', createHash('sha256').update(path).digest('hex'),
      { linux: { store: 'secret-service' } })
}

export function seal(key: Buffer, text: string) {
  const nonce = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', key, nonce)
  const body = Buffer.concat([cipher.update(text), cipher.final()])
  return Buffer.concat([nonce, cipher.getAuthTag(), body])
}

export function open(key: Buffer, bytes: Buffer) {
  const decipher = createDecipheriv('aes-256-gcm', key, bytes.subarray(0, 12))
  decipher.setAuthTag(bytes.subarray(12, 28))
  return Buffer.concat([decipher.update(bytes.subarray(28)), decipher.final()]).toString('utf8')
}

export interface Store {
  read(): Promise<State>
  write(s: State): Promise<void>
}

/** One authenticated snapshot binds the session, endpoints and keys. Never rebuild an unreadable vault. */
export class Vault implements Store {
  private readonly path: string
  private readonly entry: Pick<AsyncEntry, 'getPassword' | 'setPassword'>
  private key?: Buffer
  private stamp?: Buffer
  constructor(dir: string, entry?: Pick<AsyncEntry, 'getPassword' | 'setPassword'>) {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    this.path = join(dir, 'channels.v1')
    this.entry = entry ?? keyring(this.path)
  }
  async read(): Promise<State> {
    try {
      return await withFileLock(this.path, () => this.readLocked())
    } catch { return fail('VAULT') }
  }
  private async readLocked(): Promise<State> {
    let value = await this.entry.getPassword()
    if (!value) {
      if (existsSync(this.path) || existsSync(join(this.path, '..', 'native.v1'))) fail('VAULT')
      value = randomBytes(32).toString('base64')
      await this.entry.setPassword(value)
      if (await this.entry.getPassword() !== value) fail('VAULT')
    }
    this.key = Buffer.from(value, 'base64')
    if (this.key.length !== 32) fail('VAULT')
    if (!existsSync(this.path)) {
      const initial: State = { version: 1, device: randomBytes(6).toString('hex'), routes: [], skip: false }
      await this.writeLocked(initial)
      return initial
    }
    const bytes = readFileSync(this.path)
    const plain = open(this.key, bytes)
    this.stamp = createHash('sha256').update(bytes).digest()
    const data: unknown = JSON.parse(plain)
    // Migrate verified snapshots only. Drop legacy member API keys, preserving manual keys and route IDs.
    let migrated = false
    if (data && typeof data === 'object' && 'routes' in data && Array.isArray(data.routes)) {
      for (const route of data.routes) {
        if (route?.hub && Number.isSafeInteger(route.hub.token) && route.hub.token > 0 && typeof route.key === 'string') {
          delete route.hub.token
          delete route.key
          migrated = true
        }
      }
    }
    const state = saved.parse(data)
    if (migrated) await this.writeLocked(state)
    return state
  }
  write(state: State) {
    return withFileLock(this.path, () => this.writeLocked(state))
  }
  private async writeLocked(state: State) {
    if (!this.key) fail('VAULT')
    const plain = JSON.stringify(saved.parse(state))
    const actual = existsSync(this.path) ? createHash('sha256').update(readFileSync(this.path)).digest() : undefined
    if (this.stamp?.equals(actual ?? Buffer.alloc(0)) === false || (!this.stamp && actual)) fail('CONFLICT')
    const bytes = seal(this.key, plain)
    await writeFileAtomic(this.path, bytes, { mode: 0o600 })
    this.stamp = createHash('sha256').update(bytes).digest()
  }
}
