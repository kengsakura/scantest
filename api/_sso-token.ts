/**
 * Single sign-on links from the school's Django site.
 *
 * The Django site signs a small JSON payload with a secret shared with this app:
 *   token = base64url(JSON{ u, n, exp, nonce }) + "." + base64url(HMAC-SHA256(secret, first part))
 * u = username, n = display name, exp = unix seconds when the link stops working,
 * nonce = random string so each link can be used only once.
 */
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'

export interface SsoClaims {
  username: string
  name: string
  exp: number
  nonce: string
}

/** Links older than this are refused even if their own exp is later (clock skew / misconfiguration guard). */
export const MAX_LIFETIME_S = 10 * 60

const b64url = (buf: Buffer) => buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')

export function sign(body: string, secret: string): string {
  return b64url(createHmac('sha256', secret).update(body).digest())
}

/** Make a token the way the Django side does (used in tests and for trying the flow by hand). */
export function makeToken(claims: { u: string; n?: string; exp: number; nonce: string }, secret: string): string {
  const body = b64url(Buffer.from(JSON.stringify(claims), 'utf8'))
  return `${body}.${sign(body, secret)}`
}

export type VerifyResult = { ok: true; claims: SsoClaims } | { ok: false; error: string }

export function verifyToken(token: string | null, secret: string, nowS = Math.floor(Date.now() / 1000)): VerifyResult {
  if (!token) return { ok: false, error: 'ลิงก์ไม่ครบ' }
  const [body, sig, extra] = token.split('.')
  if (!body || !sig || extra !== undefined) return { ok: false, error: 'ลิงก์ไม่ถูกต้อง' }

  const expected = Buffer.from(sign(body, secret))
  const given = Buffer.from(sig)
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return { ok: false, error: 'ลายเซ็นของลิงก์ไม่ถูกต้อง' }

  let raw: { u?: unknown; n?: unknown; exp?: unknown; nonce?: unknown }
  try {
    raw = JSON.parse(Buffer.from(body.replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8'))
  } catch {
    return { ok: false, error: 'ลิงก์ไม่ถูกต้อง' }
  }
  const username = typeof raw.u === 'string' ? raw.u.trim().toLowerCase() : ''
  const exp = typeof raw.exp === 'number' ? raw.exp : NaN
  const nonce = typeof raw.nonce === 'string' ? raw.nonce : ''
  if (!username || username.length > 150) return { ok: false, error: 'ลิงก์ไม่มีชื่อผู้ใช้' }
  if (!Number.isFinite(exp) || exp < nowS) return { ok: false, error: 'ลิงก์หมดอายุแล้ว กลับไปกดจากเว็บโรงเรียนอีกครั้ง' }
  if (exp > nowS + MAX_LIFETIME_S) return { ok: false, error: 'ลิงก์มีอายุยาวเกินไป (ตรวจเวลาเครื่องเซิร์ฟเวอร์)' }
  if (nonce.length < 8 || nonce.length > 100) return { ok: false, error: 'ลิงก์ไม่ถูกต้อง' }
  const name = typeof raw.n === 'string' && raw.n.trim() ? raw.n.trim().slice(0, 200) : username
  return { ok: true, claims: { username, name, exp, nonce } }
}

/**
 * Supabase signs people in by e-mail. Usernames that are already e-mail addresses are
 * used as they are; simple names get the same "@scantest.local" domain as accounts the
 * admin creates (so a teacher made by hand is matched too); anything else (e.g. Thai
 * characters) gets a stable made-up address.
 */
export function ssoEmail(username: string): string {
  const u = username.trim().toLowerCase()
  if (/^[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}$/.test(u)) return u
  if (/^[a-z0-9._+-]+$/.test(u)) return `${u}@scantest.local`
  return `sso-${createHash('sha256').update(u).digest('hex').slice(0, 20)}@scantest.local`
}
