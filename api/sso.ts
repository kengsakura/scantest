/**
 * GET /api/sso?t=<token>  —  sign a teacher in from the school's Django site.
 *
 * 1. Check the token's signature, expiry and that it hasn't been used before.
 * 2. Find the ScanTest account with that username (or create a teacher account the
 *    first time, unless SSO_AUTO_CREATE=false).
 * 3. Ask Supabase for a one-time sign-in link for that account and send the browser
 *    there; Supabase signs them in and returns them to the app.
 *
 * Needs two Vercel environment variables (never commit them):
 *   SSO_SECRET                 the same secret the Django site signs with
 *   SUPABASE_SERVICE_ROLE_KEY  Supabase secret key (Project Settings → API keys)
 */
import { randomBytes } from 'node:crypto'
import { createClient } from '@supabase/supabase-js'
import { ssoEmail, verifyToken } from './_sso-token.js'

const SUPABASE_URL = process.env.VITE_SUPABASE_URL || 'https://hldawhdifjiepxyzmpbp.supabase.co'

function page(title: string, message: string, status = 400): Response {
  const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)
  const html = `<!doctype html><html lang="th"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>ScanTest</title><style>body{font-family:system-ui,'Sarabun',sans-serif;background:#f4f6f5;color:#17201d;display:grid;place-items:center;min-height:100vh;margin:0;padding:1rem}
.card{background:#fff;border:1px solid #dfe5e3;border-radius:12px;padding:1.5rem;max-width:420px}h1{font-size:1.2rem;margin:0 0 .5rem}p{color:#5f6b67;margin:0 0 1rem}a{color:#0f766e;font-weight:600}</style></head>
<body><div class="card"><h1>${esc(title)}</h1><p>${esc(message)}</p><a href="/">ไปหน้าเข้าสู่ระบบ ScanTest</a></div></body></html>`
  return new Response(html, { status, headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' } })
}

export async function GET(request: Request): Promise<Response> {
  const secret = process.env.SSO_SECRET
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!secret || !serviceKey) return page('ยังไม่ได้ตั้งค่าการเข้าระบบจากเว็บโรงเรียน', 'ผู้ดูแลระบบต้องตั้ง SSO_SECRET และ SUPABASE_SERVICE_ROLE_KEY ใน Vercel ก่อน', 503)

  const url = new URL(request.url)
  const checked = verifyToken(url.searchParams.get('t'), secret)
  if (!checked.ok) return page('เข้าระบบไม่สำเร็จ', checked.error)
  const { username, name, nonce } = checked.claims

  const admin = createClient(SUPABASE_URL, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } })

  // each link works once: remember its nonce (and forget ones older than a day)
  const used = await admin.from('sso_used_tokens').insert({ nonce })
  if (used.error) {
    if (used.error.code === '23505') return page('ลิงก์นี้ถูกใช้ไปแล้ว', 'กลับไปกดปุ่มจากเว็บโรงเรียนอีกครั้ง')
    console.error('sso nonce', used.error)
    return page('เข้าระบบไม่สำเร็จ', 'ฐานข้อมูลยังไม่พร้อม (ให้ผู้ดูแลระบบรัน supabase/schema.sql ล่าสุด)', 500)
  }
  void admin.from('sso_used_tokens').delete().lt('used_at', new Date(Date.now() - 86_400_000).toISOString())

  // find the account: by username first, then by its sign-in e-mail
  let email = ssoEmail(username)
  const byName = await admin.from('profiles').select('id,email,role').eq('username', username).maybeSingle()
  let profile = byName.data ?? (await admin.from('profiles').select('id,email,role').eq('email', email).maybeSingle()).data

  if (!profile) {
    if (process.env.SSO_AUTO_CREATE === 'false') return page('ยังไม่มีบัญชีใน ScanTest', `ให้ผู้ดูแลระบบสร้างบัญชีชื่อผู้ใช้ ${username} ก่อน`, 403)
    const created = await admin.auth.admin.createUser({
      email,
      password: randomBytes(24).toString('base64url'), // never used: this person always comes in through the school site
      email_confirm: true,
      user_metadata: { full_name: name },
    })
    if (created.error || !created.data.user) {
      console.error('sso create user', created.error)
      return page('สร้างบัญชีไม่สำเร็จ', created.error?.message ?? 'ไม่ทราบสาเหตุ', 500)
    }
    // the sign-up trigger made a profile; make it a teacher (the very first account stays admin)
    const id = created.data.user.id
    const p = await admin.from('profiles').select('role').eq('id', id).maybeSingle()
    const role = p.data?.role === 'admin' ? 'admin' : 'teacher'
    await admin.from('profiles').update({ role, name, username }).eq('id', id)
    profile = { id, email, role }
  }

  if (profile.role === 'pending') return page('บัญชีถูกปิดใช้งาน', 'ติดต่อผู้ดูแลระบบของโรงเรียน', 403)
  email = profile.email

  const link = await admin.auth.admin.generateLink({ type: 'magiclink', email, options: { redirectTo: `${url.origin}/` } })
  const actionLink = link.data?.properties?.action_link
  if (link.error || !actionLink) {
    console.error('sso link', link.error)
    return page('เข้าระบบไม่สำเร็จ', link.error?.message ?? 'สร้างลิงก์เข้าระบบไม่ได้', 500)
  }
  return new Response(null, { status: 302, headers: { location: actionLink, 'cache-control': 'no-store' } })
}
