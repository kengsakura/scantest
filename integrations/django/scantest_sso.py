"""
ปุ่ม "ระบบตรวจข้อสอบ (ScanTest)" สำหรับเว็บ Django ของโรงเรียน
ครูที่ล็อกอินเว็บนี้อยู่แล้ว กดแล้วเข้า ScanTest ในบัญชีตัวเองทันที ไม่ต้องล็อกอินซ้ำ

ติดตั้ง:
1. คัดลอกไฟล์นี้ไปไว้ในแอปใดก็ได้ของโปรเจกต์ เช่น  myapp/scantest_sso.py
2. settings.py
       SCANTEST_URL = "https://scantest-taupe.vercel.app"
       SCANTEST_SSO_SECRET = os.environ["SCANTEST_SSO_SECRET"]   # ค่าเดียวกับ SSO_SECRET ใน Vercel (อย่า commit)
3. urls.py
       from myapp import scantest_sso
       urlpatterns += [path("scantest/", scantest_sso.go_to_scantest, name="scantest")]
4. ในเทมเพลต
       <a href="{% url 'scantest' %}" target="_blank">ระบบตรวจข้อสอบ</a>

ลิงก์ที่สร้างหมดอายุใน 2 นาทีและใช้ได้ครั้งเดียว ไม่มีรหัสผ่านอยู่ในลิงก์
"""
import base64
import hashlib
import hmac
import json
import secrets
import time

LINK_LIFETIME_SECONDS = 120


def _b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def make_scantest_url(username: str, full_name: str, secret: str, base_url: str, now: float | None = None) -> str:
    """Signed one-time sign-in link for ScanTest (no Django needed, easy to test)."""
    claims = {
        "u": username,
        "n": full_name or username,
        "exp": int(now if now is not None else time.time()) + LINK_LIFETIME_SECONDS,
        "nonce": secrets.token_urlsafe(16),
    }
    body = _b64url(json.dumps(claims, ensure_ascii=False, separators=(",", ":")).encode("utf-8"))
    sig = _b64url(hmac.new(secret.encode("utf-8"), body.encode("ascii"), hashlib.sha256).digest())
    return f"{base_url.rstrip('/')}/api/sso?t={body}.{sig}"


def go_to_scantest(request):
    """Django view: send the signed-in teacher to ScanTest, already signed in."""
    from django.conf import settings
    from django.contrib.auth.views import redirect_to_login
    from django.http import HttpResponseForbidden
    from django.shortcuts import redirect

    if not request.user.is_authenticated:
        return redirect_to_login(request.get_full_path())
    # ถ้าเว็บมีผู้ใช้ที่ไม่ใช่ครู (เช่น นักเรียน) ให้กันไว้ตรงนี้ เช่น:
    # if not request.user.groups.filter(name="ครู").exists():
    #     return HttpResponseForbidden("เฉพาะครู")
    if not getattr(settings, "SCANTEST_SSO_SECRET", ""):
        return HttpResponseForbidden("ยังไม่ได้ตั้งค่า SCANTEST_SSO_SECRET")

    user = request.user
    url = make_scantest_url(
        username=user.get_username(),
        full_name=user.get_full_name(),
        secret=settings.SCANTEST_SSO_SECRET,
        base_url=settings.SCANTEST_URL,
    )
    return redirect(url)
