/** Erreurs de calcul d'itinéraire, avec un message compréhensible en français. */

export type RoutingErrorKind =
  | 'no-key'
  | 'invalid-key'
  | 'quota'
  | 'network'
  | 'no-route'
  | 'too-far'
  | 'bad-request'
  | 'server';

export class RoutingError extends Error {
  constructor(
    public kind: RoutingErrorKind,
    message: string,
    public detail?: string,
  ) {
    super(message);
    this.name = 'RoutingError';
  }
}

export function userMessage(e: unknown): string {
  if (e instanceof RoutingError) return e.message;
  if (e instanceof Error) return `Erreur inattendue : ${e.message}`;
  return 'Erreur inattendue.';
}
