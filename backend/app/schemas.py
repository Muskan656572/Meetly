from datetime import datetime
from pydantic import BaseModel, EmailStr, Field, field_validator


class RegisterRequest(BaseModel):
    email: EmailStr
    display_name: str = Field(min_length=1, max_length=100)
    password: str = Field(min_length=8, max_length=128)


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class UserUpdate(BaseModel):
    display_name: str = Field(min_length=1, max_length=100)


class UserOut(BaseModel):
    id: int
    email: EmailStr
    display_name: str

    model_config = {"from_attributes": True}


class AuthOut(BaseModel):
    access_token: str
    token_type: str = "bearer"
    user: UserOut


class MeetingCreate(BaseModel):
    title: str = Field(default="Instant Meeting", min_length=1, max_length=200)
    host_name: str = Field(default="Host", min_length=1, max_length=100)
    scheduled_at: datetime | None = None
    duration_minutes: int = Field(default=40, ge=5, le=480)
    password: str | None = Field(default=None, max_length=100)


class MeetingUpdate(BaseModel):
    title: str | None = Field(default=None, min_length=1, max_length=200)
    scheduled_at: datetime | None = None
    duration_minutes: int | None = Field(default=None, ge=5, le=480)
    password: str | None = Field(default=None, max_length=100)
    status: str | None = None


class ParticipantCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    is_host: bool = False
    request_id: str | None = None


class JoinRequestCreate(BaseModel):
    name: str = Field(min_length=1, max_length=100)


class JoinRequestDecision(BaseModel):
    approved: bool


class PollCreate(BaseModel):
    question: str = Field(min_length=1, max_length=200)
    options: list[str] = Field(min_length=2, max_length=6)

    @field_validator("question")
    @classmethod
    def normalize_question(cls, value: str) -> str:
        value = value.strip()
        if not value:
            raise ValueError("Poll question cannot be empty")
        return value

    @field_validator("options")
    @classmethod
    def normalize_options(cls, values: list[str]) -> list[str]:
        options = [value.strip() for value in values]
        if any(not value or len(value) > 100 for value in options):
            raise ValueError("Poll options must contain 1 to 100 characters")
        if len({value.casefold() for value in options}) != len(options):
            raise ValueError("Poll options must be unique")
        return options


class JoinRequestOut(BaseModel):
    request_id: str
    meeting_id: int
    name: str
    status: str
    created_at: datetime
    responded_at: datetime | None

    model_config = {"from_attributes": True}


class ParticipantOut(BaseModel):
    id: int
    meeting_id: int
    name: str
    is_host: bool
    joined_at: datetime
    left_at: datetime | None

    model_config = {"from_attributes": True}


class ParticipantJoinOut(ParticipantOut):
    signaling_token: str
    rating_token: str


class MeetingOut(BaseModel):
    id: int
    meeting_code: str
    owner_id: int | None
    title: str
    host_name: str
    scheduled_at: datetime | None
    duration_minutes: int
    status: str
    created_at: datetime
    ended_at: datetime | None
    participants: list[ParticipantOut] = []
    average_rating: float | None = None
    rating_count: int = 0

    model_config = {"from_attributes": True}


class MeetingRatingCreate(BaseModel):
    rating_token: str
    rating: int = Field(ge=1, le=5)
    comment: str | None = Field(default=None, max_length=1000)


class MeetingRatingOut(BaseModel):
    id: int
    participant_name: str
    rating: int
    comment: str | None
    created_at: datetime
