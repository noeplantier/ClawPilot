"""Shared dependencies: JWT auth (PostgreSQL-backed users)."""

import asyncio
import os
from datetime import datetime, timedelta, timezone
from pathlib import Path

import jwt
from dotenv import load_dotenv
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from passlib.context import CryptContext
from sqlalchemy.ext.asyncio import AsyncSession

from db.session import get_db_session
from repositories import account_repo

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

JWT_SECRET = os.environ["JWT_SECRET"]
JWT_ALGORITHM = os.environ.get("JWT_ALGORITHM", "HS256")
JWT_EXPIRE_MINUTES = int(os.environ.get("JWT_EXPIRE_MINUTES", "1440"))

pwd_ctx = CryptContext(schemes=["bcrypt"], deprecated="auto")
security = HTTPBearer(auto_error=False)


def hash_password(pw: str) -> str:
    return pwd_ctx.hash(pw)


def verify_password(pw: str, hashed: str) -> bool:
    try:
        return pwd_ctx.verify(pw, hashed)
    except Exception:
        return False


# bcrypt is deliberately slow (about 1 to 2 s on a small shared CPU): run it in a thread, never on the event loop, where
# it would hold up every other request of the server while one person signs in.
_DUMMY_HASH = pwd_ctx.hash("not-a-real-password")


async def hash_password_async(pw: str) -> str:
    return await asyncio.to_thread(hash_password, pw)


async def check_password(pw: str, hashed: str | None) -> bool:
    """True when `pw` matches `hashed`. An unknown address (`hashed` None) costs the same bcrypt work and returns False:
    the response time says nothing about whether the account exists."""
    ok = await asyncio.to_thread(verify_password, pw, hashed or _DUMMY_HASH)
    return ok and hashed is not None


def create_access_token(user_id: str, org_id: str, email: str, role: str) -> str:
    expire = datetime.now(timezone.utc) + timedelta(minutes=JWT_EXPIRE_MINUTES)
    payload = {
        "sub": user_id,
        "org_id": org_id,
        "email": email,
        "role": role,
        "exp": expire,
    }
    return jwt.encode(payload, JWT_SECRET, algorithm=JWT_ALGORITHM)


async def get_current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(security),
    session: AsyncSession = Depends(get_db_session),
) -> dict:
    if creds is None:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Non connecté")
    try:
        payload = jwt.decode(creds.credentials, JWT_SECRET, algorithms=[JWT_ALGORITHM])
    except jwt.ExpiredSignatureError:
        raise HTTPException(status_code=401, detail="Session expirée : reconnectez-vous")
    except jwt.InvalidTokenError:
        raise HTTPException(status_code=401, detail="Session invalide : reconnectez-vous")

    user = await account_repo.get_user_by_id(session, payload["sub"])
    if not user:
        raise HTTPException(status_code=401, detail="Utilisateur introuvable")

    return {
        "id": str(user.id),
        "email": user.email,
        "full_name": user.full_name,
        "org_id": str(user.account_id),
        "role": user.role,
        "created_at": user.created_at,
    }


def require_roles(*roles: str):
    async def checker(user: dict = Depends(get_current_user)) -> dict:
        if user.get("role") not in roles:
            raise HTTPException(status_code=403, detail="Droits insuffisants")
        return user

    return checker
