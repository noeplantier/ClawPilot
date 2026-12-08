"""Defense-in-depth request-body limits for provider form webhooks.

Twilio sends a handful of URL-encoded text fields. Patched Starlette form-parser limits protect
general parsing; this narrow middleware also caps the Twilio request before parsing. It does not
read or log request bodies for other endpoints.
"""

from __future__ import annotations

import json
from urllib.parse import parse_qsl

TWILIO_WEBHOOK_PATH = "/api/webhooks/twilio"
DEFAULT_MAX_BODY_BYTES = 64 * 1024
DEFAULT_MAX_FIELDS = 64


class TwilioFormBodyLimitMiddleware:
    """Reject oversized or unexpectedly shaped Twilio form requests before ``Request.form()`` runs."""

    def __init__(
        self,
        app,
        *,
        max_body_bytes: int = DEFAULT_MAX_BODY_BYTES,
        max_fields: int = DEFAULT_MAX_FIELDS,
    ) -> None:
        self.app = app
        self.max_body_bytes = max_body_bytes
        self.max_fields = max_fields

    async def _reject(self, send, status: int, detail: str) -> None:
        body = json.dumps({"detail": detail}).encode("utf-8")
        await send(
            {
                "type": "http.response.start",
                "status": status,
                "headers": [(b"content-type", b"application/json"), (b"content-length", str(len(body)).encode())],
            }
        )
        await send({"type": "http.response.body", "body": body, "more_body": False})

    async def __call__(self, scope, receive, send) -> None:
        if scope["type"] != "http" or scope.get("method") != "POST" or scope.get("path") != TWILIO_WEBHOOK_PATH:
            await self.app(scope, receive, send)
            return

        headers = {key.lower(): value for key, value in scope.get("headers", [])}
        media_type = headers.get(b"content-type", b"").split(b";", 1)[0].strip().lower()
        if media_type != b"application/x-www-form-urlencoded":
            await self._reject(send, 415, "Twilio webhook requires URL-encoded form data")
            return

        declared_length = headers.get(b"content-length")
        if declared_length is not None:
            try:
                if int(declared_length) > self.max_body_bytes:
                    await self._reject(send, 413, "Twilio webhook payload exceeds configured limits")
                    return
            except ValueError:
                await self._reject(send, 400, "Invalid Content-Length")
                return

        chunks: list[bytes] = []
        size = 0
        while True:
            message = await receive()
            if message["type"] == "http.disconnect":
                return
            if message["type"] != "http.request":
                continue
            chunk = message.get("body", b"")
            size += len(chunk)
            if size > self.max_body_bytes:
                await self._reject(send, 413, "Twilio webhook payload exceeds configured limits")
                return
            chunks.append(chunk)
            if not message.get("more_body", False):
                break

        body = b"".join(chunks)
        try:
            parse_qsl(body.decode("utf-8", errors="replace"), keep_blank_values=True, max_num_fields=self.max_fields)
        except ValueError:
            await self._reject(send, 413, "Twilio webhook contains too many form fields")
            return

        replayed = False

        async def replay_receive():
            nonlocal replayed
            if replayed:
                return {"type": "http.disconnect"}
            replayed = True
            return {"type": "http.request", "body": body, "more_body": False}

        await self.app(scope, replay_receive, send)
