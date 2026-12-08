"""Official Meta WhatsApp Cloud API unit tests (offline, deterministic)."""

import hashlib
import hmac
import secrets

from services import whatsapp_cloud_svc

TOKEN = "EAAG_" + secrets.token_hex(12)
SECRET = secrets.token_hex(16)


class Answer:
    def __init__(self, status=200, body=None):
        self.status_code = status
        self._body = {"messages": [{"id": "wamid.HBgLMzM2MTIzNDU2NzgVAgARGBI="}]} if body is None else body

    def json(self):
        return self._body


class Recorder:
    def __init__(self, reply):
        self.reply, self.calls = reply, []

    def __call__(self, url, **kwargs):
        self.calls.append({"url": url, **kwargs})
        return self.reply


def test_send_template_and_text_via_meta_cloud_api(monkeypatch):
    monkeypatch.setenv("WHATSAPP_ACCESS_TOKEN", TOKEN)
    monkeypatch.setenv("WHATSAPP_PHONE_NUMBER_ID", "1234567890")
    monkeypatch.setenv("OUTREACH_SANDBOX", "true")
    monkeypatch.setenv("OUTREACH_LIVE_PHONES", "+33612345678")

    rec = Recorder(Answer())
    res = whatsapp_cloud_svc.send_whatsapp(
        "+33612345678",
        "Bonjour",
        template_name="plantiers_intro",
        template_language="fr",
        template_params=["Alice"],
        post=rec,
    )
    assert res["status"] == "sent" and res["provider"] == "whatsapp_cloud"
    assert res["provider_id"].startswith("wamid.")
    call = rec.calls[0]
    assert call["url"] == f"{whatsapp_cloud_svc.GRAPH_ROOT}/1234567890/messages"
    assert call["json"]["type"] == "template"
    assert call["json"]["to"] == "33612345678"
    assert call["json"]["template"]["name"] == "plantiers_intro"


def test_sandbox_refuses_unlisted_phone_without_calling_meta(monkeypatch):
    monkeypatch.setenv("WHATSAPP_ACCESS_TOKEN", TOKEN)
    monkeypatch.setenv("WHATSAPP_PHONE_NUMBER_ID", "1234567890")
    monkeypatch.setenv("OUTREACH_SANDBOX", "true")
    monkeypatch.setenv("OUTREACH_LIVE_PHONES", "+33600000001")
    rec = Recorder(Answer())
    res = whatsapp_cloud_svc.send_whatsapp("+33699999999", "Bonjour", post=rec)
    assert res["status"] == "failed" and "OUTREACH_LIVE_PHONES" in res["error"] and rec.calls == []


def test_webhook_hmac_sha256_and_challenge():
    body = b'{"entry":[{"changes":[{"value":{"statuses":[]}}]}]}'
    sig = "sha256=" + hmac.new(SECRET.encode(), body, hashlib.sha256).hexdigest()
    assert whatsapp_cloud_svc.verify_webhook_signature(body, sig, SECRET)
    assert not whatsapp_cloud_svc.verify_webhook_signature(body, "sha256=deadbeef", SECRET)
    assert whatsapp_cloud_svc.verify_challenge("subscribe", "tok1", "12345", "tok1") == "12345"
    assert whatsapp_cloud_svc.verify_challenge("subscribe", "wrong", "12345", "tok1") is None
