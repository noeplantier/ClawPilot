"""The integration catalogue: pure, offline. Statuses follow the facts, and only variable names are ever exposed."""

import pytest

from services.integrations_status import GROUPS, STATUSES, TESTABLE, TRACKED_ENV, Facts, build


def by_id(facts: Facts) -> dict:
    return {i["id"]: i for i in build(facts)["items"]}


NOTHING = Facts(
    database_ok=True,
    database_latency_ms=12,
    database_kind="supabase_session_pooler",
    database_port="5432",
    overpass_hosts=("a.example", "b.example"),
    ai={"key_configured": False, "provider": None, "active": False, "reason": "AI_PROVIDER is not set"},
)


def test_every_entry_has_a_known_group_status_and_unique_id():
    items = build(NOTHING)["items"]
    assert len({i["id"] for i in items}) == len(items) == build(NOTHING)["total"]
    assert {i["group"] for i in items} <= set(GROUPS)
    assert {i["status"] for i in items} <= set(STATUSES)
    assert sum(build(NOTHING)["counts"].values()) == len(items)
    assert {i["id"] for i in items if i["test"] == "server"} <= set(TESTABLE)
    assert {i["id"] for i in items if i["test"] == "browser"} == {"geocoder"}


def test_variables_named_by_an_entry_are_all_tracked():
    for item in build(NOTHING)["items"]:
        assert set(item["env"]) <= set(TRACKED_ENV), item["id"]
        assert set(item["needs"]) <= set(item["env"]) | {"FEATURE_EXTERNAL_SOURCES"}, item["id"]


def test_a_bare_server_reports_what_is_missing_and_fakes_nothing():
    items = by_id(NOTHING)
    assert items["ai"]["status"] == "missing" and items["ai"]["label"] == "DÉSACTIVÉ · RIEN N'EST GÉNÉRÉ"
    assert items["ai"]["needs"] == ["AI_PROVIDER", "AI_API_KEY"] and items["ai"]["test"] == "server"
    assert items["smtp"]["status"] == "missing" and items["smtp"]["needs"] == [
        "SMTP_HOST",
        "SMTP_USERNAME",
        "SMTP_PASSWORD",
    ]
    assert items["sendgrid"]["status"] == "missing" and "RIEN NE PART" in items["sendgrid"]["label"]
    assert items["twilio"]["status"] == "missing" and items["twilio"]["needs"] == [
        "TWILIO_ACCOUNT_SID",
        "TWILIO_AUTH_TOKEN",
    ]
    assert items["sender"]["status"] == "missing" and len(items["sender"]["needs"]) == 4
    assert items["sending_mode"]["status"] == "off" and "SIMULATION" in items["sending_mode"]["label"]
    assert items["registry"]["status"] == "off"
    assert items["database"]["status"] == "ready"
    assert all(
        i["status"] != "ready"
        for i in items.values()
        if i["id"] in {"smtp", "imap", "sendgrid", "twilio", "ai", "sender"}
    )


def test_webhook_signatures_are_not_demanded_before_their_provider_exists():
    items = by_id(NOTHING)
    assert items["twilio_webhook"]["status"] == "off" and items["sendgrid_webhook"]["status"] == "off"
    items = by_id(
        Facts(
            **{
                **NOTHING.__dict__,
                "twilio_configured": True,
                "twilio_signature_ready": True,
                "env_set": frozenset({"TWILIO_AUTH_TOKEN"}),
            }
        )
    )
    assert items["twilio_webhook"]["status"] == "partial" and items["twilio_webhook"]["needs"] == ["TWILIO_WEBHOOK_URL"]
    items = by_id(
        Facts(
            **{
                **NOTHING.__dict__,
                "twilio_configured": True,
                "twilio_signature_ready": True,
                "env_set": frozenset({"TWILIO_AUTH_TOKEN", "TWILIO_WEBHOOK_URL"}),
            }
        )
    )
    assert items["twilio_webhook"]["status"] == "ready"
    items = by_id(Facts(**{**NOTHING.__dict__, "sendgrid_configured": True}))
    assert items["sendgrid_webhook"]["status"] == "partial" and items["sendgrid_webhook"]["needs"] == [
        "SENDGRID_WEBHOOK_PUBLIC_KEY"
    ]


def test_configured_testable_services_are_unchecked_until_a_test_proves_them():
    facts = Facts(
        **{
            **NOTHING.__dict__,
            "smtp_configured": True,
            "smtp_host": "smtp.example",
            "imap_configured": True,
            "imap_host": "imap.example",
            "sendgrid_configured": True,
            "twilio_configured": True,
        }
    )
    items = by_id(facts)
    for name in ("smtp", "imap", "sendgrid", "twilio"):
        assert items[name]["status"] == "unchecked" and items[name]["test"] == "server"
    assert items["smtp"]["needs"] == []


def test_a_set_but_unusable_smtp_is_reported_with_the_missing_names():
    facts = Facts(**{**NOTHING.__dict__, "env_set": frozenset({"SMTP_HOST", "SMTP_USERNAME"})})
    smtp = by_id(facts)["smtp"]
    assert smtp["status"] == "partial" and smtp["needs"] == ["SMTP_PASSWORD"]


def test_twilio_api_key_instead_of_account_sid_is_explained():
    facts = Facts(
        **{
            **NOTHING.__dict__,
            "twilio_sid_is_account": False,
            "env_set": frozenset({"TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN"}),
        }
    )
    twilio = by_id(facts)["twilio"]
    assert twilio["status"] == "partial" and "AC" in twilio["label"]


@pytest.mark.parametrize(
    "patch,status,label",
    [
        ({"kill_switch": True, "live_sending": True}, "blocked", "ARRÊT D'URGENCE"),
        ({"live_sending": True, "smtp_configured": False}, "blocked", "AUCUN CANAL E-MAIL"),
        ({"live_sending": True, "resend_configured": True, "sandbox": True}, "partial", "BAC À SABLE"),
        ({"live_sending": True, "brevo_configured": True, "sandbox": False}, "ready", "VRAIS E-MAILS"),
        ({"live_sending": True, "smtp_configured": True, "sandbox": True}, "partial", "BAC À SABLE"),
        ({"live_sending": True, "smtp_configured": True, "sandbox": False}, "ready", "VRAIS E-MAILS"),
    ],
)
def test_sending_mode_follows_the_safety_switches(patch, status, label):
    item = by_id(Facts(**{**NOTHING.__dict__, **patch}))["sending_mode"]
    assert item["status"] == status and label in item["label"]


def test_ai_is_configured_only_when_a_provider_can_really_be_called_and_says_where_names_go():
    live = {
        "key_configured": True,
        "provider": "groq",
        "model": "llama-3.3-70b-versatile",
        "host": "api.groq.com",
        "active": True,
        "reason": None,
    }
    item = by_id(Facts(**{**NOTHING.__dict__, "ai": live}))["ai"]
    assert item["status"] == "unchecked" and item["test"] == "server" and item["needs"] == []
    assert ("envoyé à", "api.groq.com") in [tuple(f) for f in item["facts"]]
    assert ("modèle.léger", "le même que le principal") in [tuple(f) for f in item["facts"]]  # no light model reported
    light = {**live, "model_light": "openai/gpt-oss-20b"}
    item = by_id(Facts(**{**NOTHING.__dict__, "ai": light}))["ai"]
    assert ("modèle.léger", "openai/gpt-oss-20b") in [tuple(f) for f in item["facts"]]
    assert "AI_MODEL_LIGHT" in item["env"] and "AI_MODEL_LIGHT" in TRACKED_ENV
    assert "L'e-mail et le téléphone, jamais" in item["hint"]  # what leaves the server is said
    no_key = {"key_configured": False, "provider": "groq", "active": False, "reason": "AI_API_KEY is not set"}
    item = by_id(Facts(**{**NOTHING.__dict__, "ai": no_key}))["ai"]
    assert (
        item["status"] == "partial"
        and item["needs"] == ["AI_PROVIDER", "AI_API_KEY"]
        and "AI_API_KEY" in item["summary"]
    )
    custom = {"key_configured": True, "provider": "custom", "active": False, "reason": "AI_BASE_URL is not set"}
    facts = Facts(**{**NOTHING.__dict__, "ai": custom, "env_set": frozenset({"AI_PROVIDER", "AI_API_KEY"})})
    assert by_id(facts)["ai"]["needs"] == ["AI_BASE_URL", "AI_MODEL"]  # a custom provider needs its address and model


@pytest.mark.parametrize(
    "kind,ok,status",
    [
        ("supabase_session_pooler", True, "ready"),
        ("supabase_direct", True, "partial"),
        ("render_postgres", True, "ready"),
        ("supabase_transaction_pooler", True, "ready"),
        ("local", False, "blocked"),
    ],
)
def test_database_status_and_advice_by_host_kind(kind, ok, status):
    item = by_id(Facts(**{**NOTHING.__dict__, "database_kind": kind, "database_ok": ok}))["database"]
    assert item["status"] == status
    assert (item["hint"] is not None) == (kind in {"supabase_direct", "render_postgres", "supabase_transaction_pooler"})


def test_public_url_must_be_a_real_address_in_production():
    def public(**kw):
        return by_id(Facts(**{**NOTHING.__dict__, **kw}))["public_url"]

    assert public(app_env="production", public_base_url=None)["status"] == "blocked"
    assert public(app_env="production", public_base_url="http://localhost:8000")["status"] == "blocked"
    assert public(app_env="production", public_base_url="http://api.example")["status"] == "partial"
    assert public(app_env="production", public_base_url="https://api.example")["status"] == "ready"
    assert public(app_env="development", public_base_url=None)["status"] == "ready"


def test_overpass_cooldown_is_shown_not_hidden():
    some = by_id(Facts(**{**NOTHING.__dict__, "overpass_cooling": ("a.example",)}))["osm"]
    assert some["status"] == "partial" and "1 SUR 2" in some["label"]
    everything = by_id(Facts(**{**NOTHING.__dict__, "overpass_cooling": ("a.example", "b.example")}))["osm"]
    assert "TOUS" in everything["label"]


def test_no_value_can_leak_only_names_and_derived_facts():
    secret = "s3cr3t-value-never-shown"
    facts = Facts(
        **{
            **NOTHING.__dict__,
            "smtp_configured": True,
            "smtp_host": "smtp.example",
            "env_set": frozenset({"SMTP_PASSWORD", "SMTP_HOST", "SMTP_USERNAME"}),
        }
    )
    assert secret not in repr(build(facts))
    assert "SMTP_PASSWORD" in repr(build(facts))  # the name is fine, it is what the user must set


def test_brevo_is_optional_until_its_key_is_set_then_unchecked_until_its_read_only_test_and_sendgrid_is_not_needed():
    bare = by_id(NOTHING)["brevo"]
    assert bare["status"] == "off" and bare["needs"] == ["BREVO_API_KEY"] and bare["test"] == "server"
    facts = Facts(**{**NOTHING.__dict__, "brevo_configured": True, "env_set": frozenset({"BREVO_API_KEY"})})
    items = by_id(facts)
    assert items["brevo"]["status"] == "unchecked" and "n'envoie jamais" in items["brevo"]["hint"]
    assert items["sendgrid"]["label"] == "INUTILE · BREVO EST UTILISÉ"
    assert "brevo" in TESTABLE


def test_resend_is_optional_until_its_key_is_set_then_unchecked_and_used_before_brevo():
    bare = by_id(NOTHING)["resend"]
    assert bare["status"] == "off" and bare["needs"] == ["RESEND_API_KEY"] and bare["test"] == "server"
    assert "RESEND_API_KEY" in TRACKED_ENV and "resend" in TESTABLE
    facts = Facts(
        **{
            **NOTHING.__dict__,
            "resend_configured": True,
            "brevo_configured": True,
            "live_sending": True,
            "env_set": frozenset({"RESEND_API_KEY", "BREVO_API_KEY"}),
        }
    )
    items = by_id(facts)
    assert items["resend"]["status"] == "unchecked" and items["resend"]["needs"] == []
    assert "n'envoie jamais" in items["resend"]["hint"] and "ne veut pas dire livré" in items["resend"]["summary"]
    assert dict(items["resend"]["facts"])["utilisé"] == "en premier"
    assert dict(items["brevo"]["facts"])["utilisé"] == "en réserve : Resend est utilisé en premier"
    assert items["sendgrid"]["label"] == "INUTILE · RESEND EST UTILISÉ"


def test_today_s_ai_usage_is_summed_per_model_and_never_estimated():
    from datetime import datetime, timezone

    from services.credit_gate import ai_usage

    since = datetime(2026, 11, 19, 23, tzinfo=timezone.utc)
    metas = [
        {"action": "draft", "model": "rapide", "ai_model": "openai/gpt-oss-20b", "ai_tokens": 300},
        {"action": "draft", "model": "rapide", "ai_model": "openai/gpt-oss-20b", "ai_tokens": 120},
        {"action": "draft", "model": "equilibre", "ai_model": "openai/gpt-oss-120b"},  # no tokens reported
        {"action": "draft", "model": "equilibre", "ai_model": "openai/gpt-oss-120b", "ai_tokens": True},  # not a count
        {"action": "composer", "model": "equilibre"},  # no AI model recorded: apart, never attributed
    ]
    out = ai_usage(metas, since)
    assert out == {
        "since": since,
        "models": [
            {"ai_model": "openai/gpt-oss-120b", "spends": 2, "tokens": None, "without_tokens": 2},
            {"ai_model": "openai/gpt-oss-20b", "spends": 2, "tokens": 420, "without_tokens": 0},
        ],
        "unattributed": 1,
    }
    assert ai_usage([], since) == {"since": since, "models": [], "unattributed": 0}
