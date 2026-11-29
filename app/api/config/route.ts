// Tells the client which server keys are configured, without exposing them.
export const dynamic = 'force-dynamic';

const has = (k = '') => Boolean(k.trim() && k.trim() !== 'placeholder');

export function GET() {
  return Response.json({ wisprConfigured: has(process.env.WISPR_API_KEY), sarvamConfigured: has(process.env.SARVAM_API_KEY) });
}
