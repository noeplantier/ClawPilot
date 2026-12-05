"""The live checks, replayed offline: no socket is opened and no secret is returned."""

import imaplib
import secrets
import smtplib

import pytest
import requests

from services import ai_svc, imap_svc
from services import integration_checks as checks
from services import registry_svc, sendgrid_svc, smtp_svc, twilio_svc

PASSWORD = "pw-" + "x" * 12  # runtime-built, not a credential


@pytest.fixture(autouse=True)
def no_network(monkeypatch):
    import socket

    def refuse(*a, **k):
        raise AssertionError("network access in a unit test")

    monkeypatch.setattr(socket, "create_connection", refuse)
    monkeypatch.setattr(socket.socket, "connect", refuse)


def test_database_result_shapes():
    ok = checks.database(7, None)
    assert ok["outcome"] == "passed" and ok["latency_ms"] == 7
    bad = checks.database(None, "down")
    assert bad["outcome"] == "failed" and bad["ok"] is False


def test_osm_passes_when_any_server_answers_and_fails_when_none_does():
    answers = iter([{"host": "a", "ok": False, "error": "TimeoutError: x"}, {"host": "b", "ok": True, "ms": 120}])
    seen = []

    def probe(endpoint):
        seen.append(endpoint)
        return next(answers, {"host": "z", "ok": False, "status": 504})

    result = checks.osm(probe)
    assert result["outcome"] == "passed" and "b: 120 ms" in result["detail"]
    assert len(seen) >= 2  # every server is probed, one after the other
    down = checks.osm(lambda e: {"host": "h", "ok": False, "status": 504})
    assert down["outcome"] == "failed" and "navigateur" in down["detail"]


def test_registry_respects_the_network_flag(monkeypatch):
    monkeypatch.delenv("FEATURE_EXTERNAL_SOURCES", raising=False)
    called = []
    skipped = checks.registry(lambda p: called.append(p) or {})
    assert skipped["outcome"] == "skipped" and not called
    monkeypatch.setenv("FEATURE_EXTERNAL_SOURCES", "true")
    assert checks.registry(lambda p: {"total_results": 42})["outcome"] == "passed"

    def unavailable(params):
        raise registry_svc.Unavailable("the company registry answered HTTP 429; try again in a minute")

    failed = checks.registry(unavailable)
    assert failed["outcome"] == "failed" and "429" in failed["detail"]


def test_smtp_and_imap_are_skipped_when_incomplete(monkeypatch):
    for name in ("SMTP_HOST", "SMTP_USERNAME", "SMTP_PASSWORD", "IMAP_HOST", "IMAP_USERNAME", "IMAP_PASSWORD"):
        monkeypatch.delenv(name, raising=False)
    assert checks.smtp()["outcome"] == "skipped"
    assert checks.imap()["outcome"] == "skipped"


class FakeSMTP:
    log: list = []
    fail_login = False

    def __init__(self, host, port, timeout=None, context=None):
        self.log = FakeSMTP.log = [("connect", host, port)]

    def ehlo(self):
        self.log.append("ehlo")

    def starttls(self, context=None):
        self.log.append("starttls")

    def login(self, user, password):
        self.log.append("login")
        if FakeSMTP.fail_login:
            raise smtplib.SMTPAuthenticationError(535, f"bad credentials for {password}".encode())

    def send_message(self, *a, **k):
        raise AssertionError("a connection check must never send")

    def sendmail(self, *a, **k):
        raise AssertionError("a connection check must never send")

    def quit(self):
        self.log.append("quit")

    def close(self):
        self.log.append("close")


def smtp_config(security="starttls"):
    return smtp_svc.SmtpConfig(
        host="smtp.example", port=587, username="u@example.test", password=PASSWORD, security=security
    )


def test_smtp_connection_check_signs_in_and_never_sends(monkeypatch):
    FakeSMTP.fail_login = False
    monkeypatch.setattr(smtp_svc.smtplib, "SMTP", FakeSMTP)
    answer = smtp_svc.check_connection(smtp_config())
    assert answer == {"ok": True, "phase": "login", "error": None}
    assert FakeSMTP.log == [("connect", "smtp.example", 587), "ehlo", "starttls", "ehlo", "login", "quit"]


def test_smtp_connection_check_redacts_the_password_from_errors(monkeypatch):
    FakeSMTP.fail_login = True
    monkeypatch.setattr(smtp_svc.smtplib, "SMTP", FakeSMTP)
    answer = smtp_svc.check_connection(smtp_config())
    assert answer["ok"] is False and answer["phase"] == "login" and "535" in answer["error"]
    assert PASSWORD not in answer["error"]


def test_smtp_check_runner_reports_a_failure_with_the_step(monkeypatch):
    monkeypatch.setenv("SMTP_HOST", "smtp.example")
    monkeypatch.setenv("SMTP_USERNAME", "u@example.test")
    monkeypatch.setenv("SMTP_PASSWORD", PASSWORD)
    monkeypatch.delenv("SMTP_SECURITY", raising=False)
    monkeypatch.delenv("SMTP_PORT", raising=False)
    result = checks.smtp(lambda: {"ok": False, "phase": "starttls", "error": "starttls failed (SMTPNotSupportedError)"})
    assert result["outcome"] == "failed" and "starttls" in result["detail"] and PASSWORD not in result["detail"]
    assert checks.smtp(lambda: {"ok": True, "phase": "login", "error": None})["outcome"] == "passed"


class FakeIMAP:
    log: list = []
    reject = False

    def __init__(self, host, port, ssl_context=None, timeout=None):
        FakeIMAP.log = [("connect", host, port)]

    def login(self, user, password):
        FakeIMAP.log.append("login")
        if FakeIMAP.reject:
            raise imaplib.IMAP4.error(f"[AUTHENTICATIONFAILED] {password}")

    def select(self, folder, readonly=False):
        FakeIMAP.log.append(("select", folder, readonly))
        return "OK", [b"1"]

    def uid(self, *a, **k):
        raise AssertionError("a connection check must not touch messages")

    def close(self):
        FakeIMAP.log.append("close")

    def logout(self):
        FakeIMAP.log.append("logout")


def imap_config():
    return imap_svc.ImapConfig(host="imap.example", username="u@example.test", password=PASSWORD)


def test_imap_connection_check_opens_read_only(monkeypatch):
    FakeIMAP.reject = False
    monkeypatch.setattr(imap_svc.imaplib, "IMAP4_SSL", FakeIMAP)
    assert imap_svc.check_connection(imap_config()) == {"ok": True, "phase": "folder", "error": None}
    assert ("select", "INBOX", True) in FakeIMAP.log  # read-only


def test_imap_connection_check_never_echoes_the_server_text(monkeypatch):
    FakeIMAP.reject = True
    monkeypatch.setattr(imap_svc.imaplib, "IMAP4_SSL", FakeIMAP)
    answer = imap_svc.check_connection(imap_config())
    assert answer["ok"] is False and answer["phase"] == "login" and PASSWORD not in answer["error"]


class _Resp:
    def __init__(self, code):
        self.status_code = code


class _Scopes:
    def __init__(self, code=None, exc=None):
        self.code, self.exc = code, exc

    def get(self):
        if self.exc:
            raise self.exc
        return _Resp(self.code)


class FakeSendGrid:
    def __init__(self, key, code=200, exc=None):
        self.client = type("C", (), {"scopes": _Scopes(code, exc)})()


class _HTTPError(Exception):
    def __init__(self, status_code):
        self.status_code = status_code


def test_sendgrid_check_distinguishes_a_rejected_key_from_an_outage(monkeypatch):
    monkeypatch.setattr(sendgrid_svc, "API_KEY", PASSWORD)
    monkeypatch.setattr(sendgrid_svc, "FROM_EMAIL", "founder@plantiers.com")
    assert checks.sendgrid(lambda key: FakeSendGrid(key))["outcome"] == "passed"
    rejected = checks.sendgrid(lambda key: FakeSendGrid(key, exc=_HTTPError(401)))
    assert rejected["outcome"] == "failed" and "refusé" in rejected["detail"] and PASSWORD not in rejected["detail"]
    outage = checks.sendgrid(lambda key: FakeSendGrid(key, exc=TimeoutError("boom " + PASSWORD)))
    assert outage["outcome"] == "failed" and "TimeoutError" in outage["detail"] and PASSWORD not in outage["detail"]


def test_sendgrid_and_twilio_are_skipped_when_not_configured(monkeypatch):
    monkeypatch.setattr(sendgrid_svc, "API_KEY", None)
    monkeypatch.setattr(twilio_svc, "SID", None)
    assert checks.sendgrid()["outcome"] == "skipped"
    assert checks.twilio()["outcome"] == "skipped"


def test_twilio_check_reads_the_account_and_flags_a_suspended_one(monkeypatch):
    monkeypatch.setattr(twilio_svc, "SID", "AC" + "0" * 32)
    monkeypatch.setattr(twilio_svc, "TOKEN", PASSWORD)

    def client_for(status=None, exc=None):
        class Accounts:
            def __init__(self, sid):
                pass

            def fetch(self):
                if exc:
                    raise exc
                return type("A", (), {"status": status})()

        class Api:
            accounts = staticmethod(lambda sid: Accounts(sid))

        return lambda sid, token: type("T", (), {"api": Api})()

    assert checks.twilio(client_for("active"))["outcome"] == "passed"
    assert "suspended" in checks.twilio(client_for("suspended"))["detail"]
    rejected = checks.twilio(client_for(exc=_HTTPError(401)))
    assert rejected["outcome"] == "failed" and "refusé" in rejected["detail"] and PASSWORD not in rejected["detail"]


AI_KEY = "k-" + secrets.token_hex(8)  # runtime-built, not a credential


class _Models:
    def __init__(self, status=200, ids=("openai/gpt-oss-120b",), body=None):
        self.status_code = status
        self._body = body if body is not None else {"data": [{"id": i} for i in ids]}

    def json(self):
        if isinstance(self._body, Exception):
            raise self._body
        return self._body


@pytest.fixture()
def ai_env(monkeypatch):
    for name in ("AI_PROVIDER", "AI_API_KEY", "AI_MODEL", "AI_BASE_URL", "AI_MODEL_LIGHT"):
        monkeypatch.delenv(name, raising=False)
    monkeypatch.setenv("AI_PROVIDER", "groq")
    monkeypatch.setenv("AI_API_KEY", AI_KEY)


def test_ai_is_skipped_when_not_configured_and_nothing_is_asked(monkeypatch):
    for name in ("AI_PROVIDER", "AI_API_KEY"):
        monkeypatch.delenv(name, raising=False)

    def ask(*a, **k):
        raise AssertionError("asked a provider that is not configured")

    out = checks.ai(get=ask)
    assert out["outcome"] == "skipped" and "AI_PROVIDER" in out["detail"]


def test_ai_passes_when_the_key_works_and_the_model_exists_and_generates_nothing(ai_env):
    seen = {}

    def get(url, **kwargs):
        seen.update(url=url, **kwargs)
        return _Models()

    out = checks.ai(get=get)
    assert out["outcome"] == "passed" and "Rien n'a été généré" in out["detail"] and AI_KEY not in out["detail"]
    assert (
        seen["url"] == "https://api.groq.com/openai/v1/models"
        and seen["headers"]["Authorization"] == f"Bearer {AI_KEY}"
    )
    assert seen["allow_redirects"] is False


def test_ai_reads_a_model_list_where_names_carry_a_prefix(monkeypatch, ai_env):
    monkeypatch.setenv("AI_PROVIDER", "gemini")
    out = checks.ai(get=lambda *a, **k: _Models(ids=("models/gemini-2.5-flash", "models/other")))
    assert out["outcome"] == "passed" and "gemini-2.5-flash" in out["detail"]


def test_ai_fails_when_the_model_is_not_offered_and_says_which_variable_to_change(ai_env):
    out = checks.ai(get=lambda *a, **k: _Models(ids=("another-model",)))
    assert out["outcome"] == "failed" and "AI_MODEL" in out["detail"]


def test_a_retired_model_is_answered_with_the_chat_models_the_key_can_really_use(monkeypatch, ai_env):
    monkeypatch.setenv("AI_MODEL", "llama-3.3-70b-versatile")
    listed = (
        "whisper-large-v3",
        "openai/gpt-oss-20b",
        "meta-llama/llama-guard-4-12b",
        "openai/gpt-oss-120b",
        "playai-tts",
    )
    out = checks.ai(get=lambda *a, **k: _Models(ids=listed))
    assert out["outcome"] == "failed" and "llama-3.3-70b-versatile" in out["detail"]
    assert out["detail"].endswith(
        "Donnez à AI_MODEL l'un de ceux qu'il propose : openai/gpt-oss-120b, openai/gpt-oss-20b."
    )
    assert AI_KEY not in out["detail"]


def test_a_long_model_list_is_cut_and_counted():
    ids = {f"model-{n:02d}" for n in range(12)} | {"whisper-1"}
    assert checks.chat_models(ids)[:2] == ["model-00", "model-01"] and len(checks.chat_models(ids)) == 12


@pytest.mark.parametrize(
    "reply,words",
    [
        (_Models(status=401), "a refusé la clé (HTTP 401)"),
        (_Models(status=403), "a refusé la clé (HTTP 403)"),
        (_Models(status=500), "a répondu HTTP 500"),
        (requests.Timeout(AI_KEY), "n'a pas répondu à temps"),
        (requests.ConnectionError(AI_KEY), "injoignable (ConnectionError)"),
    ],
)
def test_ai_failures_are_explained_without_the_key(ai_env, reply, words):
    def get(*a, **k):
        if isinstance(reply, Exception):
            raise reply
        return reply

    out = checks.ai(get=get)
    assert out["outcome"] == "failed" and words in out["detail"] and AI_KEY not in out["detail"]


def test_ai_passes_without_a_model_check_when_the_list_has_an_unexpected_shape(ai_env):
    assert checks.ai(get=lambda *a, **k: _Models(body=ValueError("not json")))["outcome"] == "passed"
    assert ai_svc.config() is not None


BREVO_KEY = "xkeysib-" + "0" * 16  # a placeholder shape, never a real key


class _Answer:
    def __init__(self, status):
        self.status_code = status

    def json(self):
        return {"email": "founder@plantiers.com", "companyName": "Plantiers"}


def test_brevo_is_skipped_without_a_key_and_nothing_is_asked(monkeypatch):
    monkeypatch.delenv("BREVO_API_KEY", raising=False)

    def ask(*a, **k):
        raise AssertionError("asked Brevo without a key")

    assert checks.brevo(get=ask)["outcome"] == "skipped"


def test_brevo_reads_the_account_sends_nothing_and_echoes_nothing_of_it(monkeypatch):
    monkeypatch.setenv("BREVO_API_KEY", BREVO_KEY)
    seen = {}

    def get(url, **kwargs):
        seen.update(url=url, **kwargs)
        return _Answer(200)

    out = checks.brevo(get=get)
    assert out["outcome"] == "passed" and "Rien n'a été envoyé" in out["detail"]
    assert seen["url"] == "https://api.brevo.com/v3/account" and seen["headers"]["api-key"] == BREVO_KEY
    assert seen["allow_redirects"] is False
    assert BREVO_KEY not in out["detail"] and "founder@" not in out["detail"] and "Plantiers" not in out["detail"]


@pytest.mark.parametrize(
    "reply,words",
    [
        (_Answer(401), "a refusé la clé (HTTP 401)"),
        (_Answer(500), "a répondu HTTP 500"),
        (requests.Timeout(), "à temps"),
    ],
)
def test_brevo_failures_are_explained_without_the_key(monkeypatch, reply, words):
    monkeypatch.setenv("BREVO_API_KEY", BREVO_KEY)

    def get(*a, **k):
        if isinstance(reply, Exception):
            raise reply
        return reply

    out = checks.brevo(get=get)
    assert out["outcome"] == "failed" and words in out["detail"] and BREVO_KEY not in out["detail"]


RESEND_KEY = "re_" + secrets.token_hex(8)  # runtime-built, not a credential


class _Resend:
    def __init__(self, status, body=None):
        self.status_code = status
        self._body = body

    def json(self):
        if self._body is None:
            raise ValueError("no JSON")
        return self._body


ACCOUNT = {
    "object": "list",
    "data": [
        {"id": "d1", "name": "other-client.example", "status": "verified", "region": "eu-west-1"},
        {"id": "d2", "name": "plantiers.com", "status": "verified", "region": "eu-west-1"},
    ],
}


@pytest.fixture
def resend_env(monkeypatch):
    monkeypatch.setenv("RESEND_API_KEY", RESEND_KEY)
    monkeypatch.setenv("OUTREACH_SENDER_EMAIL", "Founder@Plantiers.com")


def _resend_with(reply, seen=None):
    def get(url, **kwargs):
        if seen is not None:
            seen.update(url=url, **kwargs)
        if isinstance(reply, Exception):
            raise reply
        return reply

    return get


def test_resend_is_skipped_without_a_key_and_nothing_is_asked(monkeypatch):
    monkeypatch.delenv("RESEND_API_KEY", raising=False)

    def ask(*a, **k):
        raise AssertionError("asked Resend without a key")

    assert checks.resend(get=ask)["outcome"] == "skipped"


def test_resend_reads_the_domains_sends_nothing_and_reports_only_the_senders_domain(resend_env):
    seen = {}
    out = checks.resend(get=_resend_with(_Resend(200, ACCOUNT), seen))
    assert out["outcome"] == "passed" and "plantiers.com" in out["detail"] and "est vérifié" in out["detail"]
    assert "Rien n'a été envoyé" in out["detail"]
    assert seen["url"] == "https://api.resend.com/domains" and seen["allow_redirects"] is False
    assert seen["headers"]["Authorization"] == f"Bearer {RESEND_KEY}"
    assert RESEND_KEY not in out["detail"] and "other-client" not in out["detail"] and "d2" not in out["detail"]


@pytest.mark.parametrize(
    "rows,words",
    [
        ([{"name": "plantiers.com", "status": "pending"}], "pas encore vérifié (état : pending)"),
        ([{"name": "plantiers.com", "status": "<script>"}], "pas encore vérifié (état : unknown)"),
        ([{"name": "other-client.example", "status": "verified"}], "n'est pas dans ce compte Resend"),
    ],
)
def test_an_unverified_or_absent_sender_domain_is_a_failure_that_says_what_to_do(resend_env, rows, words):
    out = checks.resend(get=_resend_with(_Resend(200, {"data": rows})))
    assert out["outcome"] == "failed" and words in out["detail"] and "Resend refuse tous les messages" in out["detail"]
    assert "other-client" not in out["detail"] and "<script>" not in out["detail"]


def test_a_sending_only_key_is_recognised_and_the_domain_left_to_check(resend_env):
    reply = _Resend(401, {"statusCode": 401, "name": "restricted_api_key", "message": "echo founder@plantiers.com"})
    out = checks.resend(get=_resend_with(reply))
    assert out["outcome"] == "passed" and "accès en envoi seulement" in out["detail"]
    assert "Resend > Domains" in out["detail"] and "echo" not in out["detail"]


def test_without_a_sender_the_key_is_proved_and_no_domain_is_claimed(resend_env, monkeypatch):
    monkeypatch.delenv("OUTREACH_SENDER_EMAIL")
    out = checks.resend(get=_resend_with(_Resend(200, ACCOUNT)))
    assert out["outcome"] == "passed" and "aucun domaine d'expéditeur n'a été vérifié" in out["detail"]
    assert "plantiers.com" not in out["detail"]


@pytest.mark.parametrize(
    "reply,words",
    [
        (_Resend(403, {"name": "invalid_api_key", "message": "API key is invalid"}), "a refusé la clé (HTTP 403)"),
        (_Resend(401, {"name": "missing_api_key"}), "a refusé la clé (HTTP 401)"),
        (_Resend(401), "a refusé la clé (HTTP 401)"),
        (_Resend(500, {"name": "internal_server_error"}), "a répondu HTTP 500"),
        (_Resend(200), "illisible"),
        (_Resend(200, {"data": "nope"}), "illisible"),
        (requests.Timeout(), "à temps"),
        (requests.ConnectionError(), "injoignable (ConnectionError)"),
    ],
)
def test_resend_failures_are_explained_without_the_key(resend_env, reply, words):
    out = checks.resend(get=_resend_with(reply))
    assert out["outcome"] == "failed" and words in out["detail"] and RESEND_KEY not in out["detail"]


def test_the_light_model_is_checked_too_and_named_when_the_key_reaches_it(ai_env):
    out = checks.ai(get=lambda *a, **k: _Models(ids=("openai/gpt-oss-120b", "openai/gpt-oss-20b")))
    assert out["outcome"] == "passed" and "et le modèle léger openai/gpt-oss-20b" in out["detail"]


def test_a_missing_light_model_is_not_a_failure_but_says_where_short_messages_go(ai_env):
    out = checks.ai(get=lambda *a, **k: _Models(ids=("openai/gpt-oss-120b", "llama-3.1-8b-instant", "whisper-large")))
    assert out["outcome"] == "passed" and "pas le modèle léger openai/gpt-oss-20b" in out["detail"]
    assert "utiliseront openai/gpt-oss-120b" in out["detail"] and "AI_MODEL_LIGHT" in out["detail"]
    assert "llama-3.1-8b-instant" in out["detail"] and "whisper" not in out["detail"]  # chat models only
    assert "Rien n'a été généré" in out["detail"] and AI_KEY not in out["detail"]


def test_without_a_lighter_model_nothing_about_it_is_claimed(monkeypatch, ai_env):
    monkeypatch.setenv("AI_PROVIDER", "mistral")
    out = checks.ai(get=lambda *a, **k: _Models(ids=("mistral-small-latest",)))
    assert out["outcome"] == "passed" and "light" not in out["detail"]
