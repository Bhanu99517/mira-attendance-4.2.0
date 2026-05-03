import type { VercelRequest, VercelResponse } from '@vercel/node';
import { createClient } from '@supabase/supabase-js';

// ── Use SERVICE ROLE KEY so OTP reads/deletes bypass RLS ─────────────────────
const supabase = createClient(
  process.env.VITE_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY!
);

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { email, code } = req.body;
  if (!email || !code) return res.status(400).json({ error: 'Email and code are required' });

  // Look up using the ':signup' namespace used when saving
  const otpEmail = email + ':signup';

  const { data: stored, error } = await supabase
    .from('otp_codes')
    .select('*')
    .eq('email', otpEmail)
    .eq('code', code)
    .single();

  if (error || !stored) {
    return res.status(400).json({ error: 'Invalid verification code. Please try again.' });
  }

  if (new Date() > new Date(stored.expires_at)) {
    await supabase.from('otp_codes').delete().eq('email', otpEmail);
    return res.status(400).json({ error: 'Verification code has expired. Please request a new one.' });
  }

  // Valid — delete so it can't be reused
  await supabase.from('otp_codes').delete().eq('email', otpEmail);
  return res.json({ success: true });
}
