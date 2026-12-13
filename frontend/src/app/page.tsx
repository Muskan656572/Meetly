"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { useRouter } from "next/navigation";
import {
  CalendarDays, ChevronDown, ChevronLeft, ChevronRight, Clock3, Copy, LayoutGrid, Plus,
  Search, Settings, Star, Video, Users, X, CalendarPlus, Bell,
} from "lucide-react";
import { api, ApiError, Meeting, MeetingRating, User } from "@/lib/api";

type Modal = "new" | "join" | "schedule" | null;
type AuthMode = "login" | "register";
const JOIN_NOW_WINDOW_MS = 15 * 60 * 1000;

function getScheduledStart(meeting: Meeting): string | null {
  return meeting.scheduled_start ?? meeting.scheduled_at;
}

function getLocalDateKey(date: Date): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function getStartsInLabel(start: string, now: number): string | null {
  const startTime = Date.parse(start);
  if (!Number.isFinite(startTime)) return null;
  const remaining = startTime - now;
  if (remaining < 0) return "Scheduled start passed";
  const minutes = Math.ceil(remaining / 60_000);
  if (minutes === 0) return "Starts in less than 1m";
  const hours = Math.floor(minutes / 60);
  const remainingMinutes = minutes % 60;
  return `Starts in ${hours > 0 ? `${hours}h ` : ""}${remainingMinutes > 0 ? `${remainingMinutes}m` : ""}`.trim();
}

function isJoinNow(meeting: Meeting, now: number | null): boolean {
  if (meeting.status === "in_progress") return true;
  if (now === null) return false;
  const start = getScheduledStart(meeting);
  if (!start) return false;
  const startTime = Date.parse(start);
  return Number.isFinite(startTime) && startTime - now <= JOIN_NOW_WINDOW_MS;
}

export default function Home() {
  const router = useRouter();
  const [profileOpen, setProfileOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [recordingsInfoOpen, setRecordingsInfoOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authMode, setAuthMode] = useState<AuthMode>("login");
  const [authEmail, setAuthEmail] = useState("");
  const [authPassword, setAuthPassword] = useState("");
  const [authDisplayName, setAuthDisplayName] = useState("");
  const [authError, setAuthError] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [currentUser, setCurrentUser] = useState<User | null>(null);
  const [meetings, setMeetings] = useState<Meeting[]>([]);
  const [feedbackMeeting, setFeedbackMeeting] = useState<Meeting | null>(null);
  const [meetingFeedback, setMeetingFeedback] = useState<MeetingRating[]>([]);
  const [feedbackLoading, setFeedbackLoading] = useState(false);
  const [feedbackError, setFeedbackError] = useState("");
  const [modal, setModal] = useState<Modal>(null);
  const [loading, setLoading] = useState(true);
  const [showAllMeetings, setShowAllMeetings] = useState(false);
  const [error, setError] = useState("");
  const [now, setNow] = useState<number | null>(null);
  const [calendarMonth, setCalendarMonth] = useState<Date | null>(null);
  const [selectedCalendarDay, setSelectedCalendarDay] = useState<string | null>(null);
  const [title, setTitle] = useState("Team Meeting");
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [scheduledAt, setScheduledAt] = useState("");
  const [duration, setDuration] = useState(40);

  useEffect(() => {
    const initializeTimer = window.setTimeout(() => {
      const current = new Date();
      setNow(current.getTime());
      setCalendarMonth(new Date(current.getFullYear(), current.getMonth(), 1));
      setSelectedCalendarDay(getLocalDateKey(current));
    }, 0);
    const clockTimer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => {
      window.clearTimeout(initializeTimer);
      window.clearInterval(clockTimer);
    };
  }, []);

  async function load() {
    setLoading(true);
    setError("");
    try { setMeetings(await api.listMeetings()); }
    catch (err) { setError(err instanceof Error ? err.message : "Could not load meetings"); }
    finally { setLoading(false); }
  }

  async function openMeetingFeedback(meeting: Meeting) {
    setFeedbackMeeting(meeting);
    setMeetingFeedback([]);
    setFeedbackError("");
    setFeedbackLoading(true);
    try {
      setMeetingFeedback(await api.listMeetingRatings(meeting.meeting_code));
    } catch (feedbackLoadError) {
      setFeedbackError(feedbackLoadError instanceof Error ? feedbackLoadError.message : "Could not load meeting feedback.");
    } finally {
      setFeedbackLoading(false);
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const user = await api.currentUser();
          setCurrentUser(user);
          setName(user.display_name);
          await load();
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) {
            api.clearAccessToken();
          } else {
            setError(err instanceof Error ? err.message : "Could not load your account");
          }
          setLoading(false);
        }
      })();
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  async function submitAuth(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setAuthBusy(true);
    setAuthError("");
    try {
      const result = authMode === "register"
        ? await api.register({
          email: authEmail,
          display_name: authDisplayName,
          password: authPassword,
        })
        : await api.login({ email: authEmail, password: authPassword });
      api.saveAccessToken(result.access_token);
      setCurrentUser(result.user);
      setName(result.user.display_name);
      setAuthModalOpen(false);
      setProfileOpen(false);
      setAuthPassword("");
      await load();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : "Could not authenticate");
    } finally {
      setAuthBusy(false);
    }
  }

  async function saveProfile() {
    if (!currentUser) return;
    try {
      const updatedUser = await api.updateProfile(name);
      setCurrentUser(updatedUser);
      setName(updatedUser.display_name);
      setSettingsOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update your profile");
    }
  }

  function signOut() {
    api.clearAccessToken();
    setCurrentUser(null);
    setMeetings([]);
    setName("");
    setProfileOpen(false);
  }

  async function createMeeting(scheduled = false) {
    setError("");
    if (!currentUser) {
      setAuthMode("login");
      setAuthError("Sign in or create an account to host or schedule a meeting.");
      setAuthModalOpen(true);
      return;
    }
    if (!name.trim()) {
      setError("Enter your name before creating or scheduling a meeting.");
      return;
    }
    try {
      const meeting = await api.createMeeting({
        title: title || "Team Meeting",
        host_name: name,
        scheduled_at: scheduled && scheduledAt ? new Date(scheduledAt).toISOString() : null,
        duration_minutes: duration,
        password: password || null,
      });
      setModal(null);
      await load();
      if (!scheduled) {
        sessionStorage.setItem(`meetly:meeting-name:${meeting.meeting_code}`, name.trim());
        sessionStorage.setItem(`meetly:meeting-host:${meeting.meeting_code}`, "1");
        router.push(`/meeting/${meeting.meeting_code}`);
      }
    } catch (err) { setError(err instanceof Error ? err.message : "Could not create meeting"); }
  }

  async function joinMeeting() {
    if (!code.trim()) { setError("Enter a meeting code"); return; }
    if (!name.trim()) { setError("Enter your name before joining."); return; }
    try {
      sessionStorage.setItem(`meetly:meeting-name:${code.trim()}`, name.trim());
      sessionStorage.setItem(`meetly:meeting-password:${code.trim()}`, password);
      router.push(`/meeting/${code.trim()}`);
    } catch (err) { setError(err instanceof Error ? err.message : "Could not join meeting"); }
  }

  async function copyCode(meetingCode: string) {
    await navigator.clipboard.writeText(meetingCode);
  }

  function openMeeting(meeting: Meeting) {
    const nameKey = `meetly:meeting-name:${meeting.meeting_code}`;
    const hostKey = `meetly:meeting-host:${meeting.meeting_code}`;
    if (currentUser && meeting.owner_id === currentUser.id) {
      sessionStorage.setItem(nameKey, currentUser.display_name);
      sessionStorage.setItem(hostKey, "1");
    } else {
      sessionStorage.removeItem(nameKey);
      sessionStorage.removeItem(hostKey);
    }
    sessionStorage.removeItem(`meetly:meeting-password:${meeting.meeting_code}`);
    router.push(`/meeting/${meeting.meeting_code}`);
  }

  const upcoming = meetings.filter((m) =>
    m.status === "scheduled" || m.status === "upcoming" || m.status === "in_progress",
  );
  const normalizedSearchQuery = searchQuery.trim().toLowerCase();
  const searchResults = normalizedSearchQuery
    ? meetings.filter((meeting) =>
      [meeting.title, meeting.meeting_code, meeting.host_name]
        .some((value) => value.toLowerCase().includes(normalizedSearchQuery)),
    )
    : [];
  const scheduledMeetings = meetings
    .filter((meeting) => meeting.status !== "ended" && getScheduledStart(meeting))
    .sort((left, right) => Date.parse(getScheduledStart(left) || "") - Date.parse(getScheduledStart(right) || ""));
  const meetingsByDay = new Map<string, Meeting[]>();
  scheduledMeetings.forEach((meeting) => {
    const start = getScheduledStart(meeting);
    if (!start) return;
    const date = new Date(start);
    if (!Number.isFinite(date.getTime())) return;
    const dateKey = getLocalDateKey(date);
    meetingsByDay.set(dateKey, [...(meetingsByDay.get(dateKey) || []), meeting]);
  });
  const monthOffset = calendarMonth
    ? new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1).getDay()
    : 0;
  const calendarDays = calendarMonth
    ? Array.from(
      { length: 42 },
      (_, index) => new Date(calendarMonth.getFullYear(), calendarMonth.getMonth(), 1 - monthOffset + index),
    )
    : [];
  const selectedDate = selectedCalendarDay ? new Date(`${selectedCalendarDay}T00:00:00`) : null;
  const selectedDayMeetings = selectedCalendarDay ? meetingsByDay.get(selectedCalendarDay) || [] : [];

  function changeCalendarMonth(offset: number) {
    if (!calendarMonth) return;
    const nextMonth = new Date(calendarMonth.getFullYear(), calendarMonth.getMonth() + offset, 1);
    setCalendarMonth(nextMonth);
    setSelectedCalendarDay(getLocalDateKey(nextMonth));
  }

  return (
    <div className="min-h-screen bg-slate-50">
      <header className="fixed inset-x-0 top-0 z-30 h-16 border-b border-slate-200 bg-white">
        <div className="mx-auto flex h-full max-w-[1440px] items-center px-5 lg:px-8">
          <button onClick={() => router.push("/")} className="flex items-center gap-2 text-xl font-bold text-blue-600">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-blue-600 text-white"><Video size={20} /></span>
            Meetly
          </button>
          <nav className="ml-10 hidden items-center gap-7 text-sm font-medium md:flex">
            <button onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} className="text-blue-600">Dashboard</button>
            <button onClick={() => setModal("join")} className="text-slate-600 hover:text-slate-900">Meetings</button>
            <button onClick={() => setRecordingsInfoOpen(true)} className="text-slate-600 hover:text-slate-900">Recordings</button>
          </nav>
          <div className="relative ml-auto flex items-center gap-3">
            <button title="Search meetings" aria-label="Search meetings" onClick={() => { setSearchQuery(""); setSearchOpen(true); }} className="rounded-full p-2 text-slate-500 hover:bg-slate-100"><Search size={19} /></button>
            <button title="Notifications" onClick={() => setError("You are all caught up.")} className="rounded-full p-2 text-slate-500 hover:bg-slate-100"><Bell size={19} /></button>
            {currentUser ? (
              <>
                <button onClick={() => setProfileOpen((open) => !open)} className="flex items-center gap-2 rounded-full p-1 hover:bg-slate-100" aria-expanded={profileOpen}>
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-indigo-600 text-sm font-bold text-white">{currentUser.display_name.charAt(0).toUpperCase()}</span>
                  <ChevronDown size={16} className="text-slate-500" />
                </button>
                {profileOpen && (
                  <div className="absolute right-0 top-12 w-60 rounded-xl border border-slate-200 bg-white p-2 shadow-xl">
                    <div className="border-b border-slate-100 px-3 py-2"><b className="block text-sm text-slate-900">{currentUser.display_name}</b><span className="text-xs text-slate-500">{currentUser.email}</span></div>
                    <button onClick={() => { setProfileOpen(false); setSettingsOpen(true); }} className="mt-1 flex w-full items-center gap-2 rounded-lg px-3 py-2 text-sm text-slate-700 hover:bg-slate-50"><Settings size={16} />Settings</button>
                    <button onClick={signOut} className="flex w-full rounded-lg px-3 py-2 text-left text-sm text-slate-700 hover:bg-slate-50">Sign out</button>
                  </div>
                )}
              </>
            ) : (
              <button onClick={() => { setAuthMode("login"); setAuthModalOpen(true); }} className="rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700">Sign in</button>
            )}
          </div>
        </div>
      </header>

      <aside className="fixed bottom-0 left-0 top-16 hidden w-20 border-r border-slate-200 bg-white md:block">
        <div className="flex flex-col items-center gap-2 py-5">
          <button title="Dashboard" onClick={() => window.scrollTo({ top: 0, behavior: "smooth" })} className="grid h-11 w-11 place-items-center rounded-xl bg-blue-50 text-blue-600"><LayoutGrid size={21} /></button>
          <button title="Meeting" onClick={() => setModal("join")} className="grid h-11 w-11 place-items-center rounded-xl text-slate-500 hover:bg-slate-100"><Video size={21} /></button>
          <button title="Schedule" onClick={() => setModal("schedule")} className="grid h-11 w-11 place-items-center rounded-xl text-slate-500 hover:bg-slate-100"><CalendarDays size={21} /></button>
          <button title="Settings" onClick={() => setSettingsOpen(true)} className="mt-4 grid h-11 w-11 place-items-center rounded-xl text-slate-500 hover:bg-slate-100"><Settings size={21} /></button>
        </div>
      </aside>

      <main className="mx-auto max-w-[1440px] px-5 pb-16 pt-24 md:pl-28 lg:pl-32 lg:pr-10">
        <div className="mb-8 flex items-end justify-between">
          <div><p className="text-sm text-slate-500">Your video meeting workspace</p><h1 className="mt-1 text-3xl font-bold text-slate-900">Welcome to Meetly</h1></div>
          <button onClick={() => setModal("schedule")} className="hidden rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 shadow-sm sm:block">Schedule meeting</button>
        </div>

        <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          {[
            { label: "New meeting", icon: Plus, color: "bg-blue-600", modal: "new" as Modal },
            { label: "Join", icon: Users, color: "bg-orange-500", modal: "join" as Modal },
            { label: "Schedule", icon: CalendarPlus, color: "bg-emerald-500", modal: "schedule" as Modal },
            { label: "Share screen", icon: Copy, color: "bg-violet-500", modal: null },
          ].map((item) => (
            <button key={item.label} onClick={() => item.modal ? setModal(item.modal) : setModal("join")} className="flex min-h-28 flex-col items-start justify-between rounded-2xl bg-white p-5 text-left shadow-sm ring-1 ring-slate-200 transition hover:-translate-y-0.5 hover:shadow-md">
              <span className={`grid h-11 w-11 place-items-center rounded-xl ${item.color} text-white`}><item.icon size={21} /></span>
              <span className="mt-4 text-sm font-semibold text-slate-800">{item.label}</span>
            </button>
          ))}
        </section>

        {error && <div className="mt-5 flex items-center justify-between rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700"><span>{error}</span><button onClick={() => setError("")}><X size={16} /></button></div>}

        <section className="mt-8 grid gap-6 lg:grid-cols-[1fr_360px]">
          <div>
            <div className="mb-4 flex items-center justify-between"><h2 className="text-lg font-bold">Upcoming meetings</h2><button onClick={() => setShowAllMeetings((show) => !show)} className="text-sm font-semibold text-blue-600">{showAllMeetings ? "Show less" : "View all"}</button></div>
            {loading ? <div className="h-32 animate-pulse rounded-xl bg-slate-200" /> : upcoming.length === 0 ? (
              <div className="grid min-h-32 place-items-center rounded-xl border border-dashed border-slate-300 bg-white text-center"><div><CalendarDays className="mx-auto text-slate-400" /><p className="mt-2 text-sm text-slate-500">No upcoming meetings</p></div></div>
            ) : (
              <div className={`grid gap-3 overflow-y-auto overscroll-contain pr-1 md:grid-cols-2 ${showAllMeetings ? "max-h-none" : "max-h-[60vh]"}`}>
                {upcoming.map((meeting) => {
                  const scheduledStart = getScheduledStart(meeting);
                  const startsIn = scheduledStart && now !== null ? getStartsInLabel(scheduledStart, now) : null;
                  const joinNow = isJoinNow(meeting, now);
                  return (
                    <article key={meeting.id} className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
                      <div className="flex items-start justify-between"><div className="grid h-10 w-10 place-items-center rounded-lg bg-blue-50 text-blue-600"><Video size={19} /></div><button onClick={() => copyCode(meeting.meeting_code)} title="Copy code" className="text-slate-400 hover:text-blue-600"><Copy size={17} /></button></div>
                      <h3 className="mt-4 font-bold text-slate-900">{meeting.title}</h3>
                      <p className="mt-1 flex items-center gap-1.5 text-xs text-slate-500"><Clock3 size={13} />{meeting.status === "in_progress" ? "In progress" : scheduledStart ? new Date(scheduledStart).toLocaleString() : "Instant meeting"} · {meeting.duration_minutes} min</p>
                      {startsIn && meeting.status !== "in_progress" && <p className="mt-2 text-xs font-semibold text-slate-600">{startsIn}</p>}
                      <div className="mt-4 flex items-center justify-between"><code className="text-xs text-slate-500">{meeting.meeting_code}</code><button onClick={() => openMeeting(meeting)} className={`rounded-lg px-3 py-2 text-xs font-bold text-white ${joinNow ? "bg-red-600 hover:bg-red-700" : "bg-blue-600 hover:bg-blue-700"}`}>{joinNow ? "Join now" : "Join"}</button></div>
                    </article>
                  );
                })}
              </div>
            )}
          </div>
          <div>
            <section className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-lg font-bold">Calendar</h2>
                <div className="flex items-center gap-1">
                  <button onClick={() => changeCalendarMonth(-1)} aria-label="Previous month" title="Previous month" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><ChevronLeft size={17} /></button>
                  <button onClick={() => changeCalendarMonth(1)} aria-label="Next month" title="Next month" className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"><ChevronRight size={17} /></button>
                </div>
              </div>
              <p className="mb-3 text-center text-sm font-semibold text-slate-700">{calendarMonth?.toLocaleDateString(undefined, { month: "long", year: "numeric" }) || "Loading calendar..."}</p>
              <div className="grid grid-cols-7 gap-1 text-center">
                {["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"].map((weekday) => (
                  <span key={weekday} className="py-1 text-xs font-semibold text-slate-400">{weekday}</span>
                ))}
                {calendarDays.map((day) => {
                  const dateKey = getLocalDateKey(day);
                  const inMonth = day.getMonth() === calendarMonth?.getMonth();
                  const dayHasMeetings = (meetingsByDay.get(dateKey)?.length || 0) > 0;
                  const selected = dateKey === selectedCalendarDay;
                  return (
                    <button
                      key={dateKey}
                      onClick={() => {
                        if (!inMonth) setCalendarMonth(new Date(day.getFullYear(), day.getMonth(), 1));
                        setSelectedCalendarDay(dateKey);
                      }}
                      aria-label={`${day.toLocaleDateString()}${dayHasMeetings ? ", meetings scheduled" : ""}`}
                      aria-pressed={selected}
                      className={`flex min-h-10 flex-col items-center justify-center rounded-lg text-xs transition ${selected ? "bg-blue-600 font-bold text-white" : inMonth ? "text-slate-700 hover:bg-blue-50" : "text-slate-300 hover:bg-slate-50"}`}
                    >
                      <span>{day.getDate()}</span>
                      {dayHasMeetings && <span className={`mt-0.5 h-1.5 w-1.5 rounded-full ${selected ? "bg-white" : "bg-blue-600"}`} />}
                    </button>
                  );
                })}
              </div>
              <div className="mt-4 border-t border-slate-100 pt-3">
                <h3 className="mb-2 text-sm font-semibold text-slate-800">{selectedDate?.toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" }) || "Loading date..."}</h3>
                {!selectedCalendarDay ? (
                  <p className="text-xs text-slate-500">Loading calendar...</p>
                ) : selectedDayMeetings.length === 0 ? (
                  <p className="text-xs text-slate-500">No scheduled meetings on this day.</p>
                ) : (
                  <div className="max-h-44 space-y-2 overflow-y-auto">
                    {selectedDayMeetings.map((meeting) => {
                      const start = getScheduledStart(meeting);
                      const startsIn = start && now !== null ? getStartsInLabel(start, now) : null;
                      const joinNow = isJoinNow(meeting, now);
                      return (
                        <button key={meeting.id} onClick={() => openMeeting(meeting)} className="flex w-full items-center justify-between gap-2 rounded-lg bg-slate-50 px-3 py-2 text-left hover:bg-blue-50">
                          <span className="min-w-0">
                            <span className="block truncate text-xs font-semibold text-slate-800">{meeting.title}</span>
                            <span className="block text-xs text-slate-500">{start ? new Date(start).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : ""}{startsIn ? ` · ${startsIn}` : ""}</span>
                          </span>
                          <span className={`shrink-0 text-[11px] font-bold ${joinNow ? "text-red-600" : "text-blue-600"}`}>{joinNow ? "Join now" : "Open"}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
            </section>
            <div className="mb-4 mt-6 flex items-center justify-between"><h2 className="text-lg font-bold">Recent meetings</h2></div>
            <div className="max-h-[60vh] overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-white p-2 shadow-sm">
              {meetings.filter((m) => m.status === "ended").length === 0 ? <p className="p-5 text-center text-sm text-slate-500">No recent meetings</p> :
                meetings.filter((m) => m.status === "ended").map((m) => (
                  <div key={m.id} className="flex items-center gap-2 rounded-lg pr-2 hover:bg-slate-50">
                    <button onClick={() => copyCode(m.meeting_code)} className="flex min-w-0 flex-1 items-center gap-3 rounded-lg p-3 text-left">
                      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-slate-100"><Video size={16} /></span>
                      <span className="min-w-0">
                        <b className="block truncate text-sm">{m.title}</b>
                        <small className="text-slate-500">{new Date(m.created_at).toLocaleDateString()}</small>
                        {typeof m.average_rating === "number" && (m.rating_count ?? 0) > 0 && <small className="mt-1 flex items-center gap-1 text-amber-600"><Star size={12} fill="currentColor" />{m.average_rating.toFixed(1)} <span className="text-slate-500">({m.rating_count} {m.rating_count === 1 ? "rating" : "ratings"})</span></small>}
                      </span>
                    </button>
                    <button
                      onClick={() => void openMeetingFeedback(m)}
                      disabled={(m.rating_count ?? 0) === 0}
                      className="shrink-0 rounded-lg px-2 py-2 text-xs font-semibold text-blue-700 hover:bg-blue-50 disabled:cursor-default disabled:text-slate-400 disabled:hover:bg-transparent sm:px-3"
                    >
                      {(m.rating_count ?? 0) > 0 ? "View feedback" : "No feedback yet"}
                    </button>
                  </div>
                ))}
            </div>
          </div>
        </section>
      </main>

      {modal && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && setModal(null)}>
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-5 flex items-center justify-between"><h2 className="text-xl font-bold">{modal === "join" ? "Join a meeting" : modal === "schedule" ? "Schedule a meeting" : "Start a new meeting"}</h2><button onClick={() => setModal(null)} className="rounded-full p-2 hover:bg-slate-100"><X size={18} /></button></div>
            <div className="space-y-4">
              {modal !== "join" && <label className="block text-sm font-semibold text-slate-700">Meeting title<input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" value={title} onChange={(e) => setTitle(e.target.value)} /></label>}
              <label className="block text-sm font-semibold text-slate-700">Your name<input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" value={name} onChange={(e) => setName(e.target.value)} /></label>
              {modal === "join" && <label className="block text-sm font-semibold text-slate-700">Meeting code<input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" placeholder="10-digit code" value={code} onChange={(e) => setCode(e.target.value)} /></label>}
              {modal !== "new" && <label className="block text-sm font-semibold text-slate-700">Password (optional)<input type="password" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" value={password} onChange={(e) => setPassword(e.target.value)} /></label>}
              {modal === "schedule" && <><label className="block text-sm font-semibold text-slate-700">Date and time<input type="datetime-local" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" value={scheduledAt} onChange={(e) => setScheduledAt(e.target.value)} /></label><label className="block text-sm font-semibold text-slate-700">Duration (minutes)<input type="number" min="5" max="480" className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" value={duration} onChange={(e) => setDuration(Number(e.target.value))} /></label></>}
              {modal === "join" ? <button onClick={joinMeeting} className="w-full rounded-lg bg-blue-600 py-3 font-bold text-white">Join meeting</button> : <button onClick={() => createMeeting(modal === "schedule")} className="w-full rounded-lg bg-blue-600 py-3 font-bold text-white">{modal === "schedule" ? "Schedule meeting" : "Start meeting"}</button>}
            </div>
          </div>
        </div>
      )}

      {feedbackMeeting && (
        <div
          className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4 backdrop-blur-sm"
          onMouseDown={(event) => event.target === event.currentTarget && setFeedbackMeeting(null)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="meeting-feedback-title"
            onKeyDown={(event) => {
              if (event.key === "Escape") setFeedbackMeeting(null);
            }}
            className="w-full max-w-lg rounded-2xl bg-white p-5 shadow-2xl sm:p-6"
          >
            <div className="mb-4 flex items-start justify-between gap-4">
              <div>
                <h2 id="meeting-feedback-title" className="text-xl font-bold text-slate-900">Meeting feedback</h2>
                <p className="mt-1 text-sm text-slate-500">{feedbackMeeting.title}</p>
              </div>
              <button onClick={() => setFeedbackMeeting(null)} aria-label="Close meeting feedback" className="rounded-full p-2 text-slate-500 hover:bg-slate-100"><X size={18} /></button>
            </div>
            {feedbackLoading ? (
              <p className="py-8 text-center text-sm text-slate-500">Loading feedback...</p>
            ) : feedbackError ? (
              <p role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{feedbackError}</p>
            ) : meetingFeedback.length === 0 ? (
              <p className="py-8 text-center text-sm text-slate-500">No feedback has been submitted yet.</p>
            ) : (
              <ul className="max-h-[55vh] space-y-3 overflow-y-auto">
                {meetingFeedback.map((item) => (
                  <li key={item.id} className="rounded-xl border border-slate-200 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <b className="truncate text-sm text-slate-900">{item.participant_name}</b>
                      <span className="flex shrink-0 items-center gap-1 text-sm font-semibold text-amber-600"><Star size={14} fill="currentColor" />{item.rating}/5</span>
                    </div>
                    <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">{item.comment || "No written comment."}</p>
                    <small className="mt-2 block text-slate-400">{new Date(item.created_at).toLocaleString()}</small>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      )}

      {searchOpen && (
        <div
          className="fixed inset-0 z-50 grid place-items-start justify-center overflow-y-auto bg-slate-950/40 p-4 pt-[12vh] backdrop-blur-sm"
          onMouseDown={(event) => event.target === event.currentTarget && setSearchOpen(false)}
        >
          <section
            role="dialog"
            aria-modal="true"
            aria-labelledby="meeting-search-title"
            onKeyDown={(event) => {
              if (event.key === "Escape") setSearchOpen(false);
            }}
            className="w-full max-w-xl rounded-2xl bg-white p-5 shadow-2xl sm:p-6"
          >
            <div className="mb-4 flex items-center justify-between">
              <div>
                <h2 id="meeting-search-title" className="text-xl font-bold text-slate-900">Search meetings</h2>
                <p className="mt-1 text-sm text-slate-500">Find a meeting by title, code, or host.</p>
              </div>
              <button onClick={() => setSearchOpen(false)} aria-label="Close meeting search" className="rounded-full p-2 text-slate-500 hover:bg-slate-100"><X size={18} /></button>
            </div>
            <label className="flex items-center gap-2 rounded-xl border border-slate-300 px-3 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-100">
              <Search size={18} className="shrink-0 text-slate-400" />
              <input
                autoFocus
                type="search"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Meeting title, code, or host"
                aria-label="Search by meeting title, code, or host"
                className="min-w-0 flex-1 py-3 text-sm text-slate-900 outline-none"
              />
            </label>
            <div className="mt-4 max-h-[50vh] overflow-y-auto">
              {!currentUser ? (
                <div className="rounded-xl bg-slate-50 p-5 text-center">
                  <p className="text-sm text-slate-600">Sign in to search your meetings.</p>
                  <button
                    onClick={() => { setSearchOpen(false); setAuthMode("login"); setAuthModalOpen(true); }}
                    className="mt-3 rounded-lg bg-blue-600 px-4 py-2 text-sm font-semibold text-white hover:bg-blue-700"
                  >
                    Sign in
                  </button>
                </div>
              ) : !normalizedSearchQuery ? (
                <p className="rounded-xl bg-slate-50 p-5 text-center text-sm text-slate-500">Type a title, meeting code, or host name to search your meetings.</p>
              ) : searchResults.length === 0 ? (
                <div className="rounded-xl bg-slate-50 p-5 text-center">
                  <p className="text-sm text-slate-600">No meetings match “{searchQuery.trim()}”.</p>
                </div>
              ) : (
                <div className="space-y-2">
                  {searchResults.map((meeting) => {
                    const canJoin = meeting.status !== "ended";
                    const scheduledStart = getScheduledStart(meeting);
                    return (
                      <div key={meeting.id} className="flex items-center justify-between gap-3 rounded-xl border border-slate-200 p-3">
                        <div className="min-w-0">
                          <p className="truncate text-sm font-semibold text-slate-900">{meeting.title}</p>
                          <p className="mt-1 truncate text-xs text-slate-500">
                            {meeting.meeting_code} · {meeting.host_name}
                            {meeting.status === "ended" ? " · Ended" : scheduledStart ? ` · ${new Date(scheduledStart).toLocaleString()}` : ""}
                          </p>
                        </div>
                        {canJoin ? (
                          <button
                            onClick={() => { setSearchOpen(false); openMeeting(meeting); }}
                            className="shrink-0 rounded-lg bg-blue-600 px-3 py-2 text-xs font-bold text-white hover:bg-blue-700"
                          >
                            Open
                          </button>
                        ) : (
                          <button
                            onClick={() => void copyCode(meeting.meeting_code)}
                            className="shrink-0 rounded-lg bg-slate-100 px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-200"
                          >
                            Copy code
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
            <button onClick={() => { setSearchOpen(false); setModal("join"); }} className="mt-4 w-full rounded-lg border border-slate-300 py-2.5 text-sm font-semibold text-slate-700 hover:bg-slate-50">
              Join with a meeting code
            </button>
          </section>
        </div>
      )}

      {authModalOpen && (
        <div className="fixed inset-0 z-[60] grid place-items-center bg-slate-950/50 p-4 backdrop-blur-sm">
          <form onSubmit={submitAuth} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-5">
              <p className="text-sm font-semibold text-blue-600">MEETLY ACCOUNT</p>
              <h2 className="mt-1 text-2xl font-bold text-slate-900">{authMode === "register" ? "Create your account" : "Sign in"}</h2>
              <p className="mt-1 text-sm text-slate-500">Accounts let you create meetings and manage your schedule. Guests can still join with an invite.</p>
            </div>
            {authMode === "register" && (
              <label className="mb-4 block text-sm font-semibold text-slate-700">
                Display name
                <input required minLength={1} maxLength={100} value={authDisplayName} onChange={(event) => setAuthDisplayName(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" autoComplete="name" />
              </label>
            )}
            <label className="mb-4 block text-sm font-semibold text-slate-700">
              Email
              <input required type="email" value={authEmail} onChange={(event) => setAuthEmail(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" autoComplete="email" />
            </label>
            <label className="block text-sm font-semibold text-slate-700">
              Password
              <input required type="password" minLength={authMode === "register" ? 8 : undefined} maxLength={128} value={authPassword} onChange={(event) => setAuthPassword(event.target.value)} className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" autoComplete={authMode === "register" ? "new-password" : "current-password"} />
            </label>
            {authError && <p role="alert" className="mt-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{authError}</p>}
            <button disabled={authBusy} type="submit" className="mt-5 w-full rounded-lg bg-blue-600 py-3 font-bold text-white disabled:opacity-60">
              {authBusy ? "Please wait..." : authMode === "register" ? "Create account" : "Sign in"}
            </button>
            <p className="mt-4 text-center text-sm text-slate-600">
              {authMode === "register" ? "Already have an account?" : "New to Meetly?"}{" "}
              <button type="button" onClick={() => { setAuthMode(authMode === "register" ? "login" : "register"); setAuthError(""); }} className="font-semibold text-blue-600">
                {authMode === "register" ? "Sign in" : "Create account"}
              </button>
            </p>
            <button type="button" onClick={() => { setAuthModalOpen(false); setAuthError(""); }} className="mt-3 w-full rounded-lg py-2 text-sm text-slate-500 hover:bg-slate-50">Continue as guest</button>
          </form>
        </div>
      )}

      {settingsOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && setSettingsOpen(false)}>
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-5 flex items-center justify-between"><h2 className="text-xl font-bold">Settings</h2><button onClick={() => setSettingsOpen(false)} className="rounded-full p-2 hover:bg-slate-100"><X size={18} /></button></div>
            <label className="block text-sm font-semibold text-slate-700">Display name<input className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5" value={name} onChange={(e) => setName(e.target.value)} /></label>
            <p className="mt-4 rounded-lg bg-slate-50 p-3 text-sm text-slate-500">Camera and microphone permission is controlled by your browser.</p>
            <button onClick={saveProfile} className="mt-5 w-full rounded-lg bg-blue-600 py-3 font-bold text-white">Save settings</button>
          </div>
        </div>
      )}

      {recordingsInfoOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-slate-950/40 p-4 backdrop-blur-sm" onMouseDown={(e) => e.target === e.currentTarget && setRecordingsInfoOpen(false)}>
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl">
            <div className="mb-4 flex items-center justify-between"><h2 className="text-xl font-bold">Meeting recordings</h2><button onClick={() => setRecordingsInfoOpen(false)} aria-label="Close recordings info" className="rounded-full p-2 hover:bg-slate-100"><X size={18} /></button></div>
            <p className="text-sm leading-6 text-slate-600">In a meeting, click the red record button in the bottom controls to start. Click it again to stop and download a WebM recording.</p>
            <p className="mt-3 text-sm leading-6 text-slate-500">This browser-only recording contains this device&apos;s camera and microphone. It is not uploaded or saved to the server.</p>
            <button onClick={() => { setRecordingsInfoOpen(false); setModal("join"); }} className="mt-5 w-full rounded-lg bg-blue-600 py-3 font-bold text-white">Join a meeting</button>
          </div>
        </div>
      )}
    </div>
  );
}
