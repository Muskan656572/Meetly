import os
from datetime import datetime, timedelta, timezone

import jwt
from fastapi import Depends, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from pwdlib import PasswordHash
from sqlalchemy import select
from sqlalchemy.orm import Session

from .db import get_db
from .models import Participant, User

JWT_SECRET_KEY = os.getenv("JWT_SECRET_KEY", "development-only-change-this-secret")
JWT_ALGORITHM = "HS256"
ACCESS_TOKEN_MINUTES = 60
password_hasher = PasswordHash.recommended()
bearer_scheme = HTTPBearer(auto_error=False)


def hash_password(password: str) -> str:
    return password_hasher.hash(password)


def verify_password(password: str, password_hash: str) -> bool:
    return password_hasher.verify(password, password_hash)


def create_access_token(user_id: int) -> str:
    expires_at = datetime.now(timezone.utc) + timedelta(minutes=ACCESS_TOKEN_MINUTES)
    return jwt.encode(
        {"sub": str(user_id), "exp": expires_at},
        JWT_SECRET_KEY,
        algorithm=JWT_ALGORITHM,
    )


def create_signaling_token(participant_id: int, meeting_id: int) -> str:
    expires_at = datetime.now(timezone.utc) + timedelta(hours=12)
    return jwt.encode(
        {
            "participant_id": participant_id,
            "meeting_id": meeting_id,
            "purpose": "meeting-signaling",
            "exp": expires_at,
        },
        JWT_SECRET_KEY,
        algorithm=JWT_ALGORITHM,
    )


def create_rating_token(participant_id: int, meeting_id: int) -> str:
    expires_at = datetime.now(timezone.utc) + timedelta(days=7)
    return jwt.encode(
        {
            "participant_id": participant_id,
            "meeting_id": meeting_id,
            "purpose": "meeting-rating",
            "exp": expires_at,
        },
        JWT_SECRET_KEY,
        algorithm=JWT_ALGORITHM,
    )


def participant_from_rating_token(token: str, meeting_id: int, db: Session) -> Participant:
    try:
        payload = jwt.decode(token, JWT_SECRET_KEY, algorithms=[JWT_ALGORITHM])
        participant_id = int(payload["participant_id"])
        token_meeting_id = int(payload["meeting_id"])
        if payload.get("purpose") != "meeting-rating" or token_meeting_id != meeting_id:
            raise ValueError("Invalid rating token scope")
    except (jwt.InvalidTokenError, KeyError, TypeError, ValueError) as error:
        raise HTTPException(status_code=401, detail="Invalid or expired meeting rating token") from error

    participant = db.scalar(
        select(Participant).where(
            Participant.id == participant_id,
            Participant.meeting_id == meeting_id,
            Participant.left_at.is_not(None),
        )
    )
    if participant is None:
        raise HTTPException(status_code=403, detail="Leave the meeting before submitting a rating")
    return participant


def participant_from_signaling_token(token: str, meeting_id: int, db: Session) -> Participant:
    try:
        payload = jwt.decode(token, JWT_SECRET_KEY, algorithms=[JWT_ALGORITHM])
        participant_id = int(payload["participant_id"])
        token_meeting_id = int(payload["meeting_id"])
        if payload.get("purpose") != "meeting-signaling" or token_meeting_id != meeting_id:
            raise ValueError("Invalid signaling token scope")
    except (jwt.InvalidTokenError, KeyError, TypeError, ValueError) as error:
        raise HTTPException(status_code=401, detail="Invalid or expired meeting signaling token") from error

    participant = db.scalar(
        select(Participant).where(
            Participant.id == participant_id,
            Participant.meeting_id == meeting_id,
            Participant.left_at.is_(None),
        )
    )
    if participant is None:
        raise HTTPException(status_code=401, detail="Meeting participation is no longer active")
    return participant


def user_from_access_token(token: str, db: Session) -> User:
    try:
        payload = jwt.decode(token, JWT_SECRET_KEY, algorithms=[JWT_ALGORITHM])
        user_id = int(payload["sub"])
    except (jwt.InvalidTokenError, KeyError, TypeError, ValueError) as error:
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired access token",
            headers={"WWW-Authenticate": "Bearer"},
        ) from error

    user = db.get(User, user_id)
    if user is None:
        raise HTTPException(
            status_code=401,
            detail="Invalid or expired access token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


def get_optional_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(bearer_scheme),
    db: Session = Depends(get_db),
) -> User | None:
    if credentials is None:
        return None
    return user_from_access_token(credentials.credentials, db)


def get_current_user(
    user: User | None = Depends(get_optional_current_user),
) -> User:
    if user is None:
        raise HTTPException(
            status_code=401,
            detail="Sign in to access this resource",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user
