export type Meeting = {
  id: number;
  meeting_code: string;
  owner_id: number | null;
  title: string;
  host_name: string;
  scheduled_start?: string | null;
  scheduled_at: string | null;
  duration_minutes: number;
  status: string;
  created_at: string;
  ended_at: string | null;
  average_rating?: number | null;
  rating_count?: number;
  participants: Participant[];
};

export type MeetingRating = {
  id: number;
  participant_name: string;
  rating: number;
  comment: string | null;
  created_at: string;
};

export type Participant = {
  id: number;
  meeting_id: number;
  name: string;
  is_host: boolean;
  joined_at: string;
  left_at: string | null;
  signaling_token?: string | null;
  rating_token?: string | null;
};

export type JoinRequest = {
  request_id: string;
  meeting_id: number;
  name: string;
  status: "pending" | "approved" | "denied" | "joined" | "ended";
  created_at: string;
  responded_at: string | null;
};

export type User = {
  id: number;
  email: string;
  display_name: string;
};

export type AuthResponse = {
  access_token: string;
  token_type: "bearer";
  user: User;
};

const API_URL = process.env.NEXT_PUBLIC_API_URL || "http://localhost:8000";
const TOKEN_KEY = "meetly_access_token";

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
    super(message);
    this.name = "ApiError";
  }
}

function getAccessToken(): string | null {
  return typeof window === "undefined" ? null : window.localStorage.getItem(TOKEN_KEY);
}

async function request<T>(path: string, options?: RequestInit): Promise<T> {
  const headers = new Headers(options?.headers);
  headers.set("Content-Type", "application/json");
  const token = getAccessToken();
  if (token) headers.set("Authorization", `Bearer ${token}`);
  const response = await fetch(`${API_URL}${path}`, {
    ...options,
    headers,
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({ detail: response.statusText }));
    throw new ApiError(body.detail || "Request failed", response.status);
  }
  if (response.status === 204) return undefined as T;
  return response.json();
}

export const api = {
  getAccessToken,
  saveAccessToken: (token: string) => window.localStorage.setItem(TOKEN_KEY, token),
  clearAccessToken: () => window.localStorage.removeItem(TOKEN_KEY),
  register: (body: { email: string; display_name: string; password: string }) =>
    request<AuthResponse>("/api/auth/register", { method: "POST", body: JSON.stringify(body) }),
  login: (body: { email: string; password: string }) =>
    request<AuthResponse>("/api/auth/login", { method: "POST", body: JSON.stringify(body) }),
  currentUser: () => request<User>("/api/auth/me"),
  updateProfile: (display_name: string) =>
    request<User>("/api/auth/me", { method: "PATCH", body: JSON.stringify({ display_name }) }),
  health: () => request<{ status: string }>("/health"),
  listMeetings: (status?: string) =>
    request<Meeting[]>(`/api/meetings${status ? `?status=${encodeURIComponent(status)}` : ""}`),
  getMeeting: (code: string) => request<Meeting>(`/api/meetings/${code}`),
  createMeeting: (body: {
    title: string;
    host_name: string;
    scheduled_at?: string | null;
    duration_minutes: number;
    password?: string | null;
  }) =>
    request<Meeting>("/api/meetings", { method: "POST", body: JSON.stringify(body) }),
  updateMeeting: (code: string, body: Partial<Meeting>) =>
    request<Meeting>(`/api/meetings/${code}`, { method: "PATCH", body: JSON.stringify(body) }),
  deleteMeeting: (code: string) =>
    request<void>(`/api/meetings/${code}`, { method: "DELETE" }),
  requestToJoin: (code: string, name: string, password?: string) =>
    request<JoinRequest>(
      `/api/meetings/${code}/join-requests${password ? `?password=${encodeURIComponent(password)}` : ""}`,
      { method: "POST", body: JSON.stringify({ name }) },
    ),
  pendingJoinRequests: (code: string) =>
    request<JoinRequest[]>(`/api/meetings/${code}/join-requests/pending`),
  approveAllJoinRequests: (code: string) =>
    request<JoinRequest[]>(`/api/meetings/${code}/join-requests/approve-all`, { method: "POST" }),
  getJoinRequest: (code: string, requestId: string) =>
    request<JoinRequest>(`/api/meetings/${code}/join-requests/${requestId}`),
  cancelJoinRequest: (code: string, requestId: string) =>
    request<void>(`/api/meetings/${code}/join-requests/${requestId}`, { method: "DELETE" }),
  decideJoinRequest: (code: string, requestId: string, approved: boolean) =>
    request<JoinRequest>(`/api/meetings/${code}/join-requests/${requestId}`, {
      method: "PATCH",
      body: JSON.stringify({ approved }),
    }),
  joinMeeting: (code: string, name: string, password?: string, isHost = false, requestId?: string) =>
    request<Participant>(
      `/api/meetings/${code}/join${password ? `?password=${encodeURIComponent(password)}` : ""}`,
      { method: "POST", body: JSON.stringify({ name, is_host: isHost, request_id: requestId }) },
    ),
  leaveMeeting: (code: string, participantId: number) =>
    request<Participant>(`/api/meetings/${code}/leave/${participantId}`, { method: "POST" }),
  removeParticipant: (code: string, participantId: number) =>
    request<Participant>(`/api/meetings/${code}/participants/${participantId}/remove`, { method: "POST" }),
  endMeeting: (code: string) =>
    request<{ status: string }>(`/api/meetings/${code}/end`, { method: "POST" }),
  submitMeetingRating: (code: string, ratingToken: string, rating: number, comment: string) =>
    request<{ status: string }>(`/api/meetings/${code}/ratings`, {
      method: "POST",
      body: JSON.stringify({ rating_token: ratingToken, rating, comment }),
    }),
  listMeetingRatings: (code: string) =>
    request<MeetingRating[]>(`/api/meetings/${code}/ratings`),
};
