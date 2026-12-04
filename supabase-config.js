'use strict';

function supabaseConfig() {
  const rawUrl = process.env.SUPABASE_URL?.trim();
  const key = process.env.SUPABASE_PUBLISHABLE_KEY?.trim();
  if (!rawUrl && !key) return null;
  if (!rawUrl || !key) throw new Error('Configure SUPABASE_URL e SUPABASE_PUBLISHABLE_KEY juntas.');

  const url = URL.parse(rawUrl);
  if (!url || url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('SUPABASE_URL deve ser a URL HTTPS do projeto, sem caminho.');
  }

  let publicKey = /^sb_publishable_[a-zA-Z0-9_-]+$/.test(key);
  if (!publicKey && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(key)) {
    try {
      publicKey = JSON.parse(Buffer.from(key.split('.')[1], 'base64url')).role === 'anon';
    } catch {
      publicKey = false;
    }
  }
  if (!publicKey) throw new Error('Use apenas uma chave Publishable ou anon legada do Supabase.');
  return { url: url.origin, key };
}

module.exports = supabaseConfig;
