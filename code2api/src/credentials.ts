import { createHmac } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import LocalCredentialProvider, { type Config } from '@deepseek-ai/dsh-credentials-local'
import { dshHomePath } from '@deepseek-ai/dsh-home-paths'
import { keyring, seal, open } from './vault.ts'
import { fail } from './domain.ts'

/** Native settings and browser session signing records use the original provider's locking and reload logic. */
export default class ProtectedCredentials extends LocalCredentialProvider {
  private key?: Buffer
  constructor(ctx: Context, config: Config) {
    super(ctx, { ...config, path: dshHomePath('code2api', 'native.v1') })
  }
  private async documentKey() {
    if (!this.key) {
      const raw = await keyring(dshHomePath('code2api','channels.v1')).getPassword()
      if (!raw || Buffer.from(raw,'base64').length !== 32) fail('VAULT')
      this.key = createHmac('sha256', Buffer.from(raw,'base64')).update('native-credentials/v1').digest()
    }
    return this.key
  }
  protected override async encodeDocument(text: string) {
    return seal(await this.documentKey(), text).toString('base64')
  }
  protected override async decodeDocument(text: string) {
    try { return open(await this.documentKey(), Buffer.from(text,'base64')) }
    catch { return fail('VAULT') }
  }
}
