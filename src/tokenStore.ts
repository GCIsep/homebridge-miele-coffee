import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import type { MieleTokens } from './types.js';

/**
 * Guarda os tokens OAuth num ficheiro JSON próprio (nunca no config.json).
 * A escrita é atómica (ficheiro temporário + rename) e com permissões 0600.
 */
export class TokenStore {
  constructor(public readonly filePath: string) {}

  load(): MieleTokens | null {
    try {
      const data = JSON.parse(readFileSync(this.filePath, 'utf8')) as Partial<MieleTokens>;
      if (typeof data.accessToken === 'string' && typeof data.refreshToken === 'string') {
        return {
          accessToken: data.accessToken,
          refreshToken: data.refreshToken,
          tokenType: data.tokenType ?? 'Bearer',
          expiresAt: typeof data.expiresAt === 'number' ? data.expiresAt : 0,
        };
      }
      return null;
    } catch {
      return null;
    }
  }

  save(tokens: MieleTokens): void {
    mkdirSync(dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.tmp`;
    writeFileSync(tmp, JSON.stringify(tokens, null, 2), { encoding: 'utf8', mode: 0o600 });
    renameSync(tmp, this.filePath);
  }

  clear(): void {
    rmSync(this.filePath, { force: true });
  }
}
