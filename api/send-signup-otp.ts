import type { VercelRequest, VercelResponse } from '@vercel/node';
import nodemailer from 'nodemailer';
import { createClient } from '@supabase/supabase-js';

// ── Use SERVICE ROLE KEY so OTP writes bypass RLS ─────────────────────────────
const supabase = createClient(
  process.env.VITE_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.VITE_SUPABASE_ANON_KEY!
);

const transporter = nodemailer.createTransport({
  host:   process.env.SMTP_HOST || 'smtp.gmail.com',
  port:   parseInt(process.env.SMTP_PORT || '587'),
  secure: process.env.SMTP_SECURE === 'true',
  auth: {
    user: process.env.SMTP_USER,
    pass: process.env.SMTP_PASS,
  },
});

export default async function handler(req: VercelRequest, res: VercelResponse) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { email } = req.body;
  if (!email) return res.status(400).json({ error: 'Email is required' });

  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) {
    return res.status(500).json({ error: 'Email service not configured. Set SMTP_USER and SMTP_PASS.' });
  }

  // Check if student already exists with this email
  const { data: existing } = await supabase
    .from('students')
    .select('id')
    .eq('email', email)
    .maybeSingle();

  if (existing) {
    return res.status(400).json({ error: 'An account with this email already exists.' });
  }

  // Generate OTP — use ':signup' namespace to avoid colliding with login OTPs
  const code      = Math.floor(100000 + Math.random() * 900000).toString();
  const otpEmail  = email + ':signup';
  const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString(); // 10 min

  await supabase.from('otp_codes').delete().eq('email', otpEmail);
  const { error: otpError } = await supabase
    .from('otp_codes')
    .insert({ email: otpEmail, code, expires_at: expiresAt });

  if (otpError) {
    console.error('Supabase OTP error:', otpError);
    return res.status(500).json({ error: 'Failed to save verification code. Please try again.' });
  }

  // Send email
  try {
    await transporter.sendMail({
      from:    `"PSS Trust" <${process.env.SMTP_USER}>`,
      to:      email,
      subject: 'Verify your email - PSS Trust Registration',
      html: `
        <div style="font-family:sans-serif;padding:20px;max-width:600px;margin:0 auto;border:1px solid #eee;border-radius:10px;">
          <h2 style="color:#0f172a;text-align:center;">Email Verification</h2>
          <p style="color:#475569;font-size:15px;line-height:1.6;">
            Thank you for registering with PSS Trust. Use the code below to verify your email address:
          </p>
          <div style="background:#f8fafc;padding:24px;border-radius:8px;text-align:center;margin:24px 0;">
            <span style="font-size:36px;font-weight:bold;letter-spacing:8px;color:#059669;">${code}</span>
          </div>
          <p style="color:#64748b;font-size:14px;text-align:center;">
            This code expires in <strong>10 minutes</strong>.
          </p>
          <hr style="border:0;border-top:1px solid #eee;margin:20px 0;" />
          <p style="color:#94a3b8;font-size:12px;text-align:center;">
            If you didn't request this, please ignore this email.
          </p>
        </div>
      `
    });
  } catch (err) {
    console.error('Email send error:', err);
    return res.status(500).json({ error: 'Failed to send verification email. Check SMTP settings.' });
  }

  return res.json({ success: true });
}
