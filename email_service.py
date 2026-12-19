"""Transactional email helper (Resend HTTPS API or SMTP) with safe local-dev fallback."""

from __future__ import annotations

import http.client
import json
import logging
import os
import smtplib
import ssl
from email.message import EmailMessage

import certifi

logger = logging.getLogger("blutrix.email")


def _build_ssl_context() -> ssl.SSLContext:
    return ssl.create_default_context(cafile=certifi.where())


def is_email_configured() -> bool:
    return bool(os.environ.get("RESEND_API_KEY", "").strip() or os.environ.get("SMTP_HOST", "").strip())


def _send_via_resend(to_email: str, subject: str, html_body: str, text_body: str) -> bool:
    api_key = os.environ.get("RESEND_API_KEY", "").strip()
    sender = os.environ.get("EMAIL_FROM", "").strip() or "Blutrix Store Insights <onboarding@resend.dev>"
    payload = json.dumps(
        {
            "from": sender,
            "to": [to_email],
            "subject": subject,
            "html": html_body,
            "text": text_body,
        }
    ).encode("utf-8")

    conn = http.client.HTTPSConnection("api.resend.com", timeout=15, context=_build_ssl_context())
    try:
        conn.request(
            "POST",
            "/emails",
            body=payload,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": "application/json",
            },
        )
        resp = conn.getresponse()
        body = resp.read().decode("utf-8", errors="replace")
        if 200 <= resp.status < 300:
            return True
        logger.error("Resend API error (%s): %s", resp.status, body)
        return False
    finally:
        conn.close()


def _send_via_smtp(to_email: str, subject: str, html_body: str, text_body: str) -> bool:
    host = os.environ.get("SMTP_HOST", "").strip()
    port = int(os.environ.get("SMTP_PORT", "587"))
    username = os.environ.get("SMTP_USER", "").strip()
    password = os.environ.get("SMTP_PASSWORD", "").strip()
    sender = os.environ.get("EMAIL_FROM", "").strip() or username or "no-reply@blutrix.local"

    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = sender
    msg["To"] = to_email
    msg.set_content(text_body)
    msg.add_alternative(html_body, subtype="html")

    ctx = _build_ssl_context()
    if port == 465:
        with smtplib.SMTP_SSL(host, port, timeout=15, context=ctx) as server:
            if username and password:
                server.login(username, password)
            server.send_message(msg)
    else:
        with smtplib.SMTP(host, port, timeout=15) as server:
            server.starttls(context=ctx)
            if username and password:
                server.login(username, password)
            server.send_message(msg)
    return True


def send_password_reset_email(
    to_email: str,
    reset_token: str,
    reset_url: str | None = None,
    ttl_minutes: int = 30,
) -> dict[str, str | bool]:
    """Send a password reset email via Resend or SMTP. Falls back to server log if unconfigured."""
    subject = "Reset your Blutrix Store Insights password"
    link_block_text = f"Reset link:\n{reset_url}\n\n" if reset_url else ""
    text_body = (
        "You requested a password reset for your Blutrix Store Insights account.\n\n"
        f"{link_block_text}"
        f"Reset code: {reset_token}\n\n"
        f"This link and code expire in {ttl_minutes} minutes. "
        "If you did not request this, you can safely ignore this email."
    )

    button_html = (
        f'<p style="margin:24px 0;">'
        f'<a href="{reset_url}" style="background:#1f5c45;color:#ffffff;padding:12px 20px;'
        f'border-radius:8px;text-decoration:none;font-weight:600;display:inline-block;">'
        f"Reset password</a></p>"
        if reset_url
        else ""
    )
    html_body = (
        '<div style="font-family:-apple-system,BlinkMacSystemFont,Segoe UI,sans-serif;'
        'color:#17211d;max-width:520px;margin:0 auto;line-height:1.5;">'
        '<h2 style="margin-bottom:8px;">Reset your password</h2>'
        "<p>We received a request to reset the password for your <strong>Blutrix Store Insights</strong> account.</p>"
        f"{button_html}"
        f'<p style="font-size:13px;color:#5b6963;">Or paste this reset code on the sign-in page:<br/>'
        f'<code style="background:#f4f6f5;padding:4px 8px;border-radius:6px;font-size:13px;">{reset_token}</code></p>'
        f'<p style="font-size:12px;color:#5b6963;margin-top:20px;">This request expires in {ttl_minutes} minutes. '
        "If you didn't ask to reset your password, you can ignore this email.</p>"
        "</div>"
    )

    if os.environ.get("RESEND_API_KEY", "").strip():
        try:
            ok = _send_via_resend(to_email, subject, html_body, text_body)
            return {"sent": ok, "provider": "resend"}
        except Exception as exc:
            logger.error("Failed to send password reset via Resend: %s", exc)
            return {"sent": False, "provider": "resend"}

    if os.environ.get("SMTP_HOST", "").strip():
        try:
            ok = _send_via_smtp(to_email, subject, html_body, text_body)
            return {"sent": ok, "provider": "smtp"}
        except Exception as exc:
            logger.error("Failed to send password reset via SMTP: %s", exc)
            return {"sent": False, "provider": "smtp"}

    logger.warning(
        "Email provider not configured (set RESEND_API_KEY or SMTP_HOST). "
        "Password reset token for %s: %s (URL: %s)",
        to_email,
        reset_token,
        reset_url or "none",
    )
    return {"sent": False, "provider": "console"}
