import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { makeToken, ssoEmail, verifyToken } from './_sso-token.js'

const SECRET = 'test-secret-1234567890'
const now = 1_800_000_000

describe('SSO links', () => {
  it('accepts a fresh, correctly signed link', () => {
    const t = makeToken({ u: 'Somchai', n: 'นายสมชาย ใจดี', exp: now + 120, nonce: 'abcdefgh123' }, SECRET)
    expect(verifyToken(t, SECRET, now)).toEqual({ ok: true, claims: { username: 'somchai', name: 'นายสมชาย ใจดี', exp: now + 120, nonce: 'abcdefgh123' } })
  })

  it('refuses tampered, expired, wrong-secret and overly long-lived links', () => {
    const good = makeToken({ u: 'somchai', exp: now + 120, nonce: 'abcdefgh123' }, SECRET)
    const [body, sig] = good.split('.')
    const forged = makeToken({ u: 'admin', exp: now + 120, nonce: 'abcdefgh123' }, SECRET).split('.')[0] + '.' + sig
    expect(verifyToken(forged, SECRET, now).ok).toBe(false)
    expect(verifyToken(`${body}.${sig}x`, SECRET, now).ok).toBe(false)
    expect(verifyToken(good, 'other-secret', now).ok).toBe(false)
    expect(verifyToken(good, SECRET, now + 121)).toMatchObject({ ok: false, error: expect.stringContaining('หมดอายุ') })
    expect(verifyToken(makeToken({ u: 'x', exp: now + 86400, nonce: 'abcdefgh123' }, SECRET), SECRET, now).ok).toBe(false)
    expect(verifyToken(null, SECRET, now).ok).toBe(false)
    expect(verifyToken('garbage', SECRET, now).ok).toBe(false)
  })

  it('maps usernames to sign-in e-mails the same way admin-made accounts do', () => {
    expect(ssoEmail('Somchai')).toBe('somchai@scantest.local')
    expect(ssoEmail('kru.a@school.ac.th')).toBe('kru.a@school.ac.th')
    expect(ssoEmail('ครูสมชาย')).toMatch(/^sso-[0-9a-f]{20}@scantest\.local$/)
    expect(ssoEmail('ครูสมชาย')).toBe(ssoEmail('ครูสมชาย'))
  })

  it('verifies links made by the Django module (Python)', () => {
    const py = fileURLToPath(new URL('../integrations/django/scantest_sso.py', import.meta.url))
    const script = `
import importlib.util, sys
spec = importlib.util.spec_from_file_location("m", sys.argv[1]); m = importlib.util.module_from_spec(spec); spec.loader.exec_module(m)
print(m.make_scantest_url("Kru.Somsri", "นางสาวสมศรี มั่นคง", sys.argv[2], "https://example.app/", now=${now}))`
    const url = execFileSync('python3', ['-I', '-c', script, py, SECRET], { encoding: 'utf8' }).trim()
    expect(url.startsWith('https://example.app/api/sso?t=')).toBe(true)
    const res = verifyToken(new URL(url).searchParams.get('t'), SECRET, now)
    expect(res).toMatchObject({ ok: true, claims: { username: 'kru.somsri', name: 'นางสาวสมศรี มั่นคง', exp: now + 120 } })
  })
})
