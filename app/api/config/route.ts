// Tells the client whether the server holds a Wispr Flow key, without exposing the key.
export const dynamic = 'force-dynamic';

export function GET() {
  const k = (process.env.WISPR_API_KEY || '').trim();
  return Response.json({ wisprConfigured: Boolean(k && k !== 'placeholder') });
}
