export async function register() {
  if (process.env.NODE_ENV === 'production' && !process.env.AGENT_SERVER_URL) {
    throw new Error(
      '[Guaitiq] AGENT_SERVER_URL no está definida en producción. ' +
      'Añade AGENT_SERVER_URL=https://api.guaitiq.com a /etc/guaitiq/guaitiq.env.',
    );
  }
}
