import os
import secrets
import string
from datetime import datetime
from typing import Dict, Set

from fastapi import Depends, FastAPI, HTTPException, WebSocket, WebSocketDisconnect, Query
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import func, select, update
from sqlalchemy.dialects.sqlite import insert as sqlite_insert
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from pydantic import ValidationError

from .auth import (
    create_access_token,
    create_rating_token,
    create_signaling_token,
    get_current_user,
    get_optional_current_user,
    hash_password,
    participant_from_rating_token,
    participant_from_signaling_token,
    user_from_access_token,
    verify_password,
)
from .db import SessionLocal, get_db, initialize_database
from .models import JoinRequest, Meeting, MeetingRating, Participant, Poll, PollOption, PollVote, User
from .schemas import (
    AuthOut,
    JoinRequestCreate,
    JoinRequestDecision,
    JoinRequestOut,
    LoginRequest,
    MeetingCreate,
    MeetingRatingCreate,
    MeetingRatingOut,
    MeetingOut,
    MeetingUpdate,
    ParticipantCreate,
    ParticipantJoinOut,
    ParticipantOut,
    PollCreate,
    RegisterRequest,
    UserOut,
    UserUpdate,
)

initialize_database()

app = FastAPI(title="Zoom Clone API", version="1.0.0")

frontend_origin = os.getenv("FRONTEND_URL", "http://localhost:3000").strip().rstrip("/")
extra_origins = [
    origin.strip().rstrip("/")
    for origin in os.getenv("CORS_ORIGINS", "").split(",")
    if origin.strip()
]
allowed_origins = [
    origin
    for origin in [frontend_origin, "http://127.0.0.1:3000", *extra_origins]
    if origin
]
app.add_middleware(
    CORSMiddleware,
    allow_origins=[origin for origin in allowed_origins if origin],
    allow_origin_regex=r"https://.*\.vercel\.app",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


def meeting_code() -> str:
    return "".join(secrets.choice(string.digits) for _ in range(10))


@app.get("/health")
def health():
    return {"status": "ok"}


@app.post("/api/auth/register", response_model=AuthOut, status_code=201)
def register(payload: RegisterRequest, db: Session = Depends(get_db)):
    email = str(payload.email).lower()
    if db.scalar(select(User).where(User.email == email)):
        raise HTTPException(status_code=409, detail="An account with this email already exists")
    user = User(
        email=email,
        display_name=payload.display_name.strip(),
        password_hash=hash_password(payload.password),
    )
    if not user.display_name:
        raise HTTPException(status_code=422, detail="Display name cannot be empty")
    db.add(user)
    db.commit()
    db.refresh(user)
    return AuthOut(access_token=create_access_token(user.id), user=user)


@app.post("/api/auth/login", response_model=AuthOut)
def login(payload: LoginRequest, db: Session = Depends(get_db)):
    email = str(payload.email).lower()
    user = db.scalar(select(User).where(User.email == email))
    if user is None or not verify_password(payload.password, user.password_hash):
        raise HTTPException(status_code=401, detail="Incorrect email or password")
    return AuthOut(access_token=create_access_token(user.id), user=user)


@app.get("/api/auth/me", response_model=UserOut)
def get_me(current_user: User = Depends(get_current_user)):
    return current_user


@app.patch("/api/auth/me", response_model=UserOut)
def update_me(
    payload: UserUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    display_name = payload.display_name.strip()
    if not display_name:
        raise HTTPException(status_code=422, detail="Display name cannot be empty")
    current_user.display_name = display_name
    db.commit()
    db.refresh(current_user)
    return current_user


@app.post("/api/meetings", response_model=MeetingOut, status_code=201)
def create_meeting(
    payload: MeetingCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    code = meeting_code()
    while db.scalar(select(Meeting).where(Meeting.meeting_code == code)):
        code = meeting_code()
    meeting = Meeting(
        meeting_code=code,
        owner_id=current_user.id,
        title=payload.title,
        host_name=payload.host_name,
        scheduled_at=payload.scheduled_at,
        duration_minutes=payload.duration_minutes,
        password=payload.password,
        status="scheduled" if payload.scheduled_at else "upcoming",
    )
    db.add(meeting)
    db.commit()
    db.refresh(meeting)
    return meeting


@app.get("/api/meetings", response_model=list[MeetingOut])
def list_meetings(
    status: str | None = None,
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
):
    if current_user is None:
        return []
    query = select(Meeting).order_by(Meeting.created_at.desc())
    query = query.where(Meeting.owner_id == current_user.id)
    if status:
        query = query.where(Meeting.status == status)
    meetings = list(db.scalars(query).all())
    if not meetings:
        return []
    rating_summaries = db.execute(
        select(
            MeetingRating.meeting_id,
            func.avg(MeetingRating.rating),
            func.count(MeetingRating.id),
        )
        .where(MeetingRating.meeting_id.in_([meeting.id for meeting in meetings]))
        .group_by(MeetingRating.meeting_id)
    ).all()
    summaries = {
        meeting_id: (float(average), count)
        for meeting_id, average, count in rating_summaries
    }
    return [
        MeetingOut.model_validate(meeting).model_copy(
            update={
                "average_rating": summaries.get(meeting.id, (None, 0))[0],
                "rating_count": summaries.get(meeting.id, (None, 0))[1],
            }
        )
        for meeting in meetings
    ]


@app.get("/api/meetings/{meeting_code}", response_model=MeetingOut)
def get_meeting(meeting_code: str, db: Session = Depends(get_db)):
    meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == meeting_code))
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")
    return meeting


@app.post(
    "/api/meetings/{meeting_code}/join-requests",
    response_model=JoinRequestOut,
    status_code=201,
)
def request_to_join(
    meeting_code: str,
    payload: JoinRequestCreate,
    password: str | None = Query(default=None),
    db: Session = Depends(get_db),
):
    meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == meeting_code))
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")
    if meeting.status == "ended":
        raise HTTPException(status_code=409, detail="This meeting has ended")
    if meeting.password and meeting.password != password:
        raise HTTPException(status_code=401, detail="Incorrect meeting password")
    request = JoinRequest(
        request_id=secrets.token_urlsafe(24),
        meeting_id=meeting.id,
        name=payload.name.strip(),
    )
    if not request.name:
        raise HTTPException(status_code=422, detail="Display name cannot be empty")
    db.add(request)
    db.commit()
    db.refresh(request)
    return request


@app.get(
    "/api/meetings/{meeting_code}/join-requests/pending",
    response_model=list[JoinRequestOut],
)
def pending_join_requests(
    meeting_code: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == meeting_code))
    if not meeting or meeting.owner_id != current_user.id:
        raise HTTPException(status_code=404, detail="Meeting not found")
    query = (
        select(JoinRequest)
        .where(JoinRequest.meeting_id == meeting.id, JoinRequest.status == "pending")
        .order_by(JoinRequest.created_at)
    )
    return list(db.scalars(query).all())


@app.post(
    "/api/meetings/{meeting_code}/join-requests/approve-all",
    response_model=list[JoinRequestOut],
)
def approve_all_join_requests(
    meeting_code: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == meeting_code))
    if not meeting or meeting.owner_id != current_user.id:
        raise HTTPException(status_code=404, detail="Meeting not found")
    requests = list(
        db.scalars(
            select(JoinRequest)
            .where(JoinRequest.meeting_id == meeting.id, JoinRequest.status == "pending")
            .order_by(JoinRequest.created_at)
        ).all()
    )
    responded_at = datetime.utcnow()
    for request in requests:
        request.status = "approved"
        request.responded_at = responded_at
    db.commit()
    return requests


@app.get(
    "/api/meetings/{meeting_code}/join-requests/{request_id}",
    response_model=JoinRequestOut,
)
def get_join_request(
    meeting_code: str,
    request_id: str,
    db: Session = Depends(get_db),
):
    request = db.scalar(
        select(JoinRequest)
        .join(Meeting)
        .where(
            Meeting.meeting_code == meeting_code,
            JoinRequest.request_id == request_id,
        )
    )
    if not request:
        raise HTTPException(status_code=404, detail="Join request not found")
    return request


@app.delete("/api/meetings/{meeting_code}/join-requests/{request_id}", status_code=204)
def cancel_join_request(
    meeting_code: str,
    request_id: str,
    db: Session = Depends(get_db),
):
    request = db.scalar(
        select(JoinRequest)
        .join(Meeting)
        .where(
            Meeting.meeting_code == meeting_code,
            JoinRequest.request_id == request_id,
        )
    )
    if not request:
        raise HTTPException(status_code=404, detail="Join request not found")
    if request.status != "pending":
        raise HTTPException(status_code=409, detail="This join request can no longer be cancelled")
    db.delete(request)
    db.commit()
    return None


@app.patch(
    "/api/meetings/{meeting_code}/join-requests/{request_id}",
    response_model=JoinRequestOut,
)
def decide_join_request(
    meeting_code: str,
    request_id: str,
    payload: JoinRequestDecision,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    request = db.scalar(
        select(JoinRequest)
        .join(Meeting)
        .where(
            Meeting.meeting_code == meeting_code,
            JoinRequest.request_id == request_id,
            Meeting.owner_id == current_user.id,
        )
    )
    if not request:
        raise HTTPException(status_code=404, detail="Join request not found")
    if request.status != "pending":
        raise HTTPException(status_code=409, detail="This join request has already been handled")
    request.status = "approved" if payload.approved else "denied"
    request.responded_at = datetime.utcnow()
    db.commit()
    db.refresh(request)
    return request


@app.patch("/api/meetings/{meeting_code}", response_model=MeetingOut)
def update_meeting(
    meeting_code: str,
    payload: MeetingUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == meeting_code))
    if not meeting or meeting.owner_id != current_user.id:
        raise HTTPException(status_code=404, detail="Meeting not found")
    for key, value in payload.model_dump(exclude_unset=True).items():
        setattr(meeting, key, value)
    db.commit()
    db.refresh(meeting)
    return meeting


@app.delete("/api/meetings/{meeting_code}", status_code=204)
def delete_meeting(
    meeting_code: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == meeting_code))
    if not meeting or meeting.owner_id != current_user.id:
        raise HTTPException(status_code=404, detail="Meeting not found")
    db.delete(meeting)
    db.commit()
    return None


@app.post("/api/meetings/{meeting_code}/join", response_model=ParticipantJoinOut)
def join_meeting(
    meeting_code: str,
    payload: ParticipantCreate,
    password: str | None = Query(default=None),
    db: Session = Depends(get_db),
    current_user: User | None = Depends(get_optional_current_user),
):
    meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == meeting_code))
    if not meeting:
        raise HTTPException(status_code=404, detail="Meeting not found")
    if meeting.status == "ended":
        raise HTTPException(status_code=409, detail="This meeting has ended")
    if meeting.password and meeting.password != password:
        raise HTTPException(status_code=401, detail="Incorrect meeting password")
    is_host = bool(
        payload.is_host
        and current_user is not None
        and meeting.owner_id == current_user.id
    )
    if not is_host:
        request = db.scalar(
            select(JoinRequest).where(
                JoinRequest.meeting_id == meeting.id,
                JoinRequest.request_id == payload.request_id,
            )
        ) if payload.request_id else None
        if request is None or request.name != payload.name or request.status != "approved":
            raise HTTPException(
                status_code=403,
                detail="The host must approve your request before you can join",
            )
        claimed = db.execute(
            update(JoinRequest)
            .where(
                JoinRequest.id == request.id,
                JoinRequest.status == "approved",
            )
            .values(status="joined", responded_at=datetime.utcnow())
        )
        if claimed.rowcount != 1:
            raise HTTPException(status_code=403, detail="This join request has already been used")
    participant = Participant(meeting_id=meeting.id, name=payload.name, is_host=is_host)
    meeting.status = "in_progress"
    db.add(participant)
    db.commit()
    db.refresh(participant)
    return ParticipantJoinOut(
        **ParticipantOut.model_validate(participant).model_dump(),
        signaling_token=create_signaling_token(participant.id, meeting.id),
        rating_token=create_rating_token(participant.id, meeting.id),
    )


@app.post("/api/meetings/{meeting_code}/leave/{participant_id}", response_model=ParticipantOut)
def leave_meeting(meeting_code: str, participant_id: int, db: Session = Depends(get_db)):
    participant = db.scalar(
        select(Participant).join(Meeting).where(
            Meeting.meeting_code == meeting_code,
            Participant.id == participant_id,
        )
    )
    if not participant:
        raise HTTPException(status_code=404, detail="Participant not found")
    participant.left_at = datetime.utcnow()
    db.commit()
    db.refresh(participant)
    return participant


@app.post("/api/meetings/{meeting_code}/ratings", status_code=201)
def submit_meeting_rating(
    meeting_code: str,
    payload: MeetingRatingCreate,
    db: Session = Depends(get_db),
):
    meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == meeting_code))
    if meeting is None:
        raise HTTPException(status_code=404, detail="Meeting not found")
    participant = participant_from_rating_token(payload.rating_token, meeting.id, db)
    if db.scalar(select(MeetingRating.id).where(MeetingRating.participant_id == participant.id)):
        raise HTTPException(status_code=409, detail="You have already rated this meeting")
    comment = payload.comment.strip() if payload.comment else None
    try:
        db.add(
            MeetingRating(
                meeting_id=meeting.id,
                participant_id=participant.id,
                rating=payload.rating,
                comment=comment or None,
            )
        )
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(status_code=409, detail="You have already rated this meeting") from error
    return {"status": "submitted"}


@app.get("/api/meetings/{meeting_code}/ratings", response_model=list[MeetingRatingOut])
def list_meeting_ratings(
    meeting_code: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == meeting_code))
    if meeting is None or meeting.owner_id != current_user.id:
        raise HTTPException(status_code=404, detail="Meeting not found")
    rows = db.execute(
        select(MeetingRating, Participant.name)
        .join(Participant, Participant.id == MeetingRating.participant_id)
        .where(MeetingRating.meeting_id == meeting.id)
        .order_by(MeetingRating.created_at.desc())
    ).all()
    return [
        MeetingRatingOut(
            id=rating.id,
            participant_name=participant_name,
            rating=rating.rating,
            comment=rating.comment,
            created_at=rating.created_at,
        )
        for rating, participant_name in rows
    ]


@app.post(
    "/api/meetings/{meeting_code}/participants/{participant_id}/remove",
    response_model=ParticipantOut,
)
def remove_participant(
    meeting_code: str,
    participant_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == meeting_code))
    if not meeting or meeting.owner_id != current_user.id:
        raise HTTPException(status_code=404, detail="Meeting not found")
    participant = db.scalar(
        select(Participant).where(
            Participant.meeting_id == meeting.id,
            Participant.id == participant_id,
            Participant.left_at.is_(None),
        )
    )
    if not participant:
        raise HTTPException(status_code=404, detail="Active participant not found")
    if participant.is_host:
        raise HTTPException(status_code=409, detail="The host cannot be removed from the meeting")
    participant.left_at = datetime.utcnow()
    db.commit()
    db.refresh(participant)
    return participant


@app.post("/api/meetings/{meeting_code}/end")
async def end_meeting(
    meeting_code: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == meeting_code))
    if not meeting or meeting.owner_id != current_user.id:
        raise HTTPException(status_code=404, detail="Meeting not found")
    mark_meeting_ended(meeting, db)
    await manager.broadcast(meeting_code, {"type": "meeting-ended"}, sender=None)
    return {"status": "ended"}


def mark_meeting_ended(meeting: Meeting, db: Session) -> None:
    ended_at = datetime.utcnow()
    meeting.status = "ended"
    meeting.ended_at = ended_at
    db.execute(
        update(Participant)
        .where(
            Participant.meeting_id == meeting.id,
            Participant.left_at.is_(None),
        )
        .values(left_at=ended_at)
    )
    db.execute(
        update(JoinRequest)
        .where(
            JoinRequest.meeting_id == meeting.id,
            JoinRequest.status.in_(("pending", "approved")),
        )
        .values(status="ended", responded_at=ended_at)
    )
    db.commit()


class ConnectionManager:
    def __init__(self) -> None:
        self.rooms: Dict[str, Set[WebSocket]] = {}

    def register(self, room: str, websocket: WebSocket) -> None:
        self.rooms.setdefault(room, set()).add(websocket)

    def disconnect(self, room: str, websocket: WebSocket) -> None:
        if room in self.rooms:
            self.rooms[room].discard(websocket)
            if not self.rooms[room]:
                del self.rooms[room]

    async def broadcast(self, room: str, message: dict, sender: WebSocket | None = None) -> None:
        dead = []
        for connection in self.rooms.get(room, set()):
            if sender is not None and connection is sender:
                continue
            try:
                await connection.send_json(message)
            except Exception:
                dead.append(connection)
        for connection in dead:
            self.disconnect(room, connection)


manager = ConnectionManager()


def serialize_poll(poll: Poll, db: Session, participant_id: int | None = None) -> dict:
    vote_counts = dict(
        db.execute(
            select(PollVote.option_id, func.count(PollVote.id))
            .where(PollVote.poll_id == poll.id)
            .group_by(PollVote.option_id)
        ).all()
    )
    my_vote = db.scalar(
        select(PollVote.option_id).where(
            PollVote.poll_id == poll.id,
            PollVote.participant_id == participant_id,
        )
    ) if participant_id is not None else None
    options = [
        {
            "id": option.id,
            "text": option.text,
            "votes": vote_counts.get(option.id, 0),
        }
        for option in poll.options
    ]
    result = {
        "id": poll.id,
        "question": poll.question,
        "options": options,
        "total_votes": sum(option["votes"] for option in options),
        "is_active": poll.is_active,
    }
    if participant_id is not None:
        result["my_vote"] = my_vote
    return result


@app.websocket("/ws/meetings/{meeting_code}")
async def signaling(websocket: WebSocket, meeting_code: str):
    db = SessionLocal()
    meeting = db.scalar(select(Meeting).where(Meeting.meeting_code == meeting_code))
    if meeting is None:
        db.close()
        await websocket.close(code=1008)
        return
    await websocket.accept()
    connected_participant_id: int | None = None
    connected_peer_id: str | None = None
    try:
        while True:
            message = await websocket.receive_json()
            message_type = message.get("type")
            participant_id = message.get("participant_id")
            if message_type == "join":
                signal_token = message.pop("signaling_token", None)
                try:
                    participant = participant_from_signaling_token(signal_token, meeting.id, db) if isinstance(signal_token, str) else None
                except HTTPException:
                    participant = None
                if participant is None:
                    await websocket.send_json(
                        {"type": "error", "detail": "You must be admitted before joining meeting signaling"}
                    )
                    continue
                if (
                    not isinstance(participant_id, int)
                    or isinstance(participant_id, bool)
                    or participant.id != participant_id
                    or (
                        connected_participant_id is not None
                        and connected_participant_id != participant.id
                    )
                ):
                    await websocket.send_json(
                        {"type": "error", "detail": "You must be admitted before joining meeting signaling"}
                    )
                    continue
                connected_participant_id = participant.id
                connected_peer_id = message.get("from") if isinstance(message.get("from"), str) else None
                manager.register(meeting_code, websocket)
                await manager.broadcast(meeting_code, message, websocket)
                existing_polls = db.scalars(
                    select(Poll).where(Poll.meeting_id == meeting.id).order_by(Poll.created_at)
                ).all()
                for poll in existing_polls:
                    await websocket.send_json({
                        "type": "poll-state",
                        "poll": serialize_poll(poll, db, participant.id),
                    })
                continue
            if (
                connected_participant_id is None
                or participant_id != connected_participant_id
            ):
                await websocket.send_json(
                    {"type": "error", "detail": "Join the meeting before sending signaling messages"}
                )
                continue
            participant_query = select(Participant).where(
                Participant.id == connected_participant_id,
                Participant.meeting_id == meeting.id,
            )
            participant = db.scalar(participant_query)
            if participant is None or (
                message_type != "leave" and participant.left_at is not None
            ):
                await websocket.send_json(
                    {"type": "error", "detail": "Your meeting participation is no longer active"}
                )
                continue
            if message_type in {
                "host-mute-all",
                "kick",
                "host-lower-hand",
                "host-end-meeting",
                "host-poll-create",
                "host-poll-close",
            }:
                token = message.pop("auth_token", None)
                try:
                    actor = user_from_access_token(token, db) if isinstance(token, str) else None
                except HTTPException:
                    actor = None
                if actor is None or actor.id != meeting.owner_id or not participant.is_host:
                    await websocket.send_json(
                        {"type": "error", "detail": "Only the meeting owner can use host controls"}
                    )
                    continue
            if message_type == "host-end-meeting":
                mark_meeting_ended(meeting, db)
                await manager.broadcast(
                    meeting_code,
                    {
                        "type": "meeting-ended",
                        "from": connected_peer_id,
                        "participant_id": connected_participant_id,
                    },
                )
                manager.disconnect(meeting_code, websocket)
                connected_participant_id = None
                connected_peer_id = None
                await websocket.close(code=1000)
                break
            if message_type == "host-poll-create":
                try:
                    poll_input = PollCreate.model_validate({
                        "question": message.get("question"),
                        "options": message.get("options"),
                    })
                except ValidationError as error:
                    detail = error.errors()[0].get("msg", "Invalid poll details")
                    await websocket.send_json({"type": "error", "detail": detail})
                    continue
                poll = Poll(
                    meeting_id=meeting.id,
                    question=poll_input.question,
                    options=[PollOption(text=option) for option in poll_input.options],
                )
                db.add(poll)
                db.commit()
                db.refresh(poll)
                await manager.broadcast(
                    meeting_code,
                    {"type": "poll-created", "poll": serialize_poll(poll, db)},
                    websocket,
                )
                await websocket.send_json({
                    "type": "poll-created",
                    "poll": serialize_poll(poll, db, participant.id),
                })
                continue
            if message_type == "poll-vote":
                poll_id = message.get("poll_id")
                option_id = message.get("option_id")
                if (
                    not isinstance(poll_id, int)
                    or isinstance(poll_id, bool)
                    or not isinstance(option_id, int)
                    or isinstance(option_id, bool)
                ):
                    await websocket.send_json({"type": "error", "detail": "Choose a valid poll option"})
                    continue
                poll = db.scalar(
                    select(Poll).where(
                        Poll.id == poll_id,
                        Poll.meeting_id == meeting.id,
                        Poll.is_active.is_(True),
                    )
                )
                option = db.scalar(
                    select(PollOption).where(
                        PollOption.id == option_id,
                        PollOption.poll_id == poll_id,
                    )
                )
                if poll is None or option is None:
                    await websocket.send_json({"type": "error", "detail": "This poll is closed or the option is invalid"})
                    continue
                vote_statement = sqlite_insert(PollVote).values(
                    poll_id=poll.id,
                    option_id=option.id,
                    participant_id=participant.id,
                    voted_at=datetime.utcnow(),
                )
                db.execute(
                    vote_statement.on_conflict_do_update(
                        index_elements=[PollVote.poll_id, PollVote.participant_id],
                        set_={"option_id": option.id, "voted_at": datetime.utcnow()},
                    )
                )
                db.commit()
                await manager.broadcast(
                    meeting_code,
                    {"type": "poll-updated", "poll": serialize_poll(poll, db)},
                    websocket,
                )
                await websocket.send_json({
                    "type": "poll-updated",
                    "poll": serialize_poll(poll, db, participant.id),
                })
                continue
            if message_type == "host-poll-close":
                poll_id = message.get("poll_id")
                if not isinstance(poll_id, int) or isinstance(poll_id, bool):
                    await websocket.send_json({"type": "error", "detail": "Choose a valid poll"})
                    continue
                poll = db.scalar(
                    select(Poll).where(Poll.id == poll_id, Poll.meeting_id == meeting.id)
                )
                if poll is None:
                    await websocket.send_json({"type": "error", "detail": "Poll not found"})
                    continue
                poll.is_active = False
                db.commit()
                await manager.broadcast(
                    meeting_code,
                    {"type": "poll-updated", "poll": serialize_poll(poll, db)},
                    websocket,
                )
                await websocket.send_json({
                    "type": "poll-updated",
                    "poll": serialize_poll(poll, db, participant.id),
                })
                continue
            if message_type == "leave":
                await manager.broadcast(meeting_code, message, websocket)
                manager.disconnect(meeting_code, websocket)
                connected_participant_id = None
                connected_peer_id = None
                continue
            await manager.broadcast(meeting_code, message, websocket)
    except WebSocketDisconnect:
        pass
    finally:
        if connected_participant_id is not None:
            participant = db.scalar(
                select(Participant).where(
                    Participant.id == connected_participant_id,
                    Participant.meeting_id == meeting.id,
                )
            )
            if participant is not None and participant.left_at is None:
                participant.left_at = datetime.utcnow()
                db.commit()
                await manager.broadcast(
                    meeting_code,
                    {
                        "type": "leave",
                        "from": connected_peer_id,
                        "participant_id": connected_participant_id,
                    },
                    websocket,
                )
        manager.disconnect(meeting_code, websocket)
        db.close()
