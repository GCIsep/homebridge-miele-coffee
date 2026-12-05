/** Resposta HTTP de erro da API Miele. */
export class MieleApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly body: string,
    public readonly path: string,
  ) {
    super(`Miele API ${path}: HTTP ${status}${body ? ` – ${body.slice(0, 300)}` : ''}`);
    this.name = 'MieleApiError';
  }
}

/** Não há tokens válidos: o utilizador tem de autorizar o plugin na UI. */
export class NotAuthorizedError extends Error {
  constructor(message = 'Plugin não autorizado na Miele. Abra as definições do plugin e faça o login Miele.') {
    super(message);
    this.name = 'NotAuthorizedError';
  }
}

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}
