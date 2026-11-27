/**
 * api/health.js — Lightweight healthcheck endpoint (safe for public production exposure).
 */
module.exports = async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
  res.setHeader('Content-Type', 'application/json');

  const checks = {};

  try { require('@supabase/supabase-js'); checks.supabase_module = 'OK'; }
  catch (_) { checks.supabase_module = 'FAIL'; }

  try { require('jsonwebtoken'); checks.jwt_module = 'OK'; }
  catch (_) { checks.jwt_module = 'FAIL'; }

  try { require('pizzip'); checks.pizzip_module = 'OK'; }
  catch (_) { checks.pizzip_module = 'FAIL'; }

  try { require('docxtemplater'); checks.docxtemplater_module = 'OK'; }
  catch (_) { checks.docxtemplater_module = 'FAIL'; }

  try { require('xlsx'); checks.xlsx_module = 'OK'; }
  catch (_) { checks.xlsx_module = 'FAIL'; }

  checks.supabase_configured = Boolean(
    (process.env.SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL) &&
    (process.env.SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_ANON_KEY)
  );
  checks.auth_secret_configured = Boolean(
    process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET || process.env.JWT_SECRET
  );

  res.status(200).json({ status: 'OK', timestamp: new Date().toISOString(), checks });
};
