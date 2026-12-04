import supabaseConfig from '../supabase-config.js';

export function GET() {
  const headers = { 'Cache-Control': 'no-store' };
  try {
    const supabase = supabaseConfig();
    if (!supabase) throw new Error('Configure SUPABASE_URL e SUPABASE_PUBLISHABLE_KEY na Vercel.');
    return Response.json({ supabase }, { headers });
  } catch (error) {
    return Response.json({ error: error.message }, { status: 503, headers });
  }
}
