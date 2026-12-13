"use client";

import { Suspense } from "react";
import { useCallback, useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useParams, useRouter } from "next/navigation";
import {
  Mic, MicOff, Video, VideoOff, MonitorUp, Users, MessageSquare,
  PhoneOff, Copy, MoreVertical, ShieldCheck, Circle, Square, UserX, VolumeX, Volume2, Send,
  Hand, Smile, BarChart3, Star, X,
} from "lucide-react";
import { api, JoinRequest, Meeting, Participant } from "@/lib/api";

type RemoteStream = { peerId: string; stream: MediaStream };
type ChatMessage = { id: string; peerId: string; sender: string; text: string; sentAt: string };
type RaisedHand = { participantId: number; name: string };
type EmojiReaction = { id: string; participantId: number; name: string; emoji: ReactionEmoji; leftPercent: number };
type MeetingPollOption = { id: number; text: string; votes: number };
type MeetingPoll = {
  id: number;
  question: string;
  options: MeetingPollOption[];
  total_votes: number;
  is_active: boolean;
  my_vote?: number | null;
};
type AdmissionStatus = "idle" | "requesting" | "waiting" | "admitted" | "rejected" | "ended" | "error";
const REACTION_OPTIONS = ["👍", "❤️", "👏", "😂"] as const;
type ReactionEmoji = typeof REACTION_OPTIONS[number];

function isReactionEmoji(value: unknown): value is ReactionEmoji {
  return REACTION_OPTIONS.some((emoji) => emoji === value);
}

function isMeetingPoll(value: unknown): value is MeetingPoll {
  if (!value || typeof value !== "object") return false;
  const poll = value as Record<string, unknown>;
  return Number.isInteger(poll.id)
    && typeof poll.question === "string"
    && Array.isArray(poll.options)
    && poll.options.every((option) => (
      Boolean(option)
      && typeof option === "object"
      && Number.isInteger((option as Record<string, unknown>).id)
      && typeof (option as Record<string, unknown>).text === "string"
      && Number.isInteger((option as Record<string, unknown>).votes)
    ))
    && Number.isInteger(poll.total_votes)
    && typeof poll.is_active === "boolean";
}

function isIceCandidateInit(value: unknown): value is RTCIceCandidateInit {
  return Boolean(value)
    && typeof value === "object"
    && typeof (value as Record<string, unknown>).candidate === "string";
}

function MeetingRoomInner() {
  const params = useParams();
  const router = useRouter();
  const code = String(params.code);
  const [name, setName] = useState("");
  const [prejoinName, setPrejoinName] = useState("");
  const [meetingPassword, setMeetingPassword] = useState("");
  const [isHost, setIsHost] = useState(false);

  const [meeting, setMeeting] = useState<Meeting | null>(null);
  const [participant, setParticipant] = useState<Participant | null>(null);
  const [participants, setParticipants] = useState<Participant[]>([]);
  const [pendingJoinRequests, setPendingJoinRequests] = useState<JoinRequest[]>([]);
  const [admittingAll, setAdmittingAll] = useState(false);
  const [remoteStreams, setRemoteStreams] = useState<RemoteStream[]>([]);
  const [remoteMediaStates, setRemoteMediaStates] = useState<Record<string, { cameraOn: boolean; micOn: boolean }>>({});
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([]);
  const [chatDraft, setChatDraft] = useState("");
  const [unreadChatCount, setUnreadChatCount] = useState(0);
  const [participantsChanged, setParticipantsChanged] = useState(false);
  const [raisedHands, setRaisedHands] = useState<RaisedHand[]>([]);
  const [handRaised, setHandRaised] = useState(false);
  const [polls, setPolls] = useState<MeetingPoll[]>([]);
  const [pollComposerOpen, setPollComposerOpen] = useState(false);
  const [pollQuestion, setPollQuestion] = useState("");
  const [pollOptions, setPollOptions] = useState(["", ""]);
  const [reactionMenuOpen, setReactionMenuOpen] = useState(false);
  const [reactions, setReactions] = useState<EmojiReaction[]>([]);
  const [admissionStatus, setAdmissionStatus] = useState<AdmissionStatus>("idle");
  const [meetingEnded, setMeetingEnded] = useState(false);
  const [ratingToken, setRatingToken] = useState<string | null>(null);
  const [ratingValue, setRatingValue] = useState(0);
  const [ratingComment, setRatingComment] = useState("");
  const [ratingSubmitting, setRatingSubmitting] = useState(false);
  const [ratingSubmitted, setRatingSubmitted] = useState(false);
  const [ratingError, setRatingError] = useState("");
  const [joinRequestId, setJoinRequestId] = useState<string | null>(null);
  const [micOn, setMicOn] = useState(true);
  const [cameraOn, setCameraOn] = useState(true);
  const [sharing, setSharing] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [panel, setPanel] = useState<"participants" | "chat" | "polls" | null>(null);
  const [remoteAudioEnabled, setRemoteAudioEnabled] = useState(true);
  const [audioPlaybackBlocked, setAudioPlaybackBlocked] = useState(false);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const [showPermissionHelp, setShowPermissionHelp] = useState(false);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  const [mediaStarting, setMediaStarting] = useState(true);

  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRefs = useRef<Map<string, HTMLVideoElement>>(new Map());
  const reactionTimersRef = useRef<Set<number>>(new Set());
  const panelRef = useRef<"participants" | "chat" | "polls" | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const peerIdRef = useRef(`peer-${crypto.randomUUID()}`);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const pendingIceCandidatesRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const peerParticipantsRef = useRef<Map<string, number>>(new Map());
  const participantRef = useRef<Participant | null>(null);
  const admittedRef = useRef(false);
  const joinSignalSentRef = useRef(false);
  const mediaRequestInFlightRef = useRef(false);
  const admissionPollTimerRef = useRef<number | null>(null);
  const pendingRequestsTimerRef = useRef<number | null>(null);
  const participantsTimerRef = useRef<number | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const recordingChunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    chatEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatMessages, panel]);

  useEffect(() => {
    panelRef.current = panel;
  }, [panel]);

  useEffect(() => () => {
    reactionTimersRef.current.forEach((timer) => window.clearTimeout(timer));
    reactionTimersRef.current.clear();
  }, []);

  useEffect(() => {
    let active = true;
    const playPromises = remoteStreams.map(({ peerId, stream }) => {
      const video = remoteVideoRefs.current.get(peerId);
      if (!video) return Promise.resolve(true);
      if (video.srcObject !== stream) video.srcObject = stream;
      video.muted = !remoteAudioEnabled;
      return video.play().then(() => true).catch(() => false);
    });
    if (remoteAudioEnabled) {
      void Promise.all(playPromises).then((results) => {
        if (active) setAudioPlaybackBlocked(results.some((played) => !played));
      });
    }
    return () => { active = false; };
  }, [remoteStreams, remoteAudioEnabled]);

  function getIceServers(): RTCIceServer[] {
    const stun = process.env.NEXT_PUBLIC_STUN_URL || "stun:stun.l.google.com:19302";
    const servers: RTCIceServer[] = [{ urls: stun }];
    const turnUrl = process.env.NEXT_PUBLIC_TURN_URL;
    if (turnUrl) {
      servers.push({
        urls: turnUrl,
        username: process.env.NEXT_PUBLIC_TURN_USERNAME || undefined,
        credential: process.env.NEXT_PUBLIC_TURN_PASSWORD || undefined,
      });
    }
    return servers;
  }

  function sendSignal(message: Record<string, unknown>) {
    if (socketRef.current?.readyState === WebSocket.OPEN) {
      const privileged = message.type === "host-mute-all"
        || message.type === "kick"
        || message.type === "host-lower-hand"
        || message.type === "host-end-meeting"
        || message.type === "host-poll-create"
        || message.type === "host-poll-close";
      const token = privileged ? api.getAccessToken() : null;
      socketRef.current.send(JSON.stringify({
        ...message,
        ...(token ? { auth_token: token } : {}),
        ...(participantRef.current ? { participant_id: participantRef.current.id } : {}),
        ...(message.type === "join" && participantRef.current?.signaling_token
          ? { signaling_token: participantRef.current.signaling_token }
          : {}),
        from: peerIdRef.current,
      }));
    }
  }

  const showReaction = useCallback((reaction: EmojiReaction) => {
    setReactions((current) => [...current.filter((item) => item.id !== reaction.id), reaction]);
    const timer = window.setTimeout(() => {
      setReactions((current) => current.filter((item) => item.id !== reaction.id));
      reactionTimersRef.current.delete(timer);
    }, 2800);
    reactionTimersRef.current.add(timer);
  }, []);

  const finishMeeting = useCallback(() => {
    if (participantRef.current?.rating_token) {
      setRatingToken(participantRef.current.rating_token);
    }
    [admissionPollTimerRef, pendingRequestsTimerRef, participantsTimerRef].forEach((timerRef) => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      timerRef.current = null;
    });
    admittedRef.current = false;
    joinSignalSentRef.current = false;
    participantRef.current = null;
    socketRef.current?.close();
    socketRef.current = null;
    peersRef.current.forEach((peer) => peer.close());
    peersRef.current.clear();
    pendingIceCandidatesRef.current.clear();
    peerParticipantsRef.current.clear();
    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = null;
    if (recorderRef.current?.state === "recording") recorderRef.current.stop();
    setParticipant(null);
    setParticipants([]);
    setPendingJoinRequests([]);
    setRemoteStreams([]);
    setRemoteMediaStates({});
    setRaisedHands([]);
    setHandRaised(false);
    setPolls([]);
    setMicOn(false);
    setCameraOn(false);
    setSharing(false);
    setAudioPlaybackBlocked(false);
    setMeetingEnded(true);
  }, []);

  async function submitMeetingRating(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ratingToken || ratingValue < 1 || ratingValue > 5 || ratingSubmitting) return;
    setRatingSubmitting(true);
    setRatingError("");
    try {
      await api.submitMeetingRating(code, ratingToken, ratingValue, ratingComment);
      setRatingSubmitted(true);
    } catch (submitError) {
      setRatingError(submitError instanceof Error ? submitError.message : "Could not submit your rating.");
    } finally {
      setRatingSubmitting(false);
    }
  }

  function publishMediaState() {
    const stream = localStreamRef.current;
    sendSignal({
      type: "media-state",
      camera_on: Boolean(stream?.getVideoTracks().some((track) => track.readyState === "live" && track.enabled)),
      mic_on: Boolean(stream?.getAudioTracks().some((track) => track.readyState === "live" && track.enabled)),
    });
  }

  function addRemote(peerId: string, stream: MediaStream) {
    setRemoteStreams((current) => {
      const found = current.find((item) => item.peerId === peerId);
      return found ? current.map((item) => item.peerId === peerId ? { peerId, stream } : item) : [...current, { peerId, stream }];
    });
  }

  function createPeer(peerId: string) {
    if (peersRef.current.has(peerId)) return peersRef.current.get(peerId)!;
    const peer = new RTCPeerConnection({ iceServers: getIceServers() });
    localStreamRef.current?.getTracks().forEach((track) => peer.addTrack(track, localStreamRef.current!));
    peer.onicecandidate = (event) => {
      if (event.candidate) sendSignal({ type: "ice", to: peerId, candidate: event.candidate });
    };
    peer.ontrack = (event) => {
      const stream = event.streams[0] || new MediaStream([event.track]);
      addRemote(peerId, stream);
    };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === "connected") {
        setError((current) => current === "Reconnecting participant video..." ? "" : current);
        return;
      }
      if (peer.connectionState === "disconnected") return;
      if (peer.connectionState === "failed") {
        setError("Reconnecting participant video...");
        if (peerIdRef.current.localeCompare(peerId) < 0) {
          void restartPeer(peerId, peer).catch((restartError) => {
            setError(
              restartError instanceof Error
                ? `Could not reconnect participant video: ${restartError.message}`
                : "Could not reconnect participant video.",
            );
          });
        }
        return;
      }
      if (peer.connectionState !== "closed") return;
      peersRef.current.delete(peerId);
      pendingIceCandidatesRef.current.delete(peerId);
      peerParticipantsRef.current.delete(peerId);
      setRemoteStreams((current) => current.filter((item) => item.peerId !== peerId));
      setRemoteMediaStates((current) => {
        const next = { ...current };
        delete next[peerId];
        return next;
      });
    };
    peersRef.current.set(peerId, peer);
    return peer;
  }

  async function offerPeer(peerId: string) {
    const peer = createPeer(peerId);
    const offer = await peer.createOffer();
    await peer.setLocalDescription(offer);
    sendSignal({ type: "offer", to: peerId, description: offer });
  }

  async function restartPeer(peerId: string, peer: RTCPeerConnection) {
    if (peer.signalingState !== "stable") return;
    const offer = await peer.createOffer({ iceRestart: true });
    await peer.setLocalDescription(offer);
    sendSignal({ type: "offer", to: peerId, description: offer });
  }

  async function applyPendingIceCandidates(peerId: string, peer: RTCPeerConnection) {
    if (!peer.remoteDescription) return;
    const candidates = pendingIceCandidatesRef.current.get(peerId);
    if (!candidates) return;
    pendingIceCandidatesRef.current.delete(peerId);
    for (const candidate of candidates) {
      await peer.addIceCandidate(candidate);
    }
  }

  useEffect(() => {
    const nameKey = `meetly:meeting-name:${code}`;
    const passwordKey = `meetly:meeting-password:${code}`;
    const hostKey = `meetly:meeting-host:${code}`;
    const savedName = sessionStorage.getItem(nameKey);
    const savedPassword = sessionStorage.getItem(passwordKey);
    const savedHost = sessionStorage.getItem(hostKey);
    const timer = window.setTimeout(() => {
      if (savedName) {
        sessionStorage.removeItem(nameKey);
        setName(savedName.trim());
      }
      if (savedHost === "1") {
        sessionStorage.removeItem(hostKey);
        setIsHost(true);
      }
      if (savedPassword !== null) {
        sessionStorage.removeItem(passwordKey);
        setMeetingPassword(savedPassword);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [code]);

  async function startMedia(isCancelled: () => boolean = () => false) {
    setMediaStarting(true);
    setError("");

    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraOn(false);
      setMicOn(false);
      setMediaStarting(false);
      setError("Camera access is unavailable. Open this meeting on localhost or an HTTPS page.");
      return;
    }

    if (mediaRequestInFlightRef.current) {
      setMediaStarting(false);
      setError("The previous camera request is still waiting. Allow or dismiss the browser permission prompt, then retry.");
      return;
    }

    const request = (constraints: MediaStreamConstraints) => {
      mediaRequestInFlightRef.current = true;
      let timedOut = false;
      let timeoutId: number | undefined;
      const pending = navigator.mediaDevices.getUserMedia(constraints);
      pending.then(
        (stream) => {
          if (timedOut || isCancelled()) stream.getTracks().forEach((track) => track.stop());
          mediaRequestInFlightRef.current = false;
        },
        () => { mediaRequestInFlightRef.current = false; },
      );
      return Promise.race([
        pending,
        new Promise<never>((_, reject) => {
          timeoutId = window.setTimeout(() => {
            timedOut = true;
            reject(new Error("MediaRequestTimeout"));
          }, 15_000);
        }),
      ]).finally(() => {
        if (timeoutId) window.clearTimeout(timeoutId);
      });
    };

    let cameraError: unknown;
    let microphoneError: unknown;
    let stream: MediaStream | null = null;
    let failureMessage = "";
    const requests: MediaStreamConstraints[] = [
      { video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: true },
      { video: true, audio: false },
      { video: false, audio: true },
    ];

    for (const constraints of requests) {
      try {
        stream = await request(constraints);
        break;
      } catch (requestError) {
        const errorName = requestError instanceof Error ? requestError.name : "";
        if (constraints.video) cameraError = requestError;
        if (constraints.audio) microphoneError = requestError;
        if (errorName === "MediaRequestTimeout") {
          failureMessage = "Camera request timed out. Check for a pending browser permission prompt, close other apps using the camera, then retry.";
          break;
        }
        if (["NotAllowedError", "PermissionDeniedError", "SecurityError"].includes(errorName)) {
          continue;
        }
      }
    }

    if (!stream) {
      setCameraOn(false);
      setMicOn(false);
      setMediaStarting(false);
      if (failureMessage) {
        setError(failureMessage);
      } else {
        const errorName = cameraError instanceof Error ? cameraError.name : "";
        const microphoneErrorName = microphoneError instanceof Error ? microphoneError.name : "";
        const reason = errorName === "NotAllowedError" || errorName === "PermissionDeniedError"
          ? "Camera permission is blocked for this site. Set Camera to Allow in the site settings."
          : microphoneErrorName === "NotAllowedError" || microphoneErrorName === "PermissionDeniedError"
            ? "Microphone permission is blocked for this site. Set Microphone to Allow in the site settings."
            : errorName === "NotReadableError"
          ? "The camera is busy or could not be opened."
          : errorName === "NotFoundError"
            ? "No camera was detected."
            : "The camera could not be started.";
        setError(`${reason} Close other camera apps, check operating-system camera privacy settings, then retry.`);
      }
      return;
    }

    if (isCancelled()) {
      stream.getTracks().forEach((track) => track.stop());
      return;
    }

    localStreamRef.current?.getTracks().forEach((track) => track.stop());
    localStreamRef.current = stream;
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = stream;
      await localVideoRef.current.play().catch(() => undefined);
    }
    setCameraOn(stream.getVideoTracks().some((track) => track.readyState === "live" && track.enabled));
    setMicOn(stream.getAudioTracks().some((track) => track.readyState === "live" && track.enabled));
    setMediaStarting(false);
    publishMediaState();
    if (!stream.getVideoTracks().length) {
      const cameraName = cameraError instanceof Error ? cameraError.name : "";
      const reason = cameraName === "NotAllowedError" || cameraName === "PermissionDeniedError"
        ? "Camera permission is blocked for this site. Set Camera to Allow in the site settings."
        : cameraName === "NotReadableError" ? "The camera is busy or could not be opened." :
        cameraName === "NotFoundError" ? "No camera was detected." : "The camera could not be started.";
      setError(`${reason} Microphone is connected. Close other camera apps or check OS camera permissions, then retry.`);
    } else if (!stream.getAudioTracks().length) {
      const microphoneName = microphoneError instanceof Error ? microphoneError.name : "";
      const reason = microphoneName === "NotAllowedError" || microphoneName === "PermissionDeniedError"
        ? "Microphone permission is blocked for this site."
        : "Microphone unavailable.";
      setError(`${reason} Camera was connected. Set Microphone to Allow in the site settings, then retry.`);
    } else {
      setError("");
    }
  }

  useEffect(() => {
    if (!name) return;
    const pendingIceCandidates = pendingIceCandidatesRef.current;
    let cancelled = false;
    let pollTimer: number | undefined;
    let pendingTimer: number | undefined;
    let participantsTimer: number | undefined;
    let pollInFlight = false;

    function announceJoin(displayName: string, participantId: number) {
      if (joinSignalSentRef.current || socketRef.current?.readyState !== WebSocket.OPEN) return;
      joinSignalSentRef.current = true;
      sendSignal({ type: "join", name: displayName, participant_id: participantId });
      publishMediaState();
    }

    function connectSocket(onOpen: () => void) {
      const wsUrl = `${process.env.NEXT_PUBLIC_WS_URL || "ws://localhost:8000"}/ws/meetings/${code}`;
      const socket = new WebSocket(wsUrl);
      socketRef.current = socket;
      participantsTimer = window.setInterval(async () => {
        if (cancelled || !admittedRef.current) return;
        try {
          const currentMeeting = await api.getMeeting(code);
          if (!cancelled) {
            if (currentMeeting.status === "ended") {
              if (participantsTimer) window.clearInterval(participantsTimer);
              finishMeeting();
              return;
            }
            setParticipants(currentMeeting.participants.filter((item) => !item.left_at));
          }
        } catch (syncError) {
          if (!cancelled) setError(syncError instanceof Error ? syncError.message : "Could not refresh participants.");
        }
      }, 2500);
      participantsTimerRef.current = participantsTimer;
      socket.onopen = onOpen;
      socket.onmessage = async (event) => {
        const message = JSON.parse(event.data);
        if (message.from === peerIdRef.current && message.type !== "meeting-ended") return;
        if (message.to && message.to !== peerIdRef.current) return;
        if (message.type === "meeting-ended") {
          if (pollTimer) window.clearInterval(pollTimer);
          if (pendingTimer) window.clearInterval(pendingTimer);
          if (participantsTimer) window.clearInterval(participantsTimer);
          finishMeeting();
          return;
        }
        if (message.type === "error") {
          setError(message.detail || "The meeting server rejected that action.");
          return;
        }
        if (!admittedRef.current) return;
        if (typeof message.participant_id === "number") {
          peerParticipantsRef.current.set(message.from, message.participant_id);
        }
        if (message.type === "join") {
          if (panelRef.current !== "participants") setParticipantsChanged(true);
          if (typeof message.participant_id === "number") {
            peerParticipantsRef.current.set(message.from, message.participant_id);
          }
          const updatedMeeting = await api.getMeeting(code);
          setParticipants(updatedMeeting.participants.filter((item) => !item.left_at));
          await offerPeer(message.from);
          publishMediaState();
        }
        if (message.type === "offer") {
          const peer = createPeer(message.from);
          await peer.setRemoteDescription(new RTCSessionDescription(message.description));
          await applyPendingIceCandidates(message.from, peer);
          const answer = await peer.createAnswer();
          await peer.setLocalDescription(answer);
          sendSignal({ type: "answer", to: message.from, description: answer });
        }
        if (message.type === "answer") {
          const peer = peersRef.current.get(message.from);
          if (peer) {
            await peer.setRemoteDescription(new RTCSessionDescription(message.description));
            await applyPendingIceCandidates(message.from, peer);
          }
        }
        if (message.type === "ice") {
          if (!isIceCandidateInit(message.candidate)) return;
          const peer = peersRef.current.get(message.from);
          if (!peer || !peer.remoteDescription) {
            const candidates = pendingIceCandidatesRef.current.get(message.from) || [];
            pendingIceCandidatesRef.current.set(message.from, [...candidates, message.candidate]);
          } else {
            await peer.addIceCandidate(message.candidate);
          }
        }
        if (message.type === "media-state") {
          setRemoteMediaStates((current) => ({
            ...current,
            [message.from]: { cameraOn: Boolean(message.camera_on), micOn: Boolean(message.mic_on) },
          }));
        }
        if (message.type === "chat" && typeof message.text === "string") {
          if (panelRef.current !== "chat") {
            setUnreadChatCount((current) => current + 1);
          }
          setChatMessages((current) => [...current, {
            id: String(message.id || `${message.from}-${message.sent_at || Date.now()}`),
            peerId: message.from,
            sender: String(message.sender || "Participant"),
            text: message.text,
            sentAt: String(message.sent_at || new Date().toISOString()),
          }]);
        }
        if (
          ["poll-state", "poll-created", "poll-updated"].includes(message.type)
          && isMeetingPoll(message.poll)
        ) {
          const incomingPoll = message.poll;
          setPolls((current) => {
            const existing = current.find((item) => item.id === incomingPoll.id);
            const updatedPoll = {
              ...incomingPoll,
              my_vote: Object.prototype.hasOwnProperty.call(incomingPoll, "my_vote")
                ? incomingPoll.my_vote
                : existing?.my_vote ?? null,
            };
            return existing
              ? current.map((item) => item.id === updatedPoll.id ? updatedPoll : item)
              : [...current, updatedPoll];
          });
        }
        if (message.type === "hand-raised" && typeof message.participant_id === "number") {
          const raisedHand = {
            participantId: message.participant_id,
            name: typeof message.name === "string" ? message.name : "Participant",
          };
          setRaisedHands((current) => [
            ...current.filter((item) => item.participantId !== raisedHand.participantId),
            raisedHand,
          ]);
          if (raisedHand.participantId === participantRef.current?.id) setHandRaised(true);
          if (panelRef.current !== "participants") setParticipantsChanged(true);
        }
        if (message.type === "hand-lowered" && typeof message.participant_id === "number") {
          setRaisedHands((current) => current.filter((item) => item.participantId !== message.participant_id));
          if (message.participant_id === participantRef.current?.id) setHandRaised(false);
          if (panelRef.current !== "participants") setParticipantsChanged(true);
        }
        if (message.type === "host-lower-hand" && typeof message.target_participant_id === "number") {
          setRaisedHands((current) => current.filter((item) => item.participantId !== message.target_participant_id));
          if (message.target_participant_id === participantRef.current?.id) setHandRaised(false);
          if (panelRef.current !== "participants") setParticipantsChanged(true);
        }
        if (
          message.type === "reaction"
          && typeof message.participant_id === "number"
          && isReactionEmoji(message.emoji)
        ) {
          showReaction({
            id: String(message.id || `${message.participant_id}-${Date.now()}`),
            participantId: message.participant_id,
            name: typeof message.name === "string" ? message.name : "Participant",
            emoji: message.emoji,
            leftPercent: 12 + Math.random() * 76,
          });
        }
        if (message.type === "leave") {
          if (panelRef.current !== "participants") setParticipantsChanged(true);
          if (typeof message.participant_id === "number") {
            setRaisedHands((current) => current.filter((item) => item.participantId !== message.participant_id));
          }
          peersRef.current.get(message.from)?.close();
          peersRef.current.delete(message.from);
          pendingIceCandidatesRef.current.delete(message.from);
          peerParticipantsRef.current.delete(message.from);
          setRemoteStreams((current) => current.filter((item) => item.peerId !== message.from));
          setRemoteMediaStates((current) => {
            const next = { ...current };
            delete next[message.from];
            return next;
          });
          const updatedMeeting = await api.getMeeting(code);
          setParticipants(updatedMeeting.participants.filter((item) => !item.left_at));
        }
        if (message.type === "host-mute-all") {
          localStreamRef.current?.getAudioTracks().forEach((track) => { track.enabled = false; });
          setMicOn(false);
          publishMediaState();
        }
        if (message.type === "kick") {
          const targetParticipantId = Number(message.target_participant_id);
          setRaisedHands((current) => current.filter((item) => item.participantId !== targetParticipantId));
          if (targetParticipantId === participantRef.current?.id) setHandRaised(false);
          const targetPeerIds = [...peerParticipantsRef.current.entries()]
            .filter(([, participantId]) => participantId === targetParticipantId)
            .map(([peerId]) => peerId);
          for (const peerId of targetPeerIds) {
            peersRef.current.get(peerId)?.close();
            peersRef.current.delete(peerId);
            pendingIceCandidatesRef.current.delete(peerId);
            peerParticipantsRef.current.delete(peerId);
          }
          setRemoteStreams((current) => current.filter((item) => !targetPeerIds.includes(item.peerId)));
          setRemoteMediaStates((current) => {
            const next = { ...current };
            targetPeerIds.forEach((peerId) => delete next[peerId]);
            return next;
          });
          if (targetParticipantId === participantRef.current?.id) {
            await leaveMeeting();
          } else {
            if (panelRef.current !== "participants") setParticipantsChanged(true);
            const updatedMeeting = await api.getMeeting(code);
            setParticipants(updatedMeeting.participants.filter((item) => !item.left_at));
          }
        }
      };
      socket.onerror = () => {
        if (!cancelled) setError("Could not connect to meeting signaling. Check that the backend is running.");
      };
      return socket;
    }

    async function initialize() {
      try {
        const meetingData = await api.getMeeting(code);
        if (cancelled) return;
        setMeeting(meetingData);
        setParticipants(meetingData.participants.filter((p) => !p.left_at));
        if (meetingData.status === "ended") {
          finishMeeting();
          return;
        }

        if (isHost) {
          const participantData = await api.joinMeeting(code, name, meetingPassword || undefined, true);
          if (!participantData.is_host) {
            throw new Error("Only the meeting owner can start this meeting as host.");
          }
          if (cancelled) return;
          admittedRef.current = true;
          joinSignalSentRef.current = false;
          setAdmissionStatus("admitted");
          participantRef.current = participantData;
          setParticipant(participantData);
          setIsHost(true);
          setParticipants((current) => [
            ...current.filter((item) => item.id !== participantData.id),
            participantData,
          ]);
          await startMedia(() => cancelled);
          if (cancelled) return;
          connectSocket(() => {
            announceJoin(name, participantData.id);
          });
          const refreshPendingRequests = async () => {
            try {
              const requests = await api.pendingJoinRequests(code);
              if (!cancelled) setPendingJoinRequests(requests);
            } catch (requestError) {
              if (!cancelled) setError(requestError instanceof Error ? requestError.message : "Could not load admission requests.");
            }
          };
          await refreshPendingRequests();
          pendingTimer = window.setInterval(() => { void refreshPendingRequests(); }, 2000);
          pendingRequestsTimerRef.current = pendingTimer;
          return;
        }

        setAdmissionStatus("requesting");
        const joinRequest = await api.requestToJoin(code, name, meetingPassword || undefined);
        if (cancelled) return;
        setJoinRequestId(joinRequest.request_id);
        setAdmissionStatus("waiting");

        let admissionResolved = false;
        const checkAdmission = async () => {
          if (pollInFlight || cancelled) return;
          pollInFlight = true;
          try {
            const request = await api.getJoinRequest(code, joinRequest.request_id);
            if (cancelled) return;
            if (request.status === "ended") {
              admissionResolved = true;
              finishMeeting();
              if (pollTimer) window.clearInterval(pollTimer);
              return;
            }
            if (request.status === "denied") {
              admissionResolved = true;
              setAdmissionStatus("rejected");
              if (pollTimer) window.clearInterval(pollTimer);
              return;
            }
            if (request.status === "approved") {
              admissionResolved = true;
              if (pollTimer) window.clearInterval(pollTimer);
              const participantData = await api.joinMeeting(
                code,
                name,
                meetingPassword || undefined,
                false,
                joinRequest.request_id,
              );
              if (cancelled) return;
              admittedRef.current = true;
              joinSignalSentRef.current = false;
              setAdmissionStatus("admitted");
              participantRef.current = participantData;
              setParticipant(participantData);
              setParticipants((current) => [
                ...current.filter((item) => item.id !== participantData.id),
                participantData,
              ]);
              await startMedia(() => cancelled);
              if (cancelled) return;
              joinSignalSentRef.current = false;
              connectSocket(() => announceJoin(name, participantData.id));
            }
          } catch (requestError) {
            if (!cancelled) {
              setError(requestError instanceof Error ? requestError.message : "Could not check the admission request.");
              setAdmissionStatus("error");
            }
            if (pollTimer) window.clearInterval(pollTimer);
          } finally {
            pollInFlight = false;
          }
        };
        await checkAdmission();
        if (!admissionResolved && !cancelled) {
          pollTimer = window.setInterval(() => { void checkAdmission(); }, 4000);
          admissionPollTimerRef.current = pollTimer;
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Could not start meeting");
          setAdmissionStatus("error");
        }
      }
    }
    initialize();
    return () => {
      cancelled = true;
      if (pollTimer) window.clearInterval(pollTimer);
      if (pendingTimer) window.clearInterval(pendingTimer);
      if (participantsTimer) window.clearInterval(participantsTimer);
      if (admittedRef.current) sendSignal({ type: "leave" });
      if (participantRef.current) {
        void api.leaveMeeting(code, participantRef.current.id).catch(() => undefined);
      }
      admittedRef.current = false;
      joinSignalSentRef.current = false;
      participantRef.current = null;
      socketRef.current?.close();
      if (recorderRef.current?.state === "recording") recorderRef.current.stop();
      peersRef.current.forEach((peer) => peer.close());
      peersRef.current.clear();
      pendingIceCandidates.clear();
      peerParticipantsRef.current.clear();
      localStreamRef.current?.getTracks().forEach((track) => track.stop());
    };
  }, [code, name, isHost, meetingPassword, showReaction, finishMeeting]);

  function toggleMic() {
    const enabled = !micOn;
    const audioTracks = localStreamRef.current?.getAudioTracks() || [];
    if (!audioTracks.length) {
      void startMedia();
      return;
    }
    audioTracks.forEach((track) => { track.enabled = enabled; });
    setMicOn(enabled);
    publishMediaState();
  }

  async function toggleCamera() {
    const enabled = !cameraOn;
    const videoTracks = localStreamRef.current?.getVideoTracks() || [];
    if (!videoTracks.length) {
      await startMedia();
      return;
    }
    videoTracks.forEach((track) => { track.enabled = enabled; });
    setCameraOn(enabled);
    publishMediaState();
  }

  async function toggleScreenShare() {
    if (sharing) {
      const cameraTrack = localStreamRef.current?.getVideoTracks()[0];
      peersRef.current.forEach((peer) => {
        const sender = peer.getSenders().find((item) => item.track?.kind === "video");
        if (sender && cameraTrack) sender.replaceTrack(cameraTrack);
      });
      setSharing(false);
      return;
    }
    try {
      const display = await navigator.mediaDevices.getDisplayMedia({ video: true });
      const screenTrack = display.getVideoTracks()[0];
      peersRef.current.forEach((peer) => {
        const sender = peer.getSenders().find((item) => item.track?.kind === "video");
        if (sender) sender.replaceTrack(screenTrack);
      });
      screenTrack.onended = () => setSharing(false);
      setSharing(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Screen sharing was cancelled");
    }
  }

  function startRecording() {
    const stream = localStreamRef.current;
    if (!stream || stream.getTracks().every((track) => track.readyState !== "live")) {
      setError("Start your camera or microphone before recording.");
      return;
    }
    if (typeof MediaRecorder === "undefined") {
      setError("This browser does not support local meeting recordings.");
      return;
    }

    try {
      const preferredTypes = ["video/webm;codecs=vp9,opus", "video/webm;codecs=vp8,opus", "video/webm"];
      const mimeType = preferredTypes.find((type) => MediaRecorder.isTypeSupported(type));
      const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      recordingChunksRef.current = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size > 0) recordingChunksRef.current.push(event.data);
      };
      recorder.onerror = () => {
        setIsRecording(false);
        setError("The browser could not record this meeting. Try another browser or check available storage.");
      };
      recorder.onstop = () => {
        setIsRecording(false);
        if (!recordingChunksRef.current.length) {
          setError("The recording did not contain any media.");
          return;
        }
        const blob = new Blob(recordingChunksRef.current, { type: recorder.mimeType || "video/webm" });
        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");
        link.href = url;
        link.download = `meetly-${code}-${new Date().toISOString().replace(/[:.]/g, "-")}.webm`;
        link.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        recordingChunksRef.current = [];
      };
      recorder.start(1000);
      recorderRef.current = recorder;
      setIsRecording(true);
      setError("");
    } catch (err) {
      setError(err instanceof Error ? `Could not start recording: ${err.message}` : "Could not start recording.");
    }
  }

  function stopRecording() {
    const recorder = recorderRef.current;
    if (recorder?.state === "recording") recorder.stop();
  }

  function toggleRecording() {
    if (isRecording) stopRecording();
    else startRecording();
  }

  function muteAllParticipants() {
    if (!isHost) return;
    if (socketRef.current?.readyState !== WebSocket.OPEN) {
      setError("Meeting connection is not ready. Try muting participants again in a moment.");
      return;
    }
    sendSignal({ type: "host-mute-all" });
  }

  async function removeParticipant(participantToRemove: Participant) {
    if (!isHost) return;
    if (socketRef.current?.readyState !== WebSocket.OPEN) {
      setError("Meeting connection is not ready. Try removing this participant again in a moment.");
      return;
    }
    try {
      await api.removeParticipant(code, participantToRemove.id);
      sendSignal({ type: "kick", target_participant_id: participantToRemove.id });
      const updatedMeeting = await api.getMeeting(code);
      setParticipants(updatedMeeting.participants.filter((item) => !item.left_at));
    } catch (removeError) {
      setError(removeError instanceof Error ? removeError.message : `Could not remove ${participantToRemove.name}.`);
    }
  }

  async function leaveMeeting() {
    const currentParticipant = participantRef.current;
    if (currentParticipant) {
      try {
        await api.leaveMeeting(code, currentParticipant.id);
      } catch {
        setRatingError("Could not confirm your departure with the server. You can still return to the dashboard.");
      }
    }
    sendSignal({ type: "leave" });
    finishMeeting();
  }

  function endMeeting() {
    if (socketRef.current?.readyState !== WebSocket.OPEN) {
      setError("Meeting connection is not ready. Try ending the meeting again in a moment.");
      setConfirmEnd(false);
      return;
    }
    sendSignal({ type: "host-end-meeting" });
    setConfirmEnd(false);
  }

  async function respondToJoinRequest(request: JoinRequest, approved: boolean) {
    try {
      await api.decideJoinRequest(code, request.request_id, approved);
      setPendingJoinRequests((current) =>
        current.filter((item) => item.request_id !== request.request_id),
      );
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not update the join request.");
    }
  }

  async function admitAllPending() {
    if (!isHost || admittingAll || pendingJoinRequests.length === 0) return;
    setAdmittingAll(true);
    try {
      const approved = await api.approveAllJoinRequests(code);
      const approvedIds = new Set(approved.map((request) => request.request_id));
      setPendingJoinRequests((current) =>
        current.filter((request) => !approvedIds.has(request.request_id)),
      );
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not admit all waiting participants.");
    } finally {
      setAdmittingAll(false);
    }
  }

  async function cancelAdmission() {
    if (joinRequestId) {
      try {
        await api.cancelJoinRequest(code, joinRequestId);
      } catch (requestError) {
        setError(requestError instanceof Error ? requestError.message : "Could not cancel the admission request.");
        setAdmissionStatus("error");
        return;
      }
    }
    router.push("/");
  }

  function toggleMeetingPanel(target: "participants" | "chat" | "polls") {
    const nextPanel = panel === target ? null : target;
    panelRef.current = nextPanel;
    setPanel(nextPanel);
    if (nextPanel === "chat") setUnreadChatCount(0);
    if (nextPanel === "participants") setParticipantsChanged(false);
  }

  function createPoll(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const question = pollQuestion.trim();
    const options = pollOptions.map((option) => option.trim());
    if (!question || options.length < 2 || options.some((option) => !option)) {
      setError("Enter a question and at least two poll options.");
      return;
    }
    if (new Set(options.map((option) => option.toLocaleLowerCase())).size !== options.length) {
      setError("Poll options must be unique.");
      return;
    }
    if (socketRef.current?.readyState !== WebSocket.OPEN) {
      setError("Meeting connection is not ready. Try creating the poll again.");
      return;
    }
    sendSignal({ type: "host-poll-create", question, options });
    setPollQuestion("");
    setPollOptions(["", ""]);
    setPollComposerOpen(false);
    setPanel("polls");
    panelRef.current = "polls";
  }

  function voteInPoll(pollId: number, optionId: number) {
    if (socketRef.current?.readyState !== WebSocket.OPEN) {
      setError("Meeting connection is not ready. Try voting again.");
      return;
    }
    sendSignal({ type: "poll-vote", poll_id: pollId, option_id: optionId });
  }

  function closePoll(pollId: number) {
    if (!isHost || socketRef.current?.readyState !== WebSocket.OPEN) {
      setError("Meeting connection is not ready. Try closing the poll again.");
      return;
    }
    sendSignal({ type: "host-poll-close", poll_id: pollId });
  }

  function toggleRemoteAudio() {
    const enabled = !remoteAudioEnabled;
    setRemoteAudioEnabled(enabled);
    remoteVideoRefs.current.forEach((video) => {
      video.muted = !enabled;
      if (enabled) {
        void video.play().catch(() => setAudioPlaybackBlocked(true));
      }
    });
    if (!enabled) setAudioPlaybackBlocked(false);
  }

  function enableRemoteAudio() {
    setRemoteAudioEnabled(true);
    const playPromises = [...remoteVideoRefs.current.values()].map((video) => {
      video.muted = false;
      return video.play().then(() => true).catch(() => false);
    });
    void Promise.all(playPromises).then((results) => {
      setAudioPlaybackBlocked(results.some((played) => !played));
    });
  }

  function toggleRaiseHand() {
    const currentParticipant = participantRef.current;
    if (!currentParticipant) return;
    if (socketRef.current?.readyState !== WebSocket.OPEN) {
      setError("Meeting connection is not ready. Try raising your hand again in a moment.");
      return;
    }

    const nextRaised = !handRaised;
    setHandRaised(nextRaised);
    if (nextRaised) {
      const raisedHand = { participantId: currentParticipant.id, name };
      setRaisedHands((current) => [
        ...current.filter((item) => item.participantId !== currentParticipant.id),
        raisedHand,
      ]);
    } else {
      setRaisedHands((current) => current.filter((item) => item.participantId !== currentParticipant.id));
    }
    sendSignal({ type: nextRaised ? "hand-raised" : "hand-lowered", name });
  }

  function lowerHand(targetParticipantId: number) {
    if (socketRef.current?.readyState !== WebSocket.OPEN) {
      setError("Meeting connection is not ready. Try lowering the hand again in a moment.");
      return;
    }
    setRaisedHands((current) => current.filter((item) => item.participantId !== targetParticipantId));
    if (targetParticipantId === participantRef.current?.id) setHandRaised(false);
    sendSignal({ type: "host-lower-hand", target_participant_id: targetParticipantId });
  }

  function sendReaction(emoji: ReactionEmoji) {
    const currentParticipant = participantRef.current;
    if (!currentParticipant || socketRef.current?.readyState !== WebSocket.OPEN) {
      setError("Meeting connection is not ready. Try sending your reaction again in a moment.");
      return;
    }
    const reaction = {
      id: crypto.randomUUID(),
      participantId: currentParticipant.id,
      name,
      emoji,
      leftPercent: 12 + Math.random() * 76,
    };
    showReaction(reaction);
    sendSignal({ type: "reaction", id: reaction.id, name, emoji });
    setReactionMenuOpen(false);
  }

  function sendChat(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const text = chatDraft.trim();
    if (!text) return;
    if (socketRef.current?.readyState !== WebSocket.OPEN) {
      setError("Chat is not connected yet. Try sending your message again in a moment.");
      return;
    }
    const sentAt = new Date().toISOString();
    const message = {
      id: crypto.randomUUID(),
      peerId: peerIdRef.current,
      sender: name,
      text,
      sentAt,
    };
    setChatMessages((current) => [...current, message]);
    sendSignal({ type: "chat", ...message });
    setChatDraft("");
  }

  async function copyCode() {
    await navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  async function copyInviteLink() {
    await navigator.clipboard.writeText(`${window.location.origin}/meeting/${code}`);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  if (!name) {
    return (
      <main className="grid min-h-screen place-items-center bg-slate-950 p-4 text-slate-900">
        <form
          onSubmit={(event) => {
            event.preventDefault();
            if (prejoinName.trim()) setName(prejoinName.trim());
          }}
          className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl"
        >
          <div className="mb-5">
            <p className="text-sm font-semibold text-blue-600">MEETLY VIDEO MEETING</p>
            <h1 className="mt-2 text-2xl font-bold">Join meeting</h1>
            <p className="mt-1 text-sm text-slate-500">Meeting code: {code}</p>
          </div>
          <label className="block text-sm font-semibold text-slate-700">
            Your name
            <input
              autoFocus
              required
              maxLength={100}
              value={prejoinName}
              onChange={(event) => setPrejoinName(event.target.value)}
              placeholder="Enter the name others will see"
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5"
            />
          </label>
          <label className="mt-4 block text-sm font-semibold text-slate-700">
            Meeting password <span className="font-normal text-slate-400">(if required)</span>
            <input
              type="password"
              value={meetingPassword}
              onChange={(event) => setMeetingPassword(event.target.value)}
              className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5"
              autoComplete="current-password"
            />
          </label>
          <button type="submit" className="mt-5 w-full rounded-lg bg-blue-600 py-3 font-bold text-white">
            Continue to meeting
          </button>
        </form>
      </main>
    );
  }

  if (meetingEnded) {
    return (
      <main className="grid min-h-screen place-items-center bg-slate-950 p-4 text-white">
        <section className="w-full max-w-md rounded-2xl border border-white/10 bg-[#202124] p-7 text-center shadow-2xl">
          {ratingToken ? (
            <>
              <Star className="mx-auto text-amber-400" size={34} />
              <h1 className="mt-4 text-2xl font-bold">{ratingSubmitted ? "Thanks for your feedback!" : "Rate this meeting"}</h1>
              <p className="mt-2 text-sm text-slate-300">
                {ratingSubmitted ? "Your response has been recorded." : "How was your meeting experience?"}
              </p>
              {ratingSubmitted ? (
                <button onClick={() => router.replace("/")} className="mt-6 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-blue-500">
                  Return to dashboard
                </button>
              ) : (
                <form onSubmit={submitMeetingRating} className="mt-5 text-left">
                  <div className="flex justify-center gap-2" role="group" aria-label="Meeting rating">
                    {[1, 2, 3, 4, 5].map((value) => (
                      <button
                        key={value}
                        type="button"
                        aria-label={`${value} ${value === 1 ? "star" : "stars"}`}
                        aria-pressed={ratingValue === value}
                        onClick={() => setRatingValue(value)}
                        className="rounded p-1 text-amber-400 transition hover:scale-110"
                      >
                        <Star size={30} fill={value <= ratingValue ? "currentColor" : "none"} />
                      </button>
                    ))}
                  </div>
                  <label className="mt-4 block text-sm font-semibold text-slate-200">
                    Comment <span className="font-normal text-slate-400">(optional)</span>
                    <textarea
                      value={ratingComment}
                      onChange={(event) => setRatingComment(event.target.value)}
                      maxLength={1000}
                      rows={3}
                      className="mt-1 w-full resize-none rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-white placeholder:text-slate-500"
                      placeholder="Share anything that could improve the experience"
                    />
                  </label>
                  {ratingError && <p role="alert" className="mt-3 text-sm text-red-300">{ratingError}</p>}
                  <button
                    type="submit"
                    disabled={ratingValue === 0 || ratingSubmitting}
                    className="mt-4 w-full rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {ratingSubmitting ? "Submitting..." : "Submit rating"}
                  </button>
                  <button type="button" onClick={() => router.replace("/")} className="mt-3 w-full rounded-lg bg-white/10 px-5 py-2.5 text-sm font-semibold text-white hover:bg-white/15">
                    Skip and return to dashboard
                  </button>
                </form>
              )}
            </>
          ) : (
            <>
              <ShieldCheck className="mx-auto text-blue-400" size={34} />
              <h1 className="mt-4 text-2xl font-bold">Meeting ended</h1>
              <p className="mt-2 text-sm text-slate-300">The host ended this meeting for everyone.</p>
              <button onClick={() => router.replace("/")} className="mt-6 rounded-lg bg-blue-600 px-5 py-2.5 text-sm font-bold text-white hover:bg-blue-500">
                Return to dashboard
              </button>
            </>
          )}
        </section>
      </main>
    );
  }

  if (admissionStatus !== "admitted") {
    const waiting = admissionStatus === "requesting" || admissionStatus === "waiting" || admissionStatus === "idle";
    const title = admissionStatus === "rejected"
      ? "The host declined your request"
      : admissionStatus === "error"
        ? "Could not join this meeting"
        : isHost
          ? "Preparing your meeting..."
          : admissionStatus === "requesting" ? "Sending your join request..." : "Waiting for the host";
    return (
      <main className="grid min-h-screen place-items-center bg-slate-950 p-4 text-white">
        <section className="w-full max-w-md rounded-2xl border border-white/10 bg-[#202124] p-7 text-center shadow-2xl">
          <ShieldCheck className="mx-auto text-blue-400" size={32} />
          <h1 className="mt-4 text-xl font-bold">{title}</h1>
          <p className="mt-2 text-sm text-slate-300">
            {admissionStatus === "rejected"
              ? "You cannot enter this meeting. Contact the host if you think this was a mistake."
              : admissionStatus === "error"
                ? error || "Please check the meeting code and try again."
                : isHost
                  ? "Connecting you to the meeting room."
                  : admissionStatus === "requesting"
                    ? "Submitting your request to the meeting host."
                  : `Your request to join as ${name} has been sent. You can enter after the host approves it.`}
          </p>
          {waiting && <div className="mx-auto mt-5 h-1.5 w-32 overflow-hidden rounded-full bg-white/10"><div className="h-full w-1/2 animate-pulse rounded-full bg-blue-500" /></div>}
          <button onClick={() => admissionStatus === "waiting" || admissionStatus === "requesting" ? void cancelAdmission() : router.push("/")} className="mt-6 rounded-lg bg-white/10 px-4 py-2 text-sm font-semibold hover:bg-white/15">
            {admissionStatus === "rejected" || admissionStatus === "error" ? "Back to dashboard" : "Cancel"}
          </button>
        </section>
      </main>
    );
  }

  return (
    <div className="flex h-screen flex-col bg-[#202124] text-white">
      <header className="relative z-30 flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-2 sm:px-5">
        <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3"><ShieldCheck size={18} className="shrink-0 text-emerald-400" /><b className="truncate">{meeting?.title || "Meeting"}</b><span className="hidden shrink-0 text-xs text-slate-400 sm:inline">{code}</span>{isRecording && <span className="flex shrink-0 items-center gap-1.5 rounded-full bg-red-600/20 px-2 py-1 text-xs font-semibold text-red-300"><Circle size={9} className="fill-red-500 text-red-500" />REC</span>}</div>
        {isHost && <div className="flex items-center gap-2">
          <button onClick={copyCode} className="flex items-center gap-1.5 rounded-lg px-2 py-2 text-xs text-slate-300 hover:bg-white/10 sm:gap-2 sm:px-3 sm:text-sm"><Copy size={16} />{copied ? "Copied" : "Copy code"}</button>
          <button onClick={copyInviteLink} className="rounded-lg bg-blue-600 px-2.5 py-2 text-xs font-semibold text-white hover:bg-blue-500 sm:px-3 sm:text-sm">Copy invite link</button>
        </div>}
      </header>

      <main className="relative z-0 flex min-h-0 flex-1 overflow-hidden">
        {(error || mediaStarting) && (
          <div className="absolute left-1/2 top-3 z-20 flex -translate-x-1/2 items-center gap-3 rounded-lg bg-slate-900/95 px-4 py-2 text-sm shadow-lg">
            <span>{mediaStarting ? "Starting camera and microphone..." : error}</span>
            {!mediaStarting && <button onClick={() => void startMedia()} className="rounded-md bg-blue-600 px-3 py-1 text-xs font-bold">Retry</button>}
          </div>
        )}
        {audioPlaybackBlocked && (
          <div className="absolute left-1/2 top-14 z-20 flex -translate-x-1/2 items-center gap-3 rounded-lg bg-slate-900/95 px-4 py-2 text-sm shadow-lg">
            <span>Browser blocked participant audio.</span>
            <button onClick={enableRemoteAudio} className="rounded-md bg-blue-600 px-3 py-1 text-xs font-bold">Enable audio</button>
          </div>
        )}
        {reactions.length > 0 && (
          <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden" aria-live="polite">
            {reactions.map((reaction) => (
              <span
                key={reaction.id}
                className="animate-reaction-float-up absolute bottom-4 text-4xl drop-shadow-lg"
                style={{ left: `${reaction.leftPercent}%` }}
                role="img"
                aria-label={`${reaction.name} reacted ${reaction.emoji}`}
              >
                {reaction.emoji}
              </span>
            ))}
          </div>
        )}
        <div className="flex flex-1 items-center justify-center p-4">
          <div className={`grid w-full max-w-6xl gap-3 ${remoteStreams.length === 0 ? "grid-cols-1" : remoteStreams.length === 1 ? "md:grid-cols-2" : "md:grid-cols-2 xl:grid-cols-3"}`}>
            <div className="relative aspect-video overflow-hidden rounded-xl bg-[#303134] shadow-lg">
              <video ref={localVideoRef} autoPlay muted playsInline className="h-full w-full object-cover" />
              {!cameraOn && <div className="absolute inset-0 grid place-items-center"><span className="grid h-20 w-20 place-items-center rounded-full bg-indigo-600 text-2xl font-bold">{name[0]?.toUpperCase()}</span></div>}
              {handRaised && <span className="absolute left-3 top-3 flex items-center gap-1.5 rounded-full bg-amber-400 px-2.5 py-1.5 text-xs font-bold text-slate-950"><Hand size={14} />Hand raised</span>}
              <span className="absolute bottom-3 left-3 rounded-md bg-black/60 px-2 py-1 text-xs">{name} (You)</span>
            </div>
            {remoteStreams.map((remote) => (
              <div key={remote.peerId} className="relative aspect-video overflow-hidden rounded-xl bg-[#303134] shadow-lg">
                <video
                  autoPlay
                  playsInline
                  muted={!remoteAudioEnabled}
                  ref={(element) => {
                    if (element) remoteVideoRefs.current.set(remote.peerId, element);
                    else remoteVideoRefs.current.delete(remote.peerId);
                  }}
                  className={`h-full w-full object-cover ${remoteMediaStates[remote.peerId]?.cameraOn === false ? "opacity-0" : ""}`}
                />
                {remoteMediaStates[remote.peerId]?.cameraOn === false && (
                  <div className="absolute inset-0 grid place-items-center">
                    <span className="grid h-20 w-20 place-items-center rounded-full bg-indigo-600 text-2xl font-bold">
                      {(participants.find((item) => item.id === peerParticipantsRef.current.get(remote.peerId))?.name || "P")[0].toUpperCase()}
                    </span>
                  </div>
                )}
                {remoteMediaStates[remote.peerId]?.cameraOn === false && <span className="absolute right-3 top-3 rounded-full bg-black/60 p-2 text-slate-200" title="Camera off"><VideoOff size={16} /></span>}
                {raisedHands.some((item) => item.participantId === peerParticipantsRef.current.get(remote.peerId)) && (
                  <span className="absolute left-3 top-3 flex items-center gap-1.5 rounded-full bg-amber-400 px-2.5 py-1.5 text-xs font-bold text-slate-950"><Hand size={14} />Hand raised</span>
                )}
                <span className="absolute bottom-3 left-3 rounded-md bg-black/60 px-2 py-1 text-xs">
                  {participants.find((item) => item.id === peerParticipantsRef.current.get(remote.peerId))?.name || "Participant"}
                </span>
              </div>
            ))}
          </div>
        </div>

        {panel && panel !== "polls" && (
          <aside className="absolute bottom-0 right-0 top-0 w-80 overflow-y-auto border-l border-white/10 bg-[#2d2e31] p-4 shadow-2xl">
            <div className="mb-4 flex items-center justify-between"><h2 className="font-bold">{panel === "participants" ? `Participants (${participants.length + (participants.some((p) => p.id === participant?.id) ? 0 : 1)})` : "Meeting chat"}</h2><button onClick={() => { panelRef.current = null; setPanel(null); }} className="text-xl">×</button></div>
            {panel === "participants" ? (
              <div className="space-y-2">
                {isHost && <button onClick={muteAllParticipants} className="mb-2 flex w-full items-center justify-center gap-2 rounded-lg bg-white/10 px-3 py-2 text-sm hover:bg-white/15"><VolumeX size={16} />Mute all participants</button>}
                <div className="rounded-lg bg-white/5 p-3 text-sm">{name} <span className="text-slate-400">(You)</span></div>
                {participants.filter((p) => p.id !== participant?.id).map((p) => (
                  <div key={p.id} className="flex items-center justify-between rounded-lg bg-white/5 p-3 text-sm">
                    <span>{p.name}{p.is_host && " · Host"}</span>
                    {isHost && !p.is_host && <button onClick={() => removeParticipant(p)} title={`Remove ${p.name}`} aria-label={`Remove ${p.name}`} className="rounded-md p-1.5 text-slate-300 hover:bg-red-600/30 hover:text-red-300"><UserX size={16} /></button>}
                  </div>
                ))}
                {(isHost || raisedHands.length > 0) && (
                  <section className="mt-5 border-t border-white/10 pt-4">
                    <h3 className="mb-3 text-sm font-semibold">Raised hands ({raisedHands.length})</h3>
                    {raisedHands.length === 0
                      ? <p className="text-xs text-slate-400">No hands raised</p>
                      : raisedHands.map((raisedHand) => (
                        <div key={raisedHand.participantId} className="mb-2 flex items-center justify-between gap-2 rounded-lg bg-white/5 p-3">
                          <span className="flex min-w-0 items-center gap-2 truncate text-sm"><Hand size={15} className="shrink-0 text-amber-300" />{raisedHand.name}</span>
                          {isHost && <button onClick={() => lowerHand(raisedHand.participantId)} className="shrink-0 rounded-md bg-white/10 px-2.5 py-1.5 text-xs font-semibold hover:bg-white/20">Lower</button>}
                        </div>
                      ))}
                  </section>
                )}
                {isHost && pendingJoinRequests.length > 0 && (
                  <section className="mt-5 border-t border-white/10 pt-4">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <h3 className="text-sm font-semibold">Waiting to join ({pendingJoinRequests.length})</h3>
                      <button
                        onClick={() => void admitAllPending()}
                        disabled={admittingAll}
                        className="shrink-0 rounded-md bg-blue-600 px-2.5 py-1.5 text-xs font-semibold hover:bg-blue-500 disabled:cursor-wait disabled:opacity-60"
                      >
                        {admittingAll ? "Admitting..." : "Admit all"}
                      </button>
                    </div>
                    {pendingJoinRequests.map((request) => (
                      <div key={request.request_id} className="mb-2 rounded-lg bg-white/5 p-3">
                        <p className="truncate text-sm">{request.name}</p>
                        <div className="mt-2 flex gap-2">
                          <button onClick={() => void respondToJoinRequest(request, true)} className="flex-1 rounded-md bg-blue-600 px-2 py-1.5 text-xs font-semibold hover:bg-blue-500">Admit</button>
                          <button onClick={() => void respondToJoinRequest(request, false)} className="flex-1 rounded-md bg-white/10 px-2 py-1.5 text-xs font-semibold hover:bg-red-600/40">Reject</button>
                        </div>
                      </div>
                    ))}
                  </section>
                )}
              </div>
            ) : (
              <div className="flex h-[calc(100%-50px)] flex-col">
                <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pb-3" aria-live="polite">
                  {chatMessages.length === 0 && <p className="text-sm text-slate-400">No messages yet. Send a message to everyone in the meeting.</p>}
                  {chatMessages.map((message) => (
                    <div key={message.id} className={`max-w-[90%] rounded-lg px-3 py-2 text-sm ${message.peerId === peerIdRef.current ? "ml-auto bg-blue-600" : "bg-white/10"}`}>
                      <div className="mb-1 flex items-center justify-between gap-3 text-xs text-white/70">
                        <span className="font-semibold">{message.peerId === peerIdRef.current ? "You" : message.sender}</span>
                        <time>{new Date(message.sentAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time>
                      </div>
                      <p className="break-words">{message.text}</p>
                    </div>
                  ))}
                  <div ref={chatEndRef} />
                </div>
                <form onSubmit={sendChat} className="flex gap-2 border-t border-white/10 pt-3">
                  <input
                    value={chatDraft}
                    onChange={(event) => setChatDraft(event.target.value)}
                    maxLength={1000}
                    className="min-w-0 flex-1 rounded-lg border border-white/10 bg-white/10 px-3 py-2 text-sm outline-none focus:border-blue-400"
                    placeholder="Type a message"
                    aria-label="Chat message"
                  />
                  <button type="submit" disabled={!chatDraft.trim()} aria-label="Send message" className="rounded-lg bg-blue-600 px-3 text-white hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50"><Send size={17} /></button>
                </form>
              </div>
            )}
          </aside>
        )}
        {panel === "polls" && (
          <aside className="absolute bottom-0 right-0 top-0 w-80 overflow-y-auto border-l border-white/10 bg-[#2d2e31] p-4 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="font-bold">Meeting polls</h2>
              <button onClick={() => toggleMeetingPanel("polls")} aria-label="Close polls" className="text-xl">×</button>
            </div>
            {isHost && (
              <button
                onClick={() => setPollComposerOpen(true)}
                className="mb-4 flex w-full items-center justify-center gap-2 rounded-lg bg-blue-600 px-3 py-2.5 text-sm font-semibold hover:bg-blue-500"
              >
                <BarChart3 size={16} />Create a poll
              </button>
            )}
            {polls.length === 0 ? (
              <p className="rounded-lg bg-white/5 p-4 text-sm text-slate-400">
                {isHost ? "Create a poll to collect votes from meeting participants." : "The host has not started a poll yet."}
              </p>
            ) : (
              <div className="space-y-4">
                {polls.map((poll) => (
                  <section key={poll.id} className="rounded-xl border border-white/10 bg-white/5 p-3">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="text-sm font-semibold">{poll.question}</h3>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${poll.is_active ? "bg-emerald-500/15 text-emerald-300" : "bg-white/10 text-slate-400"}`}>
                        {poll.is_active ? "Open" : "Closed"}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-slate-400">{poll.total_votes} {poll.total_votes === 1 ? "vote" : "votes"}</p>
                    <div className="mt-3 space-y-2">
                      {poll.options.map((option) => {
                        const selected = poll.my_vote === option.id;
                        const percentage = poll.total_votes ? Math.round((option.votes / poll.total_votes) * 100) : 0;
                        return (
                          <button
                            key={option.id}
                            onClick={() => poll.is_active && voteInPoll(poll.id, option.id)}
                            disabled={!poll.is_active}
                            aria-pressed={selected}
                            className={`relative w-full overflow-hidden rounded-lg border px-3 py-2 text-left text-xs ${selected ? "border-blue-400" : "border-white/10"} ${poll.is_active ? "hover:border-blue-300" : "cursor-default"}`}
                          >
                            <span className="absolute inset-y-0 left-0 bg-blue-500/20 transition-[width]" style={{ width: `${percentage}%` }} />
                            <span className="relative flex items-center justify-between gap-2">
                              <span className="truncate">{option.text}{selected ? " · Your vote" : ""}</span>
                              <span className="shrink-0 text-slate-300">{option.votes} · {percentage}%</span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                    {isHost && poll.is_active && (
                      <button onClick={() => closePoll(poll.id)} className="mt-3 w-full rounded-lg bg-white/10 py-2 text-xs font-semibold hover:bg-white/15">
                        Close poll
                      </button>
                    )}
                  </section>
                ))}
              </div>
            )}
          </aside>
        )}
      </main>

      <footer className="relative z-20 flex min-h-20 shrink-0 items-center justify-center border-t border-white/5 py-2">
        <div className="flex max-w-full flex-wrap items-center justify-center gap-1 px-10 sm:gap-2">
          <button title={micOn ? "Mute" : "Unmute"} onClick={toggleMic} className="grid h-11 w-11 place-items-center rounded-full bg-white/10 hover:bg-white/20">{micOn ? <Mic size={20} /> : <MicOff size={20} />}</button>
          <button title={remoteAudioEnabled ? "Mute participant audio" : "Unmute participant audio"} aria-label={remoteAudioEnabled ? "Mute participant audio" : "Unmute participant audio"} onClick={toggleRemoteAudio} className={`grid h-11 w-11 place-items-center rounded-full hover:bg-white/20 ${remoteAudioEnabled ? "bg-white/10" : "bg-red-600/80"}`}>{remoteAudioEnabled ? <Volume2 size={20} /> : <VolumeX size={20} />}</button>
          <button title={cameraOn ? "Turn camera off" : "Turn camera on"} onClick={toggleCamera} className="grid h-11 w-11 place-items-center rounded-full bg-white/10 hover:bg-white/20">{cameraOn ? <Video size={20} /> : <VideoOff size={20} />}</button>
          <button title="Share screen" onClick={toggleScreenShare} className={`grid h-11 w-11 place-items-center rounded-full hover:bg-white/20 ${sharing ? "bg-emerald-600" : "bg-white/10"}`}><MonitorUp size={20} /></button>
          <button title={isRecording ? "Stop recording and download" : "Record this device"} aria-label={isRecording ? "Stop recording and download" : "Record this device"} onClick={toggleRecording} className={`grid h-11 w-11 place-items-center rounded-full hover:bg-white/20 ${isRecording ? "bg-red-600 text-white" : "bg-white/10"}`}>{isRecording ? <Square size={18} className="fill-current" /> : <Circle size={20} className="text-red-400" />}</button>
          <button title={handRaised ? "Lower hand" : "Raise hand"} aria-label={handRaised ? "Lower hand" : "Raise hand"} aria-pressed={handRaised} onClick={toggleRaiseHand} className={`grid h-11 w-11 place-items-center rounded-full hover:bg-white/20 ${handRaised ? "bg-amber-400 text-slate-950" : "bg-white/10"}`}><Hand size={20} /></button>
          <div className="relative">
            <button title="Send reaction" aria-label="Send reaction" aria-expanded={reactionMenuOpen} onClick={() => setReactionMenuOpen((open) => !open)} className="grid h-11 w-11 place-items-center rounded-full bg-white/10 hover:bg-white/20"><Smile size={20} /></button>
            {reactionMenuOpen && (
              <div className="absolute bottom-full left-1/2 mb-2 flex -translate-x-1/2 gap-1 rounded-xl border border-white/10 bg-[#2d2e31] p-2 shadow-xl">
                {REACTION_OPTIONS.map((emoji) => (
                  <button key={emoji} onClick={() => sendReaction(emoji)} aria-label={`React with ${emoji}`} title={`React with ${emoji}`} className="rounded-lg p-2 text-xl hover:bg-white/10">{emoji}</button>
                ))}
              </div>
            )}
          </div>
          <button title="Participants" aria-label="Participants" onClick={() => toggleMeetingPanel("participants")} className="relative grid h-11 w-11 place-items-center rounded-full bg-white/10 hover:bg-white/20"><Users size={20} />{participantsChanged && <span className="absolute -right-0.5 -top-0.5 h-2.5 w-2.5 rounded-full bg-red-500 ring-2 ring-[#202124]" />}</button>
          <button title={unreadChatCount ? `Chat (${unreadChatCount} unread)` : "Chat"} aria-label={unreadChatCount ? `Chat, ${unreadChatCount} unread messages` : "Chat"} onClick={() => toggleMeetingPanel("chat")} className="relative grid h-11 w-11 place-items-center rounded-full bg-white/10 hover:bg-white/20"><MessageSquare size={20} />{unreadChatCount > 0 && <span className="absolute -right-1 -top-1 min-w-4 rounded-full bg-red-500 px-1 text-center text-[10px] font-bold leading-4 text-white">{unreadChatCount > 9 ? "9+" : unreadChatCount}</span>}</button>
          <button title="Meeting polls" aria-label="Meeting polls" aria-pressed={panel === "polls"} onClick={() => toggleMeetingPanel("polls")} className={`grid h-11 w-11 place-items-center rounded-full hover:bg-white/20 ${panel === "polls" ? "bg-blue-600" : "bg-white/10"}`}><BarChart3 size={20} /></button>
          <button title="Leave meeting" onClick={() => isHost ? setConfirmEnd(true) : leaveMeeting()} className="ml-2 grid h-11 w-16 place-items-center rounded-full bg-red-600 hover:bg-red-700"><PhoneOff size={20} /></button>
        </div>
        <div className="absolute right-5">
          <button
            title="More meeting options"
            aria-label="More meeting options"
            aria-expanded={moreMenuOpen}
            onClick={() => setMoreMenuOpen((open) => !open)}
            className="rounded-full p-3 hover:bg-white/10"
          >
            <MoreVertical size={20} />
          </button>
          {moreMenuOpen && (
            <div className="absolute bottom-full right-0 mb-2 w-56 rounded-xl border border-white/10 bg-[#2d2e31] p-2 shadow-xl">
              {isHost && <>
                <button onClick={() => { setMoreMenuOpen(false); void copyCode(); }} className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-white/10">Copy meeting code</button>
                <button onClick={() => { setMoreMenuOpen(false); void copyInviteLink(); }} className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-white/10">Copy invite link</button>
              </>}
              <button onClick={() => { setMoreMenuOpen(false); void startMedia(); }} className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-white/10">Retry camera and microphone</button>
              <button onClick={() => { setMoreMenuOpen(false); setShowPermissionHelp(true); }} className="w-full rounded-lg px-3 py-2 text-left text-sm hover:bg-white/10">Camera permission help</button>
            </div>
          )}
        </div>
      </footer>

      {showPermissionHelp && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 text-slate-900">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold">Allow camera and microphone</h2>
              <button onClick={() => setShowPermissionHelp(false)} aria-label="Close help" className="rounded-full px-2 py-1 text-slate-500 hover:bg-slate-100">×</button>
            </div>
            <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm text-slate-600">
              <li>Click the site controls/lock icon beside the browser address.</li>
              <li>Open <b>Site settings</b> and set Camera and Microphone to <b>Allow</b>.</li>
              <li>On Windows, check Settings → Privacy & security → Camera and allow desktop apps.</li>
              <li>Close other apps using the camera, return here, and select Retry.</li>
            </ol>
            <button onClick={() => setShowPermissionHelp(false)} className="mt-5 w-full rounded-lg bg-blue-600 py-2.5 font-bold text-white">Got it</button>
          </div>
        </div>
      )}

      {pollComposerOpen && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4">
          <form onSubmit={createPoll} className="w-full max-w-md rounded-xl bg-white p-6 text-slate-900 shadow-2xl">
            <div className="mb-5 flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold">Create a poll</h2>
                <p className="mt-1 text-sm text-slate-500">Participants can vote as soon as you publish it.</p>
              </div>
              <button type="button" onClick={() => setPollComposerOpen(false)} aria-label="Close poll creator" className="rounded-full px-2 py-1 text-slate-500 hover:bg-slate-100">×</button>
            </div>
            <label className="block text-sm font-semibold text-slate-700">
              Question
              <input
                autoFocus
                required
                maxLength={200}
                value={pollQuestion}
                onChange={(event) => setPollQuestion(event.target.value)}
                placeholder="What should we discuss next?"
                className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2.5"
              />
            </label>
            <div className="mt-4 space-y-3">
              <p className="text-sm font-semibold text-slate-700">Answer options</p>
              {pollOptions.map((option, index) => (
                <div key={index} className="flex items-center gap-2">
                  <input
                    required
                    maxLength={100}
                    value={option}
                    onChange={(event) => setPollOptions((current) => current.map((item, itemIndex) => itemIndex === index ? event.target.value : item))}
                    placeholder={`Option ${index + 1}`}
                    className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2.5 text-sm"
                  />
                  {pollOptions.length > 2 && (
                    <button
                      type="button"
                      onClick={() => setPollOptions((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                      aria-label={`Remove option ${index + 1}`}
                      className="rounded-lg p-2 text-slate-500 hover:bg-slate-100"
                    >
                      <X size={16} />
                    </button>
                  )}
                </div>
              ))}
              {pollOptions.length < 6 && (
                <button
                  type="button"
                  onClick={() => setPollOptions((current) => [...current, ""])}
                  className="text-sm font-semibold text-blue-600 hover:text-blue-700"
                >
                  + Add option
                </button>
              )}
            </div>
            <button type="submit" className="mt-6 w-full rounded-lg bg-blue-600 py-3 font-bold text-white hover:bg-blue-700">
              Publish poll
            </button>
          </form>
        </div>
      )}

      {confirmEnd && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/60 p-4">
          <div className="w-full max-w-sm rounded-xl bg-white p-6 text-slate-900"><h2 className="text-lg font-bold">End meeting for everyone?</h2><p className="mt-2 text-sm text-slate-500">This will mark the meeting as ended and remove active participants.</p><div className="mt-6 flex justify-end gap-3"><button onClick={() => setConfirmEnd(false)} className="rounded-lg border px-4 py-2 text-sm font-semibold">Cancel</button><button onClick={endMeeting} className="rounded-lg bg-red-600 px-4 py-2 text-sm font-semibold text-white">End meeting</button></div></div>
        </div>
      )}
    </div>
  );
}

export default function MeetingRoom() {
  return (
    <Suspense fallback={<div className="grid h-screen place-items-center bg-slate-950 text-white">Loading meeting...</div>}>
      <MeetingRoomInner />
    </Suspense>
  );
}
