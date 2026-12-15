/** URL base de la aplicación. Usar para generar enlaces de invitación, etc. */
export function appUrl(): string {
  return (process.env.APP_URL ?? 'http://localhost:3000').replace(/\/$/, '');
}
