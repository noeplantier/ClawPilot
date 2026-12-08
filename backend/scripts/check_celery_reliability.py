"""Exercise real Celery Beat persistence and worker broker reconnection on an isolated local Redis instance."""

from __future__ import annotations

import os
import socket
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from urllib.parse import urlparse

import redis

from celery_app import REDIS_BROKER_URL, celery_app
from tasks.health_tasks import BEAT_HEARTBEAT_KEY

LOCAL_HOSTS = {"localhost", "127.0.0.1", "::1"}
TIMEOUT_SECONDS = 110


def _assert_isolated_test_environment() -> None:
    broker = urlparse(REDIS_BROKER_URL)
    database = urlparse(os.environ.get("DATABASE_URL", ""))
    if os.environ.get("APP_ENV", "").lower() not in {"test", "testing"}:
        raise SystemExit("Celery reliability check requires APP_ENV=test")
    if broker.hostname not in LOCAL_HOSTS:
        raise SystemExit("Celery reliability check refuses a non-local Redis broker")
    if database.hostname not in LOCAL_HOSTS or not database.path.lstrip("/").endswith(("_test", "_ci")):
        raise SystemExit("Celery reliability check refuses a non-local or non-test database")


def _wait_for_worker(worker_name: str, process: subprocess.Popen, timeout: float = 45) -> None:
    deadline = time.monotonic() + timeout
    inspector = celery_app.control.inspect(destination=[worker_name], timeout=2)
    while time.monotonic() < deadline:
        if process.poll() is not None:
            raise RuntimeError(f"Celery worker exited with status {process.returncode}")
        try:
            replies = inspector.ping() or {}
        except Exception:  # broker reconnect can temporarily interrupt an inspection round trip
            replies = {}
        if replies.get(worker_name, {}).get("ok") == "pong":
            return
        time.sleep(1)
    raise TimeoutError("isolated Celery worker did not become responsive")


def _wait_for_heartbeat(
    client: redis.Redis,
    previous: str | None = None,
    timeout: float = TIMEOUT_SECONDS,
    beat_process: subprocess.Popen | None = None,
) -> str:
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        if beat_process is not None and beat_process.poll() is not None:
            raise RuntimeError(f"Celery Beat exited with status {beat_process.returncode}")
        value = client.get(BEAT_HEARTBEAT_KEY)
        if value:
            current = value.decode("utf-8") if isinstance(value, bytes) else value
            if current != previous:
                return current
        time.sleep(1)
    raise TimeoutError("Celery Beat did not publish a fresh scheduled heartbeat")


def _stop(process: subprocess.Popen | None) -> None:
    if process is None or process.poll() is not None:
        return
    process.terminate()
    try:
        process.wait(timeout=10)
    except subprocess.TimeoutExpired:
        process.kill()
        process.wait(timeout=5)


def main() -> None:
    _assert_isolated_test_environment()
    client = redis.Redis.from_url(REDIS_BROKER_URL, socket_connect_timeout=3, socket_timeout=3)
    client.ping()

    worker_name = f"plantier-ci-reliability@{socket.gethostname()}"
    log_path = Path(tempfile.gettempdir()) / f"{worker_name.replace('@', '-')}.log"
    beat_directory = tempfile.TemporaryDirectory(prefix="plantier-celery-beat-")
    worker: subprocess.Popen | None = None
    beat: subprocess.Popen | None = None
    try:
        client.delete(BEAT_HEARTBEAT_KEY)
        with log_path.open("w", encoding="utf-8") as log:
            worker = subprocess.Popen(
                [
                    sys.executable,
                    "-m",
                    "celery",
                    "-A",
                    "celery_app",
                    "worker",
                    "--queues=automation,celery-reliability",
                    "--pool=solo",
                    "--concurrency=1",
                    "--hostname",
                    worker_name,
                    "--without-gossip",
                    "--without-mingle",
                    "--without-heartbeat",
                    "--loglevel=WARNING",
                ],
                stdout=log,
                stderr=subprocess.STDOUT,
            )
            _wait_for_worker(worker_name, worker)

            beat_schedule = Path(beat_directory.name) / "schedule.db"
            beat_command = [
                sys.executable,
                "-m",
                "celery",
                "-A",
                "celery_app",
                "beat",
                "--schedule",
                str(beat_schedule),
                "--loglevel=WARNING",
            ]
            beat = subprocess.Popen(beat_command, stdout=log, stderr=subprocess.STDOUT)
            _wait_for_heartbeat(client, beat_process=beat)

            # Kill worker/Beat broker sockets while preserving the isolated Redis server.
            # Both processes must reconnect, and the worker must accept a task after reconnecting.
            disconnected = client.client_kill_filter(_type="normal", skipme=True)
            if disconnected < 1:
                raise AssertionError("the Redis disconnect exercise did not interrupt a client")
            _wait_for_worker(worker_name, worker)
            task = celery_app.send_task("tasks.health_tasks.record_beat_heartbeat", queue="celery-reliability")
            if task.get(timeout=20) is not True:
                raise AssertionError("worker did not execute a task after reconnecting to Redis")

            client.delete(BEAT_HEARTBEAT_KEY)
            recovered_heartbeat = _wait_for_heartbeat(client, beat_process=beat)

            _stop(beat)
            beat = subprocess.Popen(beat_command, stdout=log, stderr=subprocess.STDOUT)
            _wait_for_heartbeat(client, previous=recovered_heartbeat, beat_process=beat)
    finally:
        _stop(beat)
        _stop(worker)
        client.close()
        log_path.unlink(missing_ok=True)
        beat_directory.cleanup()

    print(
        "Celery Beat scheduled, persisted, restarted, and published a new tick; "
        "worker recovered from Redis disconnect."
    )


if __name__ == "__main__":
    main()
