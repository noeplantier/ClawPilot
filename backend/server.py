"""Plantiers - OutreachOS — FastAPI entry."""

import logging
import os
from pathlib import Path

from dotenv import load_dotenv
from fastapi import APIRouter, FastAPI
from starlette.middleware.cors import CORSMiddleware
from starlette.middleware.gzip import GZipMiddleware

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

from routes.agents import router as agents_router
from routes.ai import router as ai_router
from routes.analytics import router as analytics_router
from routes.auth import router as auth_router
from routes.auto_selection import router as auto_selection_router
from routes.autopilot import router as autopilot_router
from routes.campaigns import router as campaigns_router
from routes.dashboard import router as dashboard_router
from routes.email_providers import router as email_providers_router
from routes.jobs import router as jobs_router
from routes.journeys import router as journeys_router
from routes.launches import router as launches_router
from routes.leads import router as leads_router
from routes.mandates import router as mandates_router
from routes.map_search import router as map_router
from routes.messages import router as messages_router
from routes.notes import router as notes_router
from routes.outbound import router as outbound_router
from routes.outreach_mandates import router as outreach_mandates_router
from routes.prospect_imports import router as prospect_imports_router
from routes.prospecting import router as prospecting_router
from routes.prospects import router as prospects_router
from routes.settings import router as settings_router
from routes.sources import router as sources_router
from routes.suggestions import router as suggestions_router
from routes.system import router as system_router
from routes.tags import router as tags_router
from routes.tasks import router as tasks_router
from routes.unsubscribe import router as unsubscribe_router
from routes.usage import router as usage_router
from routes.webhooks import router as webhooks_router
from services.request_limits import TwilioFormBodyLimitMiddleware

# Delayed campaign steps run as Celery tasks in a separate worker process now
# (see celery_app.py, tasks/send_tasks.py) — nothing to start/stop here anymore.

app = FastAPI(title="Plantiers - OutreachOS API", version="1.0.0")

api_router = APIRouter(prefix="/api")


@api_router.get("/")
async def root():
    return {"service": "plantiers-outreachos", "status": "ok"}


@api_router.get("/health")
async def health():
    return {"status": "healthy"}


api_router.include_router(auth_router)
api_router.include_router(leads_router)
api_router.include_router(jobs_router)
api_router.include_router(campaigns_router)
api_router.include_router(agents_router)
api_router.include_router(messages_router)
api_router.include_router(ai_router)
api_router.include_router(analytics_router)
api_router.include_router(settings_router)
api_router.include_router(webhooks_router)
api_router.include_router(notes_router)
api_router.include_router(tasks_router)
api_router.include_router(tags_router)
api_router.include_router(auto_selection_router)  # before /prospects/{lead_id}
api_router.include_router(prospects_router)
api_router.include_router(prospect_imports_router)
api_router.include_router(map_router)
api_router.include_router(system_router)
api_router.include_router(sources_router)
api_router.include_router(dashboard_router)
api_router.include_router(outbound_router)
api_router.include_router(launches_router)
api_router.include_router(journeys_router)
api_router.include_router(mandates_router)
api_router.include_router(unsubscribe_router)
api_router.include_router(prospecting_router)
api_router.include_router(outreach_mandates_router)
api_router.include_router(suggestions_router)
api_router.include_router(usage_router)
api_router.include_router(autopilot_router)
api_router.include_router(email_providers_router)

app.include_router(api_router)

# Compress what the API answers (a list of leads is mostly repeated keys: about a tenth of its size on the wire).
# Added before CORS so that CORS stays the outermost layer and its headers are on compressed answers too.
app.add_middleware(GZipMiddleware, minimum_size=1024)
app.add_middleware(
    CORSMiddleware,
    allow_credentials=True,
    allow_origins=[o.strip() for o in os.environ.get("CORS_ORIGINS", "http://localhost:3000").split(",") if o.strip()],
    allow_methods=["*"],
    allow_headers=["*"],
)
app.add_middleware(TwilioFormBodyLimitMiddleware)

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
logger = logging.getLogger("outreachos")
