from fastapi import FastAPI, Request
from fastapi.testclient import TestClient

from services.request_limits import TwilioFormBodyLimitMiddleware

PATH = "/api/webhooks/twilio"


def client(*, max_body_bytes=64 * 1024, max_fields=64):
    app = FastAPI()
    app.add_middleware(
        TwilioFormBodyLimitMiddleware,
        max_body_bytes=max_body_bytes,
        max_fields=max_fields,
    )

    @app.post(PATH)
    async def twilio(request: Request):
        return dict(await request.form())

    return TestClient(app)


def form_parser_client():
    """Exercise Starlette's own form-parser limits outside the Twilio-only middleware."""
    app = FastAPI()

    @app.post("/form")
    async def parse_form(request: Request):
        return dict(await request.form(max_fields=2, max_part_size=16))

    return TestClient(app)


def test_twilio_form_limits_reject_oversized_body_before_form_parsing():
    response = client(max_body_bytes=16).post(
        PATH,
        content="Body=" + "x" * 20,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    assert response.status_code == 413


def test_twilio_form_limits_reject_too_many_fields():
    response = client(max_fields=2).post(
        PATH,
        content="From=%2B33600000000&Body=hello&MessageSid=SM123",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    assert response.status_code == 413
    assert response.json()["detail"] == "Twilio webhook contains too many form fields"


def test_twilio_webhook_accepts_bounded_urlencoded_fields():
    response = client().post(
        PATH,
        content="From=%2B33600000000&Body=hello",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    assert response.status_code == 200
    assert response.json() == {"From": "+33600000000", "Body": "hello"}


def test_twilio_webhook_rejects_multipart_requests():
    response = client().post(PATH, files={"Body": (None, "hello")})
    assert response.status_code == 415


def test_urlencoded_parser_enforces_max_fields():
    response = form_parser_client().post("/form", data={"first": "1", "second": "2", "third": "3"})

    assert response.status_code == 400


def test_multipart_parser_enforces_non_file_part_size():
    response = form_parser_client().post("/form", files={"Body": (None, "x" * 32)})

    assert response.status_code == 400
