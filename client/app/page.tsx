"use client";

import { useEffect, useRef, useState } from "react";
import { io, Socket } from "socket.io-client";

const SERVER_URL = process.env.NEXT_PUBLIC_SERVER_URL || "http://localhost:4000";

type NavPage = "home" | "games" | "calendar" | "manifestations" | "chat";
type GameId = "this_or_that" | "daily_questions" | "sync_or_sink" | "connect_four";

type Question = {
  id: number;
  prompt: string;
  optionA?: string;
  optionB?: string;
  options?: string[];
};

type BoardState = {
  board: (string | null)[][];
  currentTurn: string;
  colors: Record<string, "pink" | "amber">;
  winner: string | null;
  winningCells: [number, number][];
  isDraw: boolean;
  moveCount: number;
};

type TriviaDetail = {
  name: string;
  selfAnswer: string;
  partnerGuess: string;
  guessedRight: boolean;
};

type PlayerScore = {
  name: string;
  score: number;
};

type PlayerInfo = {
  id: string | null;
  name: string;
  online?: boolean;
};

type RoundResult = {
  gameId?: GameId;
  matched: boolean;
  syncScore: number;
  answers: { name: string; choice: string }[];
  playerScores?: PlayerScore[];
  triviaDetails?: TriviaDetail[];
};

type HistoryItem = {
  id: number;
  game_id: string;
  game_title: string;
  summary: string;
  played_at: string;
};

type MoodInfo = {
  emoji: string;
  label: string;
  updatedAt: string;
};

type BucketItem = {
  id: number;
  title: string;
  category: string;
  addedBy: string;
  completed: boolean;
  createdAt: string;
};

type MilestoneItem = {
  id: number;
  title: string;
  targetDate: string;
  addedBy: string;
  repeatYearly: boolean;
};

type CalendarOccurrence = {
  milestoneId: number;
  title: string;
  displayLabel: string;
  yearNumber: number;
  repeatYearly: boolean;
  addedBy: string;
  day: number;
  month: number;
  year: number;
  formattedDate: string;
};

type SduiSnippet = {
  id: string;
  type: "section_header_v1" | "launch_game_card_v1";
  data: {
    title: string;
    subtitle?: string;
    game_id?: string;
    badge?: string;
    description?: string;
    accent?: "pink" | "indigo" | "emerald" | "amber";
    disabled?: boolean;
    click_action?: {
      type: string;
      game_id: string;
    };
  };
};

type ChatMessage = {
  id: string;
  senderName: string;
  text: string;
  timestamp: string;
};

type OutgoingInvite = {
  gameId: string;
  gameTitle: string;
  partnerName: string;
};

type IncomingInvite = {
  gameId: string;
  gameTitle: string;
  fromName: string;
};

const MOOD_OPTIONS = [
  { emoji: "🙂", label: "Normal" },
  { emoji: "😊", label: "Happy" },
  { emoji: "🥰", label: "Missing You" },
  { emoji: "😢", label: "Sad" },
  { emoji: "😴", label: "Tired" },
  { emoji: "🍕", label: "Hungry" },
  { emoji: "🤩", label: "Excited" },
  { emoji: "😌", label: "Chill" },
];

const MANIFESTATION_CATEGORIES = ["Date Night", "Travel", "Foodie", "Milestone"];
const MONTH_NAMES = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const WEEKDAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function getOrdinal(n: number): string {
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

export default function Home() {
  const socketRef = useRef<Socket | null>(null);
  const typingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dockChatEndRef = useRef<HTMLDivElement | null>(null);
  const fullChatEndRef = useRef<HTMLDivElement | null>(null);
  const chatOpenRef = useRef(false);
  const activeNavRef = useRef<NavPage>("home");
  const playerNameRef = useRef("");
  const soundEnabledRef = useRef(true);

  const [stage, setStage] = useState<"lobby" | "waiting" | "hub" | "playing" | "gameover">("lobby");
  const [activeNav, setActiveNav] = useState<NavPage>("home");
  const [sidebarExpanded, setSidebarExpanded] = useState(false);
  const [soundEnabled, setSoundEnabled] = useState(true);

  const [activeGame, setActiveGame] = useState<GameId>("this_or_that");
  const [playerName, setPlayerName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [roomCode, setRoomCode] = useState("");
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);

  const [players, setPlayers] = useState<PlayerInfo[]>([]);
  const [streak, setStreak] = useState(0);
  const [gamesPlayed, setGamesPlayed] = useState(0);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [snippets, setSnippets] = useState<SduiSnippet[]>([]);

  // Live Mood Check-In & Manifestations
  const [moods, setMoods] = useState<Record<string, MoodInfo>>({});
  const [bucketList, setBucketList] = useState<BucketItem[]>([]);
  const [bucketTitle, setBucketTitle] = useState("");
  const [bucketCategory, setBucketCategory] = useState("Date Night");
  const [manifestFilter, setManifestFilter] = useState<string>("All");

  // Interactive Multi-Year Calendar States
  const [todayParts, setTodayParts] = useState<{ year: number; month: number; day: number }>({
    year: 2026,
    month: 0,
    day: 1,
  });
  const [calMonth, setCalMonth] = useState<number>(0);
  const [calYear, setCalYear] = useState<number>(2026);
  const [selectedDay, setSelectedDay] = useState<number>(1);
  const [milestones, setMilestones] = useState<MilestoneItem[]>([]);
  const [milestoneTitle, setMilestoneTitle] = useState("");
  const [milestoneDate, setMilestoneDate] = useState("2026-01-01");
  const [milestoneRepeatYearly, setMilestoneRepeatYearly] = useState<boolean>(true);

  // 4-Digit Privacy PIN Lock States
  const [savedPin, setSavedPin] = useState<string | null>(null);
  const [isLocked, setIsLocked] = useState(false);
  const [pinModalOpen, setPinModalOpen] = useState(false);
  const [pinInput, setPinInput] = useState("");
  const [pinError, setPinError] = useState("");

  // Permission-based Game Invite States
  const [outgoingInvite, setOutgoingInvite] = useState<OutgoingInvite | null>(null);
  const [incomingInvite, setIncomingInvite] = useState<IncomingInvite | null>(null);
  const [inviteNotice, setInviteNotice] = useState<string | null>(null);

  // Quiz & Trivia States
  const [question, setQuestion] = useState<Question | null>(null);
  const [roundInfo, setRoundInfo] = useState({ roundNumber: 1, totalRounds: 5 });
  const [syncScore, setSyncScore] = useState(0);
  const [playerScores, setPlayerScores] = useState<PlayerScore[]>([]);

  const [typedAnswer, setTypedAnswer] = useState("");
  const [selfChoice, setSelfChoice] = useState<string | null>(null);
  const [guessChoice, setGuessChoice] = useState<string | null>(null);
  const [myChoice, setMyChoice] = useState<string | null>(null);
  const [partnerAnswered, setPartnerAnswered] = useState(false);
  const [roundResult, setRoundResult] = useState<RoundResult | null>(null);

  // Connect Four Duel Board State
  const [boardState, setBoardState] = useState<BoardState | null>(null);
  const [hoveredCol, setHoveredCol] = useState<number | null>(null);

  // Bottom-Center Slide-Up Chat Dock & Nudge States
  const [chatOpen, setChatOpen] = useState(false);
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [unreadCount, setUnreadCount] = useState(0);
  const [partnerTypingName, setPartnerTypingName] = useState<string | null>(null);
  const [nudgeBanner, setNudgeBanner] = useState<string | null>(null);
  const [nudgeSent, setNudgeSent] = useState(false);

  const playChime = (kind: "nudge" | "message" | "invite") => {
    if (!soundEnabledRef.current || typeof window === "undefined") return;
    try {
      const AudioCtx =
        window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      const notes =
        kind === "nudge"
          ? [587.33, 880]
          : kind === "invite"
          ? [523.25, 659.25, 783.99]
          : [659.25, 783.99];

      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.setValueAtTime(freq, now + i * 0.11);
        gain.gain.setValueAtTime(0.001, now + i * 0.11);
        gain.gain.exponentialRampToValueAtTime(0.08, now + i * 0.11 + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, now + i * 0.11 + 0.25);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(now + i * 0.11);
        osc.stop(now + i * 0.11 + 0.26);
      });
    } catch {
      // Browser blocked autoplay before user interaction
    }
  };

  useEffect(() => {
    soundEnabledRef.current = soundEnabled;
  }, [soundEnabled]);

  useEffect(() => {
    playerNameRef.current = playerName.trim();
  }, [playerName]);

  useEffect(() => {
    activeNavRef.current = activeNav;
    if (activeNav === "chat") {
      setUnreadCount(0);
      setTimeout(() => {
        fullChatEndRef.current?.scrollIntoView({ behavior: "smooth" });
      }, 50);
    }
  }, [activeNav, messages]);

  useEffect(() => {
    chatOpenRef.current = chatOpen;
    if (chatOpen) {
      setUnreadCount(0);
      setTimeout(() => {
        dockChatEndRef.current?.scrollIntoView({ behavior: "smooth" });
      }, 50);
    }
  }, [chatOpen, messages]);

  const fetchSduiHome = async () => {
    try {
      const res = await fetch(`${SERVER_URL}/api/home`);
      const json = await res.json();
      setSnippets(json.snippets || []);
    } catch {
      setError("Could not load SDUI home feed from server.");
    }
  };

  const saveSession = (code: string, name: string) => {
    sessionStorage.setItem("couples_room_code", code);
    sessionStorage.setItem("couples_player_name", name);
  };

  const clearSession = () => {
    sessionStorage.removeItem("couples_room_code");
    sessionStorage.removeItem("couples_player_name");
  };

  useEffect(() => {
    const existingPin = sessionStorage.getItem("couples_app_pin");
    if (existingPin && existingPin.length === 4) {
      setSavedPin(existingPin);
      if (sessionStorage.getItem("couples_app_locked") === "true") {
        setIsLocked(true);
      }
    }

    const now = new Date();
    const curYear = now.getFullYear();
    const curMonth = now.getMonth();
    const curDay = now.getDate();
    setTodayParts({ year: curYear, month: curMonth, day: curDay });
    setCalYear(curYear);
    setCalMonth(curMonth);
    setSelectedDay(curDay);
    setMilestoneDate(`${curYear}-${String(curMonth + 1).padStart(2, "0")}-${String(curDay).padStart(2, "0")}`);

    const params = new URLSearchParams(window.location.search);
    const codeFromUrl = params.get("code");
    if (codeFromUrl) setJoinCode(codeFromUrl.toUpperCase());

    const socket = io(SERVER_URL, {
      reconnection: true,
      reconnectionAttempts: Infinity,
      reconnectionDelay: 1000,
    });
    socketRef.current = socket;

    socket.on("connect", () => {
      const savedCode = sessionStorage.getItem("couples_room_code");
      const savedName = sessionStorage.getItem("couples_player_name");
      if (savedCode && savedName) {
        setPlayerName(savedName);
        playerNameRef.current = savedName;
        socket.emit("rejoin_room", { code: savedCode, playerName: savedName });
      }
    });

    socket.on("session_expired", () => {
      clearSession();
      setStage("lobby");
    });

    socket.on("room_created", ({ code, playerName: confirmedName }: { code: string; playerName?: string }) => {
      const nameToSave = confirmedName || playerNameRef.current;
      saveSession(code, nameToSave);
      setRoomCode(code);
      setStage("waiting");
      setError("");
    });

    socket.on("room_error", ({ message }: { message: string }) => {
      setError(message);
    });

    socket.on("room_paired", async (data) => {
      if (playerNameRef.current) {
        saveSession(data.code, playerNameRef.current);
      }
      setRoomCode(data.code);
      setPlayers(data.players || []);
      setStreak(data.streak || 0);
      setGamesPlayed(data.gamesPlayed || 0);
      setMessages(data.messages || []);
      setHistory(data.history || []);
      setMoods(data.moods || {});
      setBucketList(data.bucketList || []);
      setMilestones(data.milestones || []);
      setUnreadCount(0);
      setError("");
      await fetchSduiHome();
      setStage("hub");
    });

    socket.on("partner_status", ({ players: updatedPlayers }: { players: PlayerInfo[] }) => {
      setPlayers(updatedPlayers || []);
    });

    socket.on("moods_updated", ({ moods: updatedMoods }: { moods: Record<string, MoodInfo> }) => {
      setMoods(updatedMoods || {});
    });

    socket.on("bucket_list_updated", ({ bucketList: updatedList }: { bucketList: BucketItem[] }) => {
      setBucketList(updatedList || []);
    });

    socket.on("milestones_updated", ({ milestones: updatedMilestones }: { milestones: MilestoneItem[] }) => {
      setMilestones(updatedMilestones || []);
    });

    socket.on("game_invite_sent", (data: OutgoingInvite) => {
      setInviteNotice(null);
      setOutgoingInvite(data);
    });

    socket.on("game_invite_received", (data: IncomingInvite) => {
      setInviteNotice(null);
      setIncomingInvite(data);
      playChime("invite");
    });

    socket.on("game_invite_cleared", () => {
      setOutgoingInvite(null);
      setIncomingInvite(null);
    });

    socket.on("invite_notice", ({ message }: { type: string; message: string }) => {
      setOutgoingInvite(null);
      setIncomingInvite(null);
      setInviteNotice(message);
      setTimeout(() => {
        setInviteNotice((prev) => (prev === message ? null : prev));
      }, 4000);
    });

    socket.on("game_started", (data) => {
      const gameId: GameId = data.gameId || "this_or_that";
      setOutgoingInvite(null);
      setIncomingInvite(null);
      setInviteNotice(null);
      setActiveGame(gameId);
      setActiveNav("games");
      setPlayers(data.players || []);

      if (gameId === "connect_four") {
        setBoardState(data.boardState || null);
        setHoveredCol(null);
        setQuestion(null);
        setRoundResult(null);
        setStage("playing");
        return;
      }

      setBoardState(null);
      setQuestion(data.question);
      setRoundInfo({ roundNumber: data.roundNumber, totalRounds: data.totalRounds });
      setSyncScore(data.syncScore);
      setPlayerScores(data.playerScores || []);
      setTypedAnswer("");
      setSelfChoice(null);
      setGuessChoice(null);
      setMyChoice(null);
      setPartnerAnswered(false);
      setRoundResult(null);
      setStage("playing");
    });

    socket.on("board_updated", (data) => {
      setBoardState(data.boardState);
      if (typeof data.streak === "number") setStreak(data.streak);
      if (typeof data.gamesPlayed === "number") setGamesPlayed(data.gamesPlayed);
    });

    socket.on("partner_answered", () => {
      setPartnerAnswered(true);
    });

    socket.on("round_result", (result: RoundResult) => {
      setRoundResult(result);
      setSyncScore(result.syncScore);
      if (result.playerScores) setPlayerScores(result.playerScores);
    });

    socket.on("new_round", (data) => {
      setQuestion(data.question);
      setRoundInfo({ roundNumber: data.roundNumber, totalRounds: data.totalRounds });
      setSyncScore(data.syncScore);
      setTypedAnswer("");
      setSelfChoice(null);
      setGuessChoice(null);
      setMyChoice(null);
      setPartnerAnswered(false);
      setRoundResult(null);
    });

    socket.on("game_over", (data) => {
      if (data.gameId) setActiveGame(data.gameId);
      setSyncScore(data.syncScore);
      setRoundInfo((prev) => ({ ...prev, totalRounds: data.totalRounds }));
      if (data.playerScores) setPlayerScores(data.playerScores);
      if (typeof data.streak === "number") setStreak(data.streak);
      if (typeof data.gamesPlayed === "number") setGamesPlayed(data.gamesPlayed);
      setStage("gameover");
    });

    socket.on("returned_to_hub", async (data) => {
      setBoardState(null);
      if (typeof data.streak === "number") setStreak(data.streak);
      if (typeof data.gamesPlayed === "number") setGamesPlayed(data.gamesPlayed);
      if (data.history) setHistory(data.history);
      if (data.moods) setMoods(data.moods);
      if (data.bucketList) setBucketList(data.bucketList);
      if (data.milestones) setMilestones(data.milestones);
      await fetchSduiHome();
      setStage("hub");
      setActiveNav("games");
    });

    socket.on("receive_message", (msg: ChatMessage) => {
      setMessages((prev) => [...prev, msg]);
      setPartnerTypingName(null);
      const isFromMe = msg.senderName.toLowerCase() === playerNameRef.current.toLowerCase();
      if (!isFromMe) {
        playChime("message");
        if (!chatOpenRef.current && activeNavRef.current !== "chat") {
          setUnreadCount((c) => c + 1);
        }
      }
    });

    socket.on("partner_typing", ({ isTyping, name }: { isTyping: boolean; name: string }) => {
      setPartnerTypingName(isTyping ? name : null);
    });

    socket.on("receive_nudge", ({ fromName }: { fromName: string }) => {
      playChime("nudge");
      setNudgeBanner(`${fromName} is thinking of you!`);
      setTimeout(() => {
        setNudgeBanner((prev) => (prev === `${fromName} is thinking of you!` ? null : prev));
      }, 3500);
    });

    return () => {
      socket.disconnect();
    };
  }, []);

  const handleNavigate = (page: NavPage) => {
    setActiveNav(page);
    if (stage === "playing" || stage === "gameover") {
      setStage("hub");
    }
    if (page === "chat") {
      setChatOpen(false);
    }
  };

  // PIN Lock Handlers
  const handleLockButtonClick = () => {
    setPinInput("");
    setPinError("");
    if (savedPin) {
      setIsLocked(true);
      sessionStorage.setItem("couples_app_locked", "true");
    } else {
      setPinModalOpen(true);
    }
  };

  const handlePinKeyPress = (digit: string) => {
    if (pinInput.length >= 4) return;
    const next = pinInput + digit;
    setPinInput(next);
    setPinError("");

    if (next.length === 4) {
      if (isLocked && savedPin) {
        if (next === savedPin) {
          setIsLocked(false);
          setPinInput("");
          sessionStorage.removeItem("couples_app_locked");
        } else {
          setPinError("Incorrect PIN. Try again.");
          setTimeout(() => setPinInput(""), 350);
        }
      } else if (pinModalOpen) {
        setSavedPin(next);
        sessionStorage.setItem("couples_app_pin", next);
        setPinModalOpen(false);
        setPinInput("");
        setIsLocked(true);
        sessionStorage.setItem("couples_app_locked", "true");
      }
    }
  };

  const handlePinBackspace = () => {
    setPinInput((prev) => prev.slice(0, -1));
    setPinError("");
  };

  const handleRemovePin = () => {
    sessionStorage.removeItem("couples_app_pin");
    sessionStorage.removeItem("couples_app_locked");
    setSavedPin(null);
    setIsLocked(false);
    setPinModalOpen(false);
    setPinInput("");
  };

  const handleCreateRoom = () => {
    const cleanName = playerName.trim();
    if (!cleanName) return setError("Enter your name first.");
    setError("");
    playerNameRef.current = cleanName;
    socketRef.current?.emit("create_room", { playerName: cleanName });
  };

  const handleJoinRoom = () => {
    const cleanName = playerName.trim();
    const cleanCode = joinCode.trim().toUpperCase();
    if (!cleanName) return setError("Enter your name first.");
    if (!cleanCode) return setError("Enter an invite code.");
    setError("");
    playerNameRef.current = cleanName;
    socketRef.current?.emit("join_room", {
      code: cleanCode,
      playerName: cleanName,
    });
  };

  const handleLeaveRoom = () => {
    clearSession();
    setRoomCode("");
    setPlayers([]);
    setMessages([]);
    setHistory([]);
    setMoods({});
    setBucketList([]);
    setMilestones([]);
    setOutgoingInvite(null);
    setIncomingInvite(null);
    setBoardState(null);
    setChatOpen(false);
    setActiveNav("home");
    setStage("lobby");
  };

  const handleSelectCalendarDay = (dayNum: number) => {
    setSelectedDay(dayNum);
    const iso = `${calYear}-${String(calMonth + 1).padStart(2, "0")}-${String(dayNum).padStart(
      2,
      "0"
    )}`;
    setMilestoneDate(iso);
  };

  const handlePrevMonth = () => {
    if (calMonth === 0) {
      setCalMonth(11);
      setCalYear((y) => y - 1);
    } else {
      setCalMonth((m) => m - 1);
    }
    setSelectedDay(1);
  };

  const handleNextMonth = () => {
    if (calMonth === 11) {
      setCalMonth(0);
      setCalYear((y) => y + 1);
    } else {
      setCalMonth((m) => m + 1);
    }
    setSelectedDay(1);
  };

  const handleJumpToday = () => {
    const t = new Date();
    setCalYear(t.getFullYear());
    setCalMonth(t.getMonth());
    setSelectedDay(t.getDate());
    setMilestoneDate(
      `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(
        t.getDate()
      ).padStart(2, "0")}`
    );
  };

  const handleAddMilestone = () => {
    const cleanTitle = milestoneTitle.trim();
    if (!cleanTitle || !milestoneDate || !roomCode) return;
    socketRef.current?.emit("add_milestone", {
      code: roomCode,
      title: cleanTitle,
      targetDate: milestoneDate,
      repeatYearly: milestoneRepeatYearly,
    });
    setMilestoneTitle("");
  };

  const handleDeleteMilestone = (milestoneId: number) => {
    if (!roomCode) return;
    socketRef.current?.emit("delete_milestone", { code: roomCode, milestoneId });
  };

  const handleSelectMood = (emoji: string, label: string) => {
    if (!roomCode) return;
    socketRef.current?.emit("update_mood", { code: roomCode, emoji, label });
  };

  const handleAddBucketItem = () => {
    const clean = bucketTitle.trim();
    if (!clean || !roomCode) return;
    socketRef.current?.emit("add_bucket_item", {
      code: roomCode,
      title: clean,
      category: bucketCategory,
    });
    setBucketTitle("");
  };

  const handleToggleBucketItem = (itemId: number) => {
    if (!roomCode) return;
    socketRef.current?.emit("toggle_bucket_item", { code: roomCode, itemId });
  };

  const handleDeleteBucketItem = (itemId: number) => {
    if (!roomCode) return;
    socketRef.current?.emit("delete_bucket_item", { code: roomCode, itemId });
  };

  const handleSduiAction = (action?: { type: string; game_id: string }) => {
    if (!action || !roomCode) return;
    if (action.type === "launch_game") {
      socketRef.current?.emit("request_game_invite", { code: roomCode, gameId: action.game_id });
    }
  };

  const handleRespondInvite = (accepted: boolean) => {
    if (!roomCode) return;
    socketRef.current?.emit("respond_game_invite", { code: roomCode, accepted });
  };

  const handleCancelInvite = () => {
    if (!roomCode) return;
    socketRef.current?.emit("cancel_game_invite", { code: roomCode });
  };

  const handleDropDisc = (col: number) => {
    if (!roomCode || !boardState || boardState.winner || boardState.isDraw) return;
    if (boardState.currentTurn.toLowerCase() !== playerName.trim().toLowerCase()) return;
    socketRef.current?.emit("make_board_move", { code: roomCode, col });
  };

  const handlePick = (choice: string) => {
    if (myChoice || !roomCode) return;
    setMyChoice(choice);
    socketRef.current?.emit("submit_answer", { code: roomCode, choice });
  };

  const handleSubmitTypedAnswer = () => {
    const clean = typedAnswer.trim();
    if (!clean || myChoice || !roomCode) return;
    setMyChoice(clean);
    socketRef.current?.emit("submit_answer", { code: roomCode, choice: clean });
  };

  const handleLockSyncOrSink = () => {
    if (!selfChoice || !guessChoice || myChoice || !roomCode) return;
    setMyChoice("locked");
    socketRef.current?.emit("submit_answer", {
      code: roomCode,
      choice: { selfAnswer: selfChoice, partnerGuess: guessChoice },
    });
  };

  const handleNextRound = () => {
    socketRef.current?.emit("next_round", { code: roomCode });
  };

  const handleReturnToHub = () => {
    socketRef.current?.emit("return_to_hub", { code: roomCode });
  };

  const handleChatInputChange = (val: string) => {
    setChatInput(val);
    if (!roomCode) return;

    socketRef.current?.emit("typing_status", { code: roomCode, isTyping: val.trim().length > 0 });
    if (typingTimeoutRef.current) clearTimeout(typingTimeoutRef.current);
    typingTimeoutRef.current = setTimeout(() => {
      socketRef.current?.emit("typing_status", { code: roomCode, isTyping: false });
    }, 1500);
  };

  const handleSendMessage = () => {
    const clean = chatInput.trim();
    if (!clean || !roomCode) return;

    socketRef.current?.emit("send_message", { code: roomCode, text: clean });
    socketRef.current?.emit("typing_status", { code: roomCode, isTyping: false });
    setChatInput("");
  };

  const handleSendNudge = () => {
    if (!roomCode || nudgeSent) return;
    socketRef.current?.emit("send_nudge", { code: roomCode });
    setNudgeSent(true);
    setTimeout(() => setNudgeSent(false), 2000);
  };

  const copyInviteLink = () => {
    const link = `${window.location.origin}?code=${roomCode}`;
    navigator.clipboard.writeText(link);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const getMoodForName = (targetName: string): MoodInfo | null => {
    const entry = Object.entries(moods).find(
      ([k]) => k.toLowerCase() === targetName.trim().toLowerCase()
    );
    return entry ? entry[1] : null;
  };

  const getOccurrencesForMonth = (year: number, month: number): CalendarOccurrence[] => {
    const results: CalendarOccurrence[] = [];
    for (const ms of milestones) {
      const parts = ms.targetDate.split("-").map(Number);
      if (parts.length !== 3) continue;
      const [origYear, origMonth, origDay] = parts;
      if (origMonth - 1 !== month) continue;

      if (ms.repeatYearly) {
        if (year < origYear) continue;
        const yearDiff = year - origYear;
        const formattedDate = `${origDay} ${MONTH_NAMES[month]} ${year}`;
        const displayLabel =
          yearDiff === 0
            ? `${ms.title} Begins on ${formattedDate}`
            : `${getOrdinal(yearDiff)} Year ${ms.title} on ${formattedDate}`;

        results.push({
          milestoneId: ms.id,
          title: ms.title,
          displayLabel,
          yearNumber: yearDiff,
          repeatYearly: true,
          addedBy: ms.addedBy,
          day: origDay,
          month,
          year,
          formattedDate,
        });
      } else if (origYear === year) {
        const formattedDate = `${origDay} ${MONTH_NAMES[month]} ${year}`;
        results.push({
          milestoneId: ms.id,
          title: ms.title,
          displayLabel: `${ms.title} on ${formattedDate}`,
          yearNumber: 0,
          repeatYearly: false,
          addedBy: ms.addedBy,
          day: origDay,
          month,
          year,
          formattedDate,
        });
      }
    }
    return results;
  };

  const getNextUpcomingMilestone = () => {
    const today = new Date(todayParts.year, todayParts.month, todayParts.day);
    const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    let best: { label: string; daysLeft: number; dateStr: string } | null = null;

    for (const ms of milestones) {
      const parts = ms.targetDate.split("-").map(Number);
      if (parts.length !== 3) continue;
      const [origYear, origMonth, origDay] = parts;

      let candidateYear = origYear;
      let candidate = new Date(origYear, origMonth - 1, origDay);

      if (ms.repeatYearly) {
        candidateYear = todayMidnight.getFullYear();
        candidate = new Date(candidateYear, origMonth - 1, origDay);
        if (candidate < todayMidnight) {
          candidateYear += 1;
          candidate = new Date(candidateYear, origMonth - 1, origDay);
        }
      }

      const diffDays = Math.round(
        (candidate.getTime() - todayMidnight.getTime()) / (1000 * 60 * 60 * 24)
      );
      if (diffDays < 0) continue;

      const yearDiff = candidateYear - origYear;
      const dateStr = `${origDay} ${MONTH_NAMES[origMonth - 1]} ${candidateYear}`;
      const label =
        ms.repeatYearly && yearDiff > 0
          ? `${getOrdinal(yearDiff)} Year ${ms.title} on ${dateStr}`
          : `${ms.title} on ${dateStr}`;

      if (!best || diffDays < best.daysLeft) {
        best = { label, daysLeft: diffDays, dateStr };
      }
    }

    return best;
  };

  const accentStyles: Record<string, string> = {
    pink: "border-pink-500/40 hover:border-pink-500 bg-gradient-to-br from-pink-500/10 to-slate-900",
    indigo: "border-indigo-500/40 hover:border-indigo-500 bg-gradient-to-br from-indigo-500/10 to-slate-900",
    emerald: "border-emerald-500/40 hover:border-emerald-500 bg-gradient-to-br from-emerald-500/10 to-slate-900",
    amber: "border-amber-500/40 hover:border-amber-500 bg-gradient-to-br from-amber-500/10 to-slate-900",
  };

  const badgeStyles: Record<string, string> = {
    pink: "bg-pink-500/20 text-pink-300",
    indigo: "bg-indigo-500/20 text-indigo-300",
    emerald: "bg-emerald-500/20 text-emerald-300",
    amber: "bg-amber-500/20 text-amber-300",
  };

  const isPaired = stage === "hub" || stage === "playing" || stage === "gameover";
  const partnerObj = players.find(
    (p) => p.name.toLowerCase() !== playerName.trim().toLowerCase()
  );
  const partnerName = partnerObj?.name || "Partner";
  const partnerOnline = partnerObj?.online ?? true;
  const myMood = getMoodForName(playerName);
  const partnerMood = getMoodForName(partnerName);
  const gameCards = snippets.filter((s) => s.type === "launch_game_card_v1");

  const completedBucketCount = bucketList.filter((item) => item.completed).length;
  const filteredManifestations =
    manifestFilter === "All"
      ? bucketList
      : bucketList.filter((item) => item.category === manifestFilter);

  const monthOccurrences = getOccurrencesForMonth(calYear, calMonth);
  const selectedDayOccurrences = monthOccurrences.filter((o) => o.day === selectedDay);
  const nextUpcoming = getNextUpcomingMilestone();

  const firstDayOfWeek = new Date(calYear, calMonth, 1).getDay();
  const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();

  const currentGameTitle =
    activeGame === "daily_questions"
      ? "Daily Questions"
      : activeGame === "sync_or_sink"
      ? "Sync or Sink"
      : activeGame === "connect_four"
      ? "Connect Four Duel"
      : "This or That";

  const isMyBoardTurn =
    !!boardState &&
    !boardState.winner &&
    !boardState.isDraw &&
    boardState.currentTurn.toLowerCase() === playerName.trim().toLowerCase();

  const NAV_ITEMS: { id: NavPage; label: string; icon: string; badge?: number }[] = [
    { id: "home", label: "Home", icon: "🏠" },
    { id: "games", label: "Mini-Games", icon: "🎮" },
    { id: "calendar", label: "Calendar", icon: "📅" },
    { id: "manifestations", label: "Manifestations", icon: "✨" },
    { id: "chat", label: "Messages", icon: "💬", badge: unreadCount > 0 ? unreadCount : undefined },
  ];

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      {/* FULL-SCREEN PRIVACY PIN LOCK OVERLAY */}
      {(isLocked || pinModalOpen) && (
        <div className="fixed inset-0 z-50 bg-slate-950/95 backdrop-blur-xl flex items-center justify-center p-4">
          <div className="w-full max-w-xs bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-2xl text-center space-y-5">
            <div className="w-12 h-12 rounded-2xl bg-pink-500/15 border border-pink-500/30 text-pink-400 flex items-center justify-center mx-auto text-xl">
              🔒
            </div>

            <div className="space-y-1">
              <h2 className="text-lg font-bold text-slate-100">
                {isLocked ? "Couple Space Locked" : "Set 4-Digit Privacy PIN"}
              </h2>
              <p className="text-xs text-slate-400">
                {isLocked
                  ? "Enter your 4-digit PIN to unlock your private space."
                  : "Create a 4-digit PIN to lock your screen anytime."}
              </p>
            </div>

            <div className="flex justify-center gap-3 py-1">
              {[0, 1, 2, 3].map((idx) => (
                <div
                  key={idx}
                  className={`w-3.5 h-3.5 rounded-full border transition ${
                    pinInput.length > idx
                      ? "bg-pink-500 border-pink-400 scale-110"
                      : "bg-slate-800 border-slate-700"
                  }`}
                />
              ))}
            </div>

            {pinError && <p className="text-xs text-red-400 font-medium">{pinError}</p>}

            <div className="grid grid-cols-3 gap-2.5">
              {["1", "2", "3", "4", "5", "6", "7", "8", "9"].map((num) => (
                <button
                  key={num}
                  type="button"
                  onClick={() => handlePinKeyPress(num)}
                  className="py-3 rounded-2xl bg-slate-800 hover:bg-slate-700 text-base font-bold text-slate-100 transition cursor-pointer"
                >
                  {num}
                </button>
              ))}
              <button
                type="button"
                onClick={() => {
                  if (pinModalOpen && !isLocked) {
                    setPinModalOpen(false);
                    setPinInput("");
                  } else {
                    setPinInput("");
                  }
                }}
                className="py-3 rounded-2xl bg-slate-800/50 hover:bg-slate-800 text-xs font-semibold text-slate-400 transition cursor-pointer"
              >
                {pinModalOpen && !isLocked ? "Cancel" : "Clear"}
              </button>
              <button
                type="button"
                onClick={() => handlePinKeyPress("0")}
                className="py-3 rounded-2xl bg-slate-800 hover:bg-slate-700 text-base font-bold text-slate-100 transition cursor-pointer"
              >
                0
              </button>
              <button
                type="button"
                onClick={handlePinBackspace}
                className="py-3 rounded-2xl bg-slate-800/50 hover:bg-slate-800 text-sm font-bold text-slate-300 transition cursor-pointer"
              >
                ⌫
              </button>
            </div>

            {isLocked && (
              <button
                type="button"
                onClick={handleRemovePin}
                className="text-[11px] text-slate-500 hover:text-slate-300 underline cursor-pointer"
              >
                Reset PIN
              </button>
            )}
          </div>
        </div>
      )}

      {/* Global Top Navigation Bar */}
      <header className="sticky top-0 z-40 w-full bg-slate-900/90 backdrop-blur-md border-b border-slate-800/80">
        <div className="px-4 sm:px-6 h-16 flex items-center justify-between">
          <div className="flex items-center gap-3">
            {isPaired && (
              <button
                type="button"
                onClick={() => setSidebarExpanded((prev) => !prev)}
                title="Toggle navigation sidebar"
                className="hidden md:flex w-9 h-9 rounded-xl bg-slate-800/80 hover:bg-slate-700 border border-slate-700 items-center justify-center text-slate-200 transition cursor-pointer"
              >
                ☰
              </button>
            )}
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-pink-600 to-rose-400 flex items-center justify-center font-bold text-sm shadow-md">
              ♥
            </div>
            <div>
              <span className="font-bold text-base tracking-tight">Couples Sync</span>
              <span className="hidden sm:inline-block ml-2 text-[11px] uppercase tracking-widest text-pink-400 font-semibold">
                Private Space
              </span>
            </div>
          </div>

          {isPaired && (
            <div className="flex items-center gap-2 sm:gap-2.5">
              <div className="hidden lg:flex items-center gap-2 bg-slate-800/80 border border-slate-700/80 px-3 py-1.5 rounded-full text-xs">
                <span
                  className={`w-2 h-2 rounded-full ${
                    partnerOnline ? "bg-emerald-400" : "bg-slate-500"
                  }`}
                />
                <span className="font-medium text-slate-200">
                  {players.map((p) => p.name).join(" & ")}
                </span>
                <span className="text-slate-500">|</span>
                <span className="text-amber-400 font-semibold">Streak: {streak}</span>
              </div>

              <button
                onClick={handleSendNudge}
                className="py-1.5 px-3 rounded-full bg-rose-500/15 hover:bg-rose-500/25 border border-rose-500/40 text-rose-300 text-xs font-semibold transition cursor-pointer"
              >
                {nudgeSent ? "Nudge Sent!" : "♥ Nudge"}
              </button>

              <button
                type="button"
                onClick={() => setSoundEnabled((s) => !s)}
                title={soundEnabled ? "Mute notification chimes" : "Enable notification chimes"}
                className="py-1.5 px-2.5 rounded-full bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs transition cursor-pointer"
              >
                {soundEnabled ? "🔔" : "🔇"}
              </button>

              <button
                onClick={handleLockButtonClick}
                title={savedPin ? "Lock screen with PIN" : "Set a 4-digit privacy PIN"}
                className="py-1.5 px-3 rounded-full bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition cursor-pointer"
              >
                {savedPin ? "🔒 Lock" : "🔒 PIN"}
              </button>

              <button
                onClick={handleLeaveRoom}
                title="Leave current room"
                className="py-1.5 px-3 rounded-full bg-slate-800/60 hover:bg-red-500/20 border border-slate-700 hover:border-red-500/40 text-slate-400 hover:text-red-300 text-xs transition cursor-pointer"
              >
                Leave
              </button>
            </div>
          )}
        </div>

        {/* Mobile Horizontal Page Switcher */}
        {isPaired && (
          <div className="flex md:hidden items-center justify-around border-t border-slate-800/80 bg-slate-900/95 px-2 py-1.5">
            {NAV_ITEMS.map((item) => {
              const active = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => handleNavigate(item.id)}
                  className={`flex flex-col items-center gap-0.5 px-2.5 py-1 rounded-xl text-[10px] font-semibold transition relative ${
                    active ? "text-pink-400 bg-pink-500/10" : "text-slate-400"
                  }`}
                >
                  <span className="text-sm">{item.icon}</span>
                  <span>{item.label}</span>
                  {item.badge && (
                    <span className="absolute top-0.5 right-1 bg-pink-600 text-white text-[9px] font-bold px-1 rounded-full">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        )}
      </header>

      {/* Floating Nudge Toast */}
      {nudgeBanner && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 bg-gradient-to-r from-pink-600 to-rose-500 text-white text-xs sm:text-sm font-bold px-5 py-2.5 rounded-full shadow-2xl animate-bounce">
          {nudgeBanner}
        </div>
      )}

      {/* Invite Declined / Offline Notice Toast */}
      {inviteNotice && (
        <div className="fixed top-20 left-1/2 -translate-x-1/2 z-50 bg-slate-800 border border-amber-500/50 text-amber-200 text-xs sm:text-sm font-medium px-5 py-3 rounded-2xl shadow-2xl flex items-center gap-3">
          <span>{inviteNotice}</span>
          <button
            onClick={() => setInviteNotice(null)}
            className="text-slate-400 hover:text-white text-xs font-bold cursor-pointer"
          >
            ✕
          </button>
        </div>
      )}

      {/* INCOMING GAME INVITE POP-UP MODAL */}
      {isPaired && incomingInvite && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-slate-900 border border-pink-500/50 rounded-3xl p-6 shadow-2xl text-center space-y-5">
            <div className="w-12 h-12 rounded-2xl bg-pink-500/20 border border-pink-500/40 text-pink-400 flex items-center justify-center mx-auto text-xl">
              🎮
            </div>
            <div className="space-y-1.5">
              <span className="text-[11px] uppercase tracking-widest text-pink-400 font-bold">
                Game Invitation
              </span>
              <h2 className="text-xl font-bold text-slate-100">
                {incomingInvite.fromName} is inviting you to play{" "}
                <span className="text-pink-400">{incomingInvite.gameTitle}</span>!
              </h2>
              <p className="text-xs text-slate-400">Would you like to join them now?</p>
            </div>

            <div className="flex gap-3 pt-1">
              <button
                onClick={() => handleRespondInvite(false)}
                className="flex-1 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 font-semibold text-sm transition cursor-pointer"
              >
                Not Now
              </button>
              <button
                onClick={() => handleRespondInvite(true)}
                className="flex-1 py-3 rounded-xl bg-pink-600 hover:bg-pink-500 text-white font-semibold text-sm transition cursor-pointer shadow-lg shadow-pink-600/25"
              >
                Join Game
              </button>
            </div>
          </div>
        </div>
      )}

      {/* OUTGOING GAME INVITE WAITING MODAL */}
      {isPaired && outgoingInvite && (
        <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-slate-900 border border-slate-700 rounded-3xl p-6 shadow-2xl text-center space-y-5">
            <div className="w-12 h-12 rounded-2xl bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 flex items-center justify-center mx-auto text-xl animate-pulse">
              ⏳
            </div>
            <div className="space-y-1.5">
              <span className="text-[11px] uppercase tracking-widest text-indigo-400 font-bold">
                Invite Sent
              </span>
              <h2 className="text-lg font-bold text-slate-100">
                Waiting for {outgoingInvite.partnerName}...
              </h2>
              <p className="text-xs text-slate-400">
                Asked {outgoingInvite.partnerName} to join{" "}
                <span className="text-slate-200 font-semibold">{outgoingInvite.gameTitle}</span>.
              </p>
            </div>

            <button
              onClick={handleCancelInvite}
              className="w-full py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 font-semibold text-xs transition cursor-pointer"
            >
              Cancel Invite
            </button>
          </div>
        </div>
      )}

      {/* BODY: COLLAPSIBLE LEFT SIDEBAR + DEDICATED PAGE WORKSPACE */}
      <div className="flex-1 flex relative">
        {isPaired && (
          <aside
            onMouseEnter={() => setSidebarExpanded(true)}
            onMouseLeave={() => setSidebarExpanded(false)}
            className={`hidden md:flex flex-col justify-between fixed top-16 bottom-0 left-0 z-30 bg-slate-900/95 backdrop-blur-md border-r border-slate-800/90 transition-all duration-300 ease-in-out select-none ${
              sidebarExpanded ? "w-56" : "w-16"
            }`}
          >
            <div className="p-2.5 space-y-1.5 pt-4">
              {NAV_ITEMS.map((item) => {
                const isActive = activeNav === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavigate(item.id)}
                    className={`w-full flex items-center gap-3.5 px-3 py-3 rounded-2xl transition cursor-pointer relative overflow-hidden ${
                      isActive
                        ? "bg-pink-600/20 border border-pink-500/40 text-pink-200 shadow-sm"
                        : "text-slate-400 hover:bg-slate-800/80 hover:text-slate-100 border border-transparent"
                    }`}
                  >
                    <span className="text-lg shrink-0 w-5 text-center">{item.icon}</span>
                    <span
                      className={`text-xs font-bold whitespace-nowrap transition-opacity duration-200 ${
                        sidebarExpanded ? "opacity-100" : "opacity-0 pointer-events-none"
                      }`}
                    >
                      {item.label}
                    </span>
                    {item.badge && (
                      <span
                        className={`bg-pink-600 text-white text-[10px] font-bold px-1.5 py-0.5 rounded-full ${
                          sidebarExpanded ? "ml-auto" : "absolute top-1.5 right-1.5"
                        }`}
                      >
                        {item.badge}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>

            <div className="p-3 border-t border-slate-800/80 overflow-hidden">
              <div className="flex items-center gap-3 px-1.5 py-1">
                <span
                  className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                    partnerOnline ? "bg-emerald-400" : "bg-slate-500"
                  }`}
                />
                <div
                  className={`text-[11px] whitespace-nowrap transition-opacity duration-200 ${
                    sidebarExpanded ? "opacity-100" : "opacity-0"
                  }`}
                >
                  <div className="font-semibold text-slate-200">{partnerName}</div>
                  <div className="text-slate-500">Room {roomCode}</div>
                </div>
              </div>
            </div>
          </aside>
        )}

        <main
          className={`flex-1 w-full mx-auto px-4 sm:px-8 py-8 pb-24 flex flex-col justify-center transition-all duration-300 ${
            isPaired ? "md:pl-24 max-w-6xl" : "max-w-6xl"
          }`}
        >
          {error && (
            <div className="max-w-lg mx-auto w-full mb-6 bg-red-500/10 border border-red-500/40 text-red-300 text-sm rounded-2xl p-3.5 text-center">
              {error}
            </div>
          )}

          {/* LOBBY: WELCOME & PAIRING HOME */}
          {stage === "lobby" && (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 items-center max-w-5xl mx-auto w-full">
              <div className="space-y-5 text-center lg:text-left">
                <span className="inline-block text-xs uppercase tracking-widest text-pink-400 font-semibold bg-pink-500/10 border border-pink-500/30 px-3 py-1 rounded-full">
                  Two-Player Live Experience
                </span>
                <h1 className="text-3xl sm:text-5xl font-extrabold tracking-tight leading-tight">
                  Play, talk &amp; stay in sync — wherever you are.
                </h1>
                <p className="text-slate-400 text-sm sm:text-base max-w-md mx-auto lg:mx-0">
                  Create a persistent two-person space with separate views for Mini-Games, your Multi-Year Anniversary Calendar, Manifestations, and live chat.
                </p>
                <div className="flex flex-wrap justify-center lg:justify-start gap-2 pt-1 text-xs text-slate-300">
                  <span className="bg-slate-900 border border-slate-800 px-3 py-1.5 rounded-lg">
                    4 Live Mini-Games
                  </span>
                  <span className="bg-slate-900 border border-slate-800 px-3 py-1.5 rounded-lg">
                    Multi-Year Calendar
                  </span>
                  <span className="bg-slate-900 border border-slate-800 px-3 py-1.5 rounded-lg">
                    Manifestations
                  </span>
                </div>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-5 max-w-md mx-auto w-full">
                <div>
                  <h2 className="text-lg font-bold">Enter Your Couple Space</h2>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Start a new room or rejoin using your room code &amp; name.
                  </p>
                </div>

                <div>
                  <label className="block text-xs text-slate-400 mb-1.5">Your Name</label>
                  <input
                    type="text"
                    placeholder="e.g. Aarav"
                    value={playerName}
                    onChange={(e) => setPlayerName(e.target.value)}
                    className="w-full rounded-xl bg-slate-800 border border-slate-700 px-4 py-3 text-sm focus:outline-none focus:border-pink-500"
                  />
                </div>

                <button
                  onClick={handleCreateRoom}
                  className="w-full py-3.5 rounded-xl bg-pink-600 hover:bg-pink-500 font-semibold text-sm transition cursor-pointer shadow-lg shadow-pink-600/20"
                >
                  Create Couple Room
                </button>

                <div className="relative flex items-center justify-center">
                  <div className="border-t border-slate-800 w-full" />
                  <span className="bg-slate-900 px-3 text-xs text-slate-500">OR JOIN / REJOIN ROOM</span>
                  <div className="border-t border-slate-800 w-full" />
                </div>

                <div className="flex gap-2">
                  <input
                    type="text"
                    maxLength={6}
                    placeholder="6-LETTER CODE"
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                    className="flex-1 rounded-xl bg-slate-800 border border-slate-700 px-4 py-3 text-sm uppercase tracking-widest focus:outline-none focus:border-pink-500"
                  />
                  <button
                    onClick={handleJoinRoom}
                    className="px-6 py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 font-semibold text-sm transition cursor-pointer"
                  >
                    Join
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* WAITING ROOM */}
          {stage === "waiting" && (
            <div className="max-w-md mx-auto w-full bg-slate-900 border border-slate-800 rounded-3xl p-8 shadow-2xl text-center space-y-6">
              <div className="space-y-1">
                <span className="text-xs uppercase tracking-widest text-pink-400 font-semibold">
                  Room Saved
                </span>
                <h2 className="text-2xl font-bold">Invite Your Partner</h2>
                <p className="text-sm text-slate-400">
                  Share this room code or direct link so they can join your space:
                </p>
              </div>

              <div className="bg-slate-950 border border-slate-800 rounded-2xl py-5 px-6">
                <div className="text-4xl font-mono font-bold tracking-[0.28em] text-pink-400">
                  {roomCode}
                </div>
              </div>

              <button
                onClick={copyInviteLink}
                className="w-full py-3.5 rounded-xl bg-pink-600 hover:bg-pink-500 text-sm font-semibold transition cursor-pointer"
              >
                {copied ? "Invite Link Copied!" : "Copy Direct Invite Link"}
              </button>

              <p className="text-xs text-slate-500 animate-pulse">
                Waiting for partner to connect...
              </p>
            </div>
          )}

          {/* VIEW 1: HOME PAGE */}
          {stage === "hub" && activeNav === "home" && (
            <div className="space-y-7 w-full">
              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-7 flex flex-col sm:flex-row sm:items-center justify-between gap-4 shadow-xl">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs uppercase tracking-wider text-pink-400 font-semibold">
                      Couple Home
                    </span>
                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-full font-medium ${
                        partnerOnline
                          ? "bg-emerald-500/15 text-emerald-300"
                          : "bg-slate-800 text-slate-400"
                      }`}
                    >
                      {partnerName} is {partnerOnline ? "Online" : "Offline"}
                    </span>
                    {partnerMood && (
                      <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-pink-500/15 border border-pink-500/30 text-pink-200 font-medium">
                        {partnerName}: {partnerMood.emoji} {partnerMood.label}
                      </span>
                    )}
                  </div>
                  <h1 className="text-2xl sm:text-3xl font-bold mt-1.5">
                    {players.map((p) => p.name).join(" & ")}
                  </h1>
                  <p className="text-xs sm:text-sm text-slate-400 mt-1">
                    Use the sidebar to jump into Mini-Games, your Anniversary Calendar, or Manifestations.
                  </p>
                </div>

                <div className="flex items-center gap-4 bg-slate-950/80 border border-slate-800 px-5 py-3.5 rounded-2xl shrink-0">
                  <div>
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">Streak</div>
                    <div className="text-xl font-bold text-amber-400">{streak}</div>
                  </div>
                  <div className="h-8 w-px bg-slate-800" />
                  <div>
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">Played</div>
                    <div className="text-xl font-bold text-pink-400">{gamesPlayed}</div>
                  </div>
                  <div className="h-8 w-px bg-slate-800" />
                  <div>
                    <div className="text-[11px] uppercase tracking-wider text-slate-500">Room</div>
                    <div className="text-base font-mono font-bold text-slate-200">{roomCode}</div>
                  </div>
                </div>
              </div>

              <div className="bg-slate-900/85 border border-slate-800 rounded-3xl p-6 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-slate-100">Live Mood Check-In</h2>
                    <p className="text-xs text-slate-400">
                      Tap how you&apos;re feeling right now — updates instantly for {partnerName}.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <div className="bg-slate-950 border border-slate-800 px-3 py-1.5 rounded-xl">
                      <span className="text-slate-400">You: </span>
                      {myMood ? (
                        <span className="font-semibold text-slate-100">
                          {myMood.emoji} {myMood.label}{" "}
                          <span className="text-[10px] text-slate-500">({myMood.updatedAt})</span>
                        </span>
                      ) : (
                        <span className="text-slate-500">Not set</span>
                      )}
                    </div>

                    <div className="bg-slate-950 border border-slate-800 px-3 py-1.5 rounded-xl">
                      <span className="text-slate-400">{partnerName}: </span>
                      {partnerMood ? (
                        <span className="font-semibold text-pink-300">
                          {partnerMood.emoji} {partnerMood.label}{" "}
                          <span className="text-[10px] text-slate-500">({partnerMood.updatedAt})</span>
                        </span>
                      ) : (
                        <span className="text-slate-500">Not set yet</span>
                      )}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                  {MOOD_OPTIONS.map((m) => {
                    const isActive = myMood?.label === m.label;
                    return (
                      <button
                        key={m.label}
                        onClick={() => handleSelectMood(m.emoji, m.label)}
                        className={`py-2.5 px-3 rounded-2xl border text-xs font-semibold flex items-center justify-center gap-2 transition cursor-pointer ${
                          isActive
                            ? "bg-pink-600/20 border-pink-500 text-pink-200 shadow-md shadow-pink-500/10"
                            : "bg-slate-950/70 border-slate-800 hover:border-slate-600 text-slate-300"
                        }`}
                      >
                        <span className="text-base">{m.emoji}</span>
                        <span>{m.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                <button
                  type="button"
                  onClick={() => handleNavigate("games")}
                  className="text-left bg-slate-900/80 hover:bg-slate-900 border border-slate-800 hover:border-pink-500/50 rounded-3xl p-6 transition cursor-pointer space-y-2"
                >
                  <div className="text-2xl">🎮</div>
                  <h3 className="font-bold text-base text-slate-100">Mini-Games &amp; History</h3>
                  <p className="text-xs text-slate-400">
                    4 two-player games + {history.length} saved game memories.
                  </p>
                  <div className="text-xs font-bold text-pink-400 pt-1">Open Games →</div>
                </button>

                <button
                  type="button"
                  onClick={() => handleNavigate("calendar")}
                  className="text-left bg-slate-900/80 hover:bg-slate-900 border border-slate-800 hover:border-amber-500/50 rounded-3xl p-6 transition cursor-pointer space-y-2"
                >
                  <div className="text-2xl">📅</div>
                  <h3 className="font-bold text-base text-slate-100">Anniversary Calendar</h3>
                  <p className="text-xs text-slate-400">
                    {nextUpcoming
                      ? `${nextUpcoming.label} (${
                          nextUpcoming.daysLeft === 0
                            ? "Today!"
                            : `${nextUpcoming.daysLeft} days left`
                        })`
                      : "Add your anniversary & special dates across future years."}
                  </p>
                  <div className="text-xs font-bold text-amber-400 pt-1">Open Calendar →</div>
                </button>

                <button
                  type="button"
                  onClick={() => handleNavigate("manifestations")}
                  className="text-left bg-slate-900/80 hover:bg-slate-900 border border-slate-800 hover:border-emerald-500/50 rounded-3xl p-6 transition cursor-pointer space-y-2"
                >
                  <div className="text-2xl">✨</div>
                  <h3 className="font-bold text-base text-slate-100">Manifestations</h3>
                  <p className="text-xs text-slate-400">
                    {completedBucketCount} of {bucketList.length} shared dreams &amp; dates manifested.
                  </p>
                  <div className="text-xs font-bold text-emerald-400 pt-1">Open Manifestations →</div>
                </button>
              </div>
            </div>
          )}

          {/* VIEW 2: DEDICATED MINI-GAMES PAGE + GAME HISTORY */}
          {stage === "hub" && activeNav === "games" && (
            <div className="space-y-8 w-full">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="text-xs uppercase tracking-widest text-pink-400 font-semibold">
                    Two-Player Arcade
                  </span>
                  <h1 className="text-2xl sm:text-3xl font-bold mt-0.5">Couple&apos;s Mini-Games</h1>
                  <p className="text-xs sm:text-sm text-slate-400 mt-1">
                    Select any game below to send an invitation to {partnerName}.
                  </p>
                </div>
                <div className="bg-slate-900 border border-slate-800 px-4 py-2.5 rounded-2xl text-xs">
                  <span className="text-slate-400">Current Streak: </span>
                  <span className="font-bold text-amber-400">{streak}</span>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                {gameCards.map((snippet) => {
                  const accent = snippet.data.accent || "pink";
                  const isDisabled = !!snippet.data.disabled;
                  const ctaColor =
                    accent === "indigo"
                      ? "text-indigo-400"
                      : accent === "emerald"
                      ? "text-emerald-400"
                      : accent === "amber"
                      ? "text-amber-400"
                      : "text-pink-400";

                  return (
                    <button
                      key={snippet.id}
                      disabled={isDisabled}
                      onClick={() => handleSduiAction(snippet.data.click_action)}
                      className={`flex flex-col justify-between text-left p-6 rounded-3xl border transition min-h-[185px] shadow-lg ${
                        isDisabled
                          ? "border-slate-800 bg-slate-900/40 opacity-50 cursor-not-allowed"
                          : `${accentStyles[accent]} cursor-pointer hover:-translate-y-0.5`
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between mb-3.5">
                          <span
                            className={`text-[10px] font-bold px-3 py-1 rounded-full tracking-wider ${
                              isDisabled ? "bg-slate-800 text-slate-400" : badgeStyles[accent]
                            }`}
                          >
                            {snippet.data.badge}
                          </span>
                        </div>
                        <h3 className="font-bold text-xl text-slate-100">{snippet.data.title}</h3>
                        <p className="text-xs sm:text-sm text-slate-400 mt-2 leading-relaxed">
                          {snippet.data.description}
                        </p>
                      </div>

                      {!isDisabled && (
                        <div className={`pt-4 text-xs font-bold uppercase tracking-wider ${ctaColor}`}>
                          Invite {partnerName} →
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="bg-slate-900/80 border border-slate-800 rounded-3xl p-6 space-y-4">
                <div className="flex items-center justify-between">
                  <div>
                    <h2 className="text-base font-bold text-slate-100">Game History &amp; Score Log</h2>
                    <p className="text-xs text-slate-400">
                      Your past matches and compatibility scores stored in SQLite.
                    </p>
                  </div>
                  <span className="text-xs font-mono text-slate-400">
                    {gamesPlayed} total played
                  </span>
                </div>

                {history.length === 0 ? (
                  <p className="text-xs text-slate-500 py-6 text-center bg-slate-950/50 rounded-2xl border border-slate-800/60">
                    No games completed yet. Invite {partnerName} above to record your first match!
                  </p>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {history.map((item) => (
                      <div
                        key={item.id}
                        className="bg-slate-950/90 border border-slate-800 rounded-2xl p-4 space-y-1"
                      >
                        <div className="flex items-center justify-between text-[11px]">
                          <span className="font-bold text-pink-400">{item.game_title}</span>
                          <span className="text-slate-500">{item.played_at}</span>
                        </div>
                        <div className="text-xs text-slate-200 font-medium">{item.summary}</div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* VIEW 3: FULL INTERACTIVE MULTI-YEAR CALENDAR PAGE */}
          {stage === "hub" && activeNav === "calendar" && (
            <div className="space-y-6 w-full">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <span className="text-xs uppercase tracking-widest text-amber-400 font-semibold">
                    Anniversaries &amp; Milestones
                  </span>
                  <h1 className="text-2xl sm:text-3xl font-bold mt-0.5">Couple Calendar</h1>
                  <p className="text-xs sm:text-sm text-slate-400 mt-1">
                    Click any date to schedule a memory or recurring yearly anniversary across future years.
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={handleJumpToday}
                    className="px-3.5 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs font-semibold transition cursor-pointer"
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => setCalYear((y) => y - 1)}
                    className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-bold transition cursor-pointer"
                    title="Previous Year"
                  >
                    « {calYear - 1}
                  </button>
                  <button
                    type="button"
                    onClick={() => setCalYear((y) => y + 1)}
                    className="px-3 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 border border-slate-800 text-xs font-bold transition cursor-pointer"
                    title="Next Year"
                  >
                    {calYear + 1} »
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                <div className="lg:col-span-2 bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xl space-y-5">
                  <div className="flex items-center justify-between">
                    <button
                      type="button"
                      onClick={handlePrevMonth}
                      className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold transition cursor-pointer"
                    >
                      ← Prev
                    </button>
                    <h2 className="text-lg sm:text-xl font-extrabold text-slate-100">
                      {MONTH_NAMES[calMonth]} {calYear}
                    </h2>
                    <button
                      type="button"
                      onClick={handleNextMonth}
                      className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-bold transition cursor-pointer"
                    >
                      Next →
                    </button>
                  </div>

                  <div className="grid grid-cols-7 gap-1.5 text-center text-[11px] font-bold uppercase tracking-wider text-slate-500">
                    {WEEKDAYS.map((wd) => (
                      <div key={wd} className="py-1">
                        {wd}
                      </div>
                    ))}
                  </div>

                  <div className="grid grid-cols-7 gap-1.5">
                    {Array.from({ length: firstDayOfWeek }).map((_, idx) => (
                      <div key={`empty-${idx}`} className="h-20 sm:h-24 rounded-2xl bg-slate-950/30" />
                    ))}

                    {Array.from({ length: daysInMonth }).map((_, idx) => {
                      const dayNum = idx + 1;
                      const dayEvents = monthOccurrences.filter((o) => o.day === dayNum);
                      const isSelected = selectedDay === dayNum;
                      const isToday =
                        dayNum === todayParts.day &&
                        calMonth === todayParts.month &&
                        calYear === todayParts.year;

                      return (
                        <button
                          key={dayNum}
                          type="button"
                          onClick={() => handleSelectCalendarDay(dayNum)}
                          className={`h-20 sm:h-24 rounded-2xl border p-2 text-left flex flex-col justify-between transition cursor-pointer overflow-hidden ${
                            isSelected
                              ? "bg-pink-600/15 border-pink-500 shadow-md shadow-pink-500/10"
                              : dayEvents.length > 0
                              ? "bg-slate-950 border-amber-500/40 hover:border-amber-400"
                              : "bg-slate-950/70 border-slate-800/80 hover:border-slate-700"
                          }`}
                        >
                          <div className="flex items-center justify-between w-full">
                            <span
                              className={`text-xs font-bold px-1.5 py-0.5 rounded-lg ${
                                isToday
                                  ? "bg-pink-600 text-white"
                                  : isSelected
                                  ? "text-pink-300"
                                  : "text-slate-300"
                              }`}
                            >
                              {dayNum}
                            </span>
                            {dayEvents.length > 0 && <span className="text-[11px]">♥</span>}
                          </div>

                          <div className="space-y-1 w-full">
                            {dayEvents.slice(0, 2).map((ev, eIdx) => (
                              <div
                                key={`${ev.milestoneId}-${eIdx}`}
                                className="text-[10px] leading-tight font-semibold px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-200 truncate"
                              >
                                {ev.repeatYearly && ev.yearNumber > 0
                                  ? `${getOrdinal(ev.yearNumber)} Yr ${ev.title}`
                                  : ev.title}
                              </div>
                            ))}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="space-y-5">
                  <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 space-y-3">
                    <div className="text-xs uppercase tracking-wider text-pink-400 font-bold">
                      Selected Date
                    </div>
                    <h3 className="text-lg font-bold text-slate-100">
                      {selectedDay} {MONTH_NAMES[calMonth]} {calYear}
                    </h3>

                    {selectedDayOccurrences.length === 0 ? (
                      <p className="text-xs text-slate-500 bg-slate-950/70 border border-slate-800/80 rounded-2xl p-3.5">
                        No special events on this date yet. Add one below!
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {selectedDayOccurrences.map((occ) => (
                          <div
                            key={`${occ.milestoneId}-${occ.year}`}
                            className="bg-gradient-to-r from-pink-500/15 to-amber-500/10 border border-pink-500/30 rounded-2xl p-3.5 flex items-start justify-between gap-2"
                          >
                            <div>
                              <div className="text-xs font-bold text-amber-300">
                                {occ.displayLabel}
                              </div>
                              <div className="text-[10px] text-slate-400 mt-1">
                                {occ.repeatYearly ? "Repeats every year" : "One-time event"} · Added by{" "}
                                {occ.addedBy}
                              </div>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleDeleteMilestone(occ.milestoneId)}
                              title="Delete date"
                              className="text-slate-400 hover:text-red-400 text-xs px-1 cursor-pointer"
                            >
                              ✕
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 space-y-3.5">
                    <h3 className="text-sm font-bold text-slate-100">Add Anniversary or Date</h3>

                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">Event Name</label>
                      <input
                        type="text"
                        placeholder="e.g. Anniversary / First Kiss"
                        value={milestoneTitle}
                        onChange={(e) => setMilestoneTitle(e.target.value)}
                        className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-xs focus:outline-none focus:border-pink-500"
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] text-slate-400 mb-1">
                        Original / Target Date
                      </label>
                      <input
                        type="date"
                        value={milestoneDate}
                        onChange={(e) => setMilestoneDate(e.target.value)}
                        className="w-full rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2.5 text-xs text-slate-200 focus:outline-none focus:border-pink-500"
                      />
                    </div>

                    <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer pt-0.5">
                      <input
                        type="checkbox"
                        checked={milestoneRepeatYearly}
                        onChange={(e) => setMilestoneRepeatYearly(e.target.checked)}
                        className="rounded accent-pink-600 w-4 h-4"
                      />
                      <span>Repeat yearly (auto-calculates 1st, 2nd, 3rd year...)</span>
                    </label>

                    <button
                      type="button"
                      onClick={handleAddMilestone}
                      disabled={!milestoneTitle.trim() || !milestoneDate}
                      className="w-full py-3 rounded-xl bg-pink-600 hover:bg-pink-500 disabled:opacity-40 text-xs font-bold transition cursor-pointer"
                    >
                      Save to Couple Calendar
                    </button>
                  </div>

                  {milestones.length > 0 && (
                    <div className="bg-slate-900/70 border border-slate-800 rounded-3xl p-5 space-y-2.5">
                      <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
                        All Saved Dates ({milestones.length})
                      </h3>
                      <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                        {milestones.map((ms) => (
                          <div
                            key={ms.id}
                            className="flex items-center justify-between bg-slate-950 border border-slate-800 px-3 py-2 rounded-xl text-xs"
                          >
                            <div className="truncate pr-2">
                              <span className="font-semibold text-slate-200">{ms.title}</span>
                              <span className="text-slate-500 ml-2 text-[11px]">{ms.targetDate}</span>
                            </div>
                            <button
                              type="button"
                              onClick={() => handleDeleteMilestone(ms.id)}
                              className="text-slate-500 hover:text-red-400 text-xs cursor-pointer"
                            >
                              ✕
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* VIEW 4: DEDICATED MANIFESTATIONS PAGE */}
          {stage === "hub" && activeNav === "manifestations" && (
            <div className="space-y-6 w-full max-w-4xl mx-auto">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <span className="text-xs uppercase tracking-widest text-emerald-400 font-semibold">
                    Shared Dreams &amp; Goals
                  </span>
                  <h1 className="text-2xl sm:text-3xl font-bold mt-0.5">Our Manifestations</h1>
                  <p className="text-xs sm:text-sm text-slate-400 mt-1">
                    Write down future trips, date nights, and relationship goals to manifest together.
                  </p>
                </div>

                <div className="bg-slate-900 border border-slate-800 px-4 py-2.5 rounded-2xl text-xs font-bold text-emerald-300">
                  {completedBucketCount} / {bucketList.length} Manifested ✨
                </div>
              </div>

              <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xl">
                <div className="flex flex-col sm:flex-row gap-2.5">
                  <select
                    value={bucketCategory}
                    onChange={(e) => setBucketCategory(e.target.value)}
                    className="rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-3 text-xs text-slate-200 focus:outline-none focus:border-pink-500"
                  >
                    {MANIFESTATION_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                  <input
                    type="text"
                    placeholder="e.g. Northern Lights trip together / Midnight beach walk..."
                    value={bucketTitle}
                    onChange={(e) => setBucketTitle(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && handleAddBucketItem()}
                    className="flex-1 rounded-xl bg-slate-950 border border-slate-700 px-4 py-3 text-xs focus:outline-none focus:border-pink-500"
                  />
                  <button
                    onClick={handleAddBucketItem}
                    disabled={!bucketTitle.trim()}
                    className="px-5 py-3 rounded-xl bg-pink-600 hover:bg-pink-500 disabled:opacity-40 text-xs font-bold transition cursor-pointer shrink-0"
                  >
                    + Add Manifestation
                  </button>
                </div>

                <div className="flex flex-wrap gap-2">
                  {["All", ...MANIFESTATION_CATEGORIES].map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setManifestFilter(cat)}
                      className={`px-3 py-1 rounded-full text-xs font-semibold transition cursor-pointer ${
                        manifestFilter === cat
                          ? "bg-pink-600 text-white"
                          : "bg-slate-950 text-slate-400 hover:text-slate-200 border border-slate-800"
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              {filteredManifestations.length === 0 ? (
                <div className="bg-slate-900/60 border border-slate-800 rounded-3xl p-10 text-center text-xs text-slate-500">
                  No manifestations in this category yet. Add your first shared dream above!
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  {filteredManifestations.map((item) => (
                    <div
                      key={item.id}
                      className={`flex items-center justify-between gap-3 p-4 rounded-2xl border transition ${
                        item.completed
                          ? "bg-slate-900/40 border-slate-800/60 opacity-65"
                          : "bg-slate-900 border-slate-800 shadow-md"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleToggleBucketItem(item.id)}
                        className="flex items-center gap-3.5 text-left flex-1 min-w-0 cursor-pointer"
                      >
                        <span
                          className={`w-6 h-6 rounded-xl border flex items-center justify-center text-xs shrink-0 transition ${
                            item.completed
                              ? "bg-emerald-500 border-emerald-400 text-slate-950 font-bold"
                              : "border-slate-600 hover:border-pink-400"
                          }`}
                        >
                          {item.completed ? "✓" : ""}
                        </span>
                        <div className="min-w-0">
                          <div
                            className={`text-sm font-semibold truncate ${
                              item.completed ? "line-through text-slate-400" : "text-slate-100"
                            }`}
                          >
                            {item.title}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            <span className="text-pink-400 font-semibold">{item.category}</span> ·
                            Added by {item.addedBy} ({item.createdAt})
                          </div>
                        </div>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleDeleteBucketItem(item.id)}
                        title="Remove manifestation"
                        className="text-slate-500 hover:text-red-400 text-xs px-2 py-1 cursor-pointer shrink-0"
                      >
                        ✕
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* VIEW 5: FULL-PAGE DEDICATED MESSAGES VIEW */}
          {stage === "hub" && activeNav === "chat" && (
            <div className="max-w-3xl mx-auto w-full bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl overflow-hidden flex flex-col h-[70vh]">
              <div className="px-6 py-4 bg-slate-800/80 border-b border-slate-700/80 flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <span
                    className={`w-2.5 h-2.5 rounded-full ${
                      partnerOnline ? "bg-emerald-400" : "bg-slate-500"
                    }`}
                  />
                  <div>
                    <h2 className="font-bold text-base text-slate-100">
                      Private Chat with {partnerName}
                    </h2>
                    <p className="text-[11px] text-slate-400">
                      {partnerTypingName
                        ? `${partnerTypingName} is typing...`
                        : partnerOnline
                        ? "Online · Saved in SQLite"
                        : "Offline · Messages will be waiting"}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={handleSendNudge}
                  className="px-3.5 py-1.5 rounded-full bg-rose-500/20 hover:bg-rose-500/30 border border-rose-500/40 text-rose-300 text-xs font-semibold transition cursor-pointer"
                >
                  {nudgeSent ? "Nudge Sent!" : "♥ Send Nudge"}
                </button>
              </div>

              <div className="flex-1 overflow-y-auto p-5 space-y-3 bg-slate-950/70">
                {messages.length === 0 ? (
                  <p className="text-xs text-slate-500 text-center py-24">
                    No messages yet. Start your private conversation with {partnerName}!
                  </p>
                ) : (
                  messages.map((msg) => {
                    const isMe =
                      msg.senderName.toLowerCase() === playerName.trim().toLowerCase();
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isMe ? "items-end" : "items-start"}`}
                      >
                        <div
                          className={`max-w-[75%] px-4 py-2.5 rounded-2xl text-sm leading-relaxed ${
                            isMe
                              ? "bg-pink-600 text-white rounded-br-sm"
                              : "bg-slate-800 text-slate-100 rounded-bl-sm"
                          }`}
                        >
                          <div className="break-words">{msg.text}</div>
                        </div>
                        <span className="text-[10px] text-slate-500 mt-1 px-1">
                          {isMe ? "You" : msg.senderName} · {msg.timestamp}
                        </span>
                      </div>
                    );
                  })
                )}
                <div ref={fullChatEndRef} />
              </div>

              <div className="p-4 bg-slate-900 border-t border-slate-800 flex gap-2.5">
                <input
                  type="text"
                  placeholder={`Message ${partnerName}...`}
                  value={chatInput}
                  onChange={(e) => handleChatInputChange(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && handleSendMessage()}
                  className="flex-1 rounded-2xl bg-slate-800 border border-slate-700 px-4 py-3 text-sm focus:outline-none focus:border-pink-500"
                />
                <button
                  onClick={handleSendMessage}
                  disabled={!chatInput.trim()}
                  className="px-6 py-3 rounded-2xl bg-pink-600 hover:bg-pink-500 disabled:opacity-40 text-sm font-bold transition cursor-pointer"
                >
                  Send
                </button>
              </div>
            </div>
          )}

          {/* ACTIVE GAME ARENA */}
          {stage === "playing" && (question || (activeGame === "connect_four" && boardState)) && (
            <div className="max-w-3xl mx-auto w-full bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-950/80 border border-slate-800 px-4 py-3 rounded-2xl text-xs">
                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={handleReturnToHub}
                    className="text-slate-400 hover:text-white font-bold cursor-pointer"
                  >
                    ← Back
                  </button>
                  <span className="text-slate-700">|</span>
                  <span className="font-bold text-slate-100 text-sm">{currentGameTitle}</span>
                  <span className="text-slate-600">•</span>
                  {activeGame === "connect_four" && boardState ? (
                    <span className="text-slate-400">Move #{boardState.moveCount + 1}</span>
                  ) : (
                    <span className="text-slate-400">
                      {activeGame === "daily_questions" ? "Prompt" : "Round"} {roundInfo.roundNumber}{" "}
                      of {roundInfo.totalRounds}
                    </span>
                  )}
                </div>

                {activeGame === "this_or_that" && (
                  <span className="text-pink-400 font-bold text-sm">Sync Score: {syncScore}</span>
                )}
                {activeGame === "daily_questions" && (
                  <span className="text-indigo-400 font-bold text-sm">Secret Reveal</span>
                )}
                {activeGame === "sync_or_sink" && (
                  <span className="text-emerald-400 font-bold text-sm">
                    {playerScores.map((s) => `${s.name}: ${s.score}`).join("  |  ")}
                  </span>
                )}
                {activeGame === "connect_four" && boardState && (
                  <div className="flex items-center gap-3">
                    {players.map((p) => {
                      const color = boardState.colors[p.name];
                      return (
                        <span
                          key={p.name}
                          className="flex items-center gap-1.5 font-semibold text-slate-200"
                        >
                          <span
                            className={`w-3 h-3 rounded-full inline-block ${
                              color === "pink" ? "bg-pink-500" : "bg-amber-400"
                            }`}
                          />
                          {p.name}
                        </span>
                      );
                    })}
                  </div>
                )}
              </div>

              {activeGame === "connect_four" && boardState && (
                <div className="space-y-5">
                  <div className="text-center space-y-1">
                    {boardState.winner ? (
                      <div className="space-y-1">
                        <span className="text-xs uppercase tracking-widest text-amber-400 font-bold">
                          4 in a Row!
                        </span>
                        <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-100">
                          {boardState.winner.toLowerCase() === playerName.trim().toLowerCase()
                            ? "You Won the Duel!"
                            : `${boardState.winner} Won the Duel!`}
                        </h2>
                      </div>
                    ) : boardState.isDraw ? (
                      <h2 className="text-2xl font-extrabold text-slate-200">
                        Board Full — It&apos;s a Draw!
                      </h2>
                    ) : (
                      <div className="inline-flex items-center gap-2.5 bg-slate-950 border border-slate-800 px-4 py-2 rounded-full">
                        <span
                          className={`w-3 h-3 rounded-full ${
                            boardState.colors[boardState.currentTurn] === "pink"
                              ? "bg-pink-500 animate-pulse"
                              : "bg-amber-400 animate-pulse"
                          }`}
                        />
                        <span className="text-sm font-bold text-slate-100">
                          {isMyBoardTurn
                            ? "Your Turn — Tap any column to drop a disc"
                            : `Waiting for ${boardState.currentTurn}'s move...`}
                        </span>
                      </div>
                    )}
                  </div>

                  <div className="max-w-md mx-auto bg-slate-950 border-2 border-slate-800 p-3 sm:p-4 rounded-3xl shadow-inner">
                    <div className="grid grid-cols-7 gap-2 mb-2">
                      {[0, 1, 2, 3, 4, 5, 6].map((col) => {
                        const isColFull = boardState.board[0][col] !== null;
                        const canDrop = isMyBoardTurn && !isColFull;
                        return (
                          <button
                            key={`drop-${col}`}
                            disabled={!canDrop}
                            onMouseEnter={() => setHoveredCol(col)}
                            onMouseLeave={() => setHoveredCol(null)}
                            onClick={() => handleDropDisc(col)}
                            className={`h-7 rounded-lg text-xs font-bold flex items-center justify-center transition ${
                              canDrop
                                ? "bg-slate-800/80 hover:bg-slate-700 text-slate-300 cursor-pointer"
                                : "bg-transparent text-slate-700 cursor-default"
                            }`}
                          >
                            {canDrop ? "▼" : "·"}
                          </button>
                        );
                      })}
                    </div>

                    <div className="grid grid-rows-6 gap-2">
                      {boardState.board.map((rowArr, r) => (
                        <div key={`row-${r}`} className="grid grid-cols-7 gap-2">
                          {rowArr.map((cellOwner, c) => {
                            const discColor = cellOwner ? boardState.colors[cellOwner] : null;
                            const isWinCell = boardState.winningCells.some(
                              ([wr, wc]) => wr === r && wc === c
                            );
                            const isColFull = boardState.board[0][c] !== null;
                            const canDrop = isMyBoardTurn && !isColFull;

                            return (
                              <button
                                key={`cell-${r}-${c}`}
                                type="button"
                                disabled={!canDrop}
                                onMouseEnter={() => setHoveredCol(c)}
                                onMouseLeave={() => setHoveredCol(null)}
                                onClick={() => handleDropDisc(c)}
                                className={`aspect-square rounded-full border transition-all duration-200 flex items-center justify-center ${
                                  discColor === "pink"
                                    ? "bg-pink-500 border-pink-300 shadow-lg shadow-pink-500/30"
                                    : discColor === "amber"
                                    ? "bg-amber-400 border-amber-200 shadow-lg shadow-amber-400/30"
                                    : hoveredCol === c && canDrop
                                    ? "bg-slate-800 border-slate-600 cursor-pointer"
                                    : "bg-slate-900 border-slate-800/90"
                                } ${isWinCell ? "ring-4 ring-white scale-105 animate-pulse" : ""} ${
                                  canDrop ? "cursor-pointer" : "cursor-default"
                                }`}
                              />
                            );
                          })}
                        </div>
                      ))}
                    </div>
                  </div>

                  {(boardState.winner || boardState.isDraw) && (
                    <div className="max-w-md mx-auto pt-2 space-y-2.5">
                      <button
                        onClick={() =>
                          handleSduiAction({ type: "launch_game", game_id: "connect_four" })
                        }
                        className="w-full py-3.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-sm transition cursor-pointer"
                      >
                        Invite {partnerName} for Rematch
                      </button>
                      <button
                        onClick={handleReturnToHub}
                        className="w-full py-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 font-semibold text-sm transition cursor-pointer"
                      >
                        Back to Mini-Games
                      </button>
                    </div>
                  )}
                </div>
              )}

              {activeGame !== "connect_four" && question && (
                <div className="text-center py-2 space-y-1">
                  <p className="text-xs uppercase tracking-widest text-slate-500">
                    {players.map((p) => p.name).join(" & ")}
                  </p>
                  <h2 className="text-xl sm:text-2xl font-bold leading-snug">{question.prompt}</h2>
                </div>
              )}

              {activeGame === "this_or_that" && question?.optionA && question?.optionB && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {[question.optionA, question.optionB].map((option) => {
                    const isSelected = myChoice === option;
                    return (
                      <button
                        key={option}
                        disabled={!!myChoice}
                        onClick={() => handlePick(option)}
                        className={`p-6 rounded-2xl border text-center font-semibold text-base transition cursor-pointer min-h-[110px] flex items-center justify-center ${
                          isSelected
                            ? "bg-pink-600/20 border-pink-500 text-pink-200 shadow-lg shadow-pink-500/10"
                            : "bg-slate-800/70 border-slate-700 hover:border-slate-500 disabled:opacity-60"
                        }`}
                      >
                        {option}
                      </button>
                    );
                  })}
                </div>
              )}

              {activeGame === "daily_questions" && !roundResult && (
                <div className="space-y-4 max-w-xl mx-auto">
                  <textarea
                    rows={4}
                    disabled={!!myChoice}
                    placeholder="Write your honest answer here..."
                    value={typedAnswer}
                    onChange={(e) => setTypedAnswer(e.target.value)}
                    className="w-full rounded-2xl bg-slate-950 border border-slate-700 p-4 text-sm focus:outline-none focus:border-indigo-500 disabled:opacity-60 resize-none"
                  />
                  {!myChoice && (
                    <button
                      onClick={handleSubmitTypedAnswer}
                      disabled={!typedAnswer.trim()}
                      className="w-full py-3.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 font-semibold text-sm transition cursor-pointer"
                    >
                      Lock In Answer
                    </button>
                  )}
                </div>
              )}

              {activeGame === "sync_or_sink" && question?.options && !roundResult && (
                <div className="space-y-5">
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                    <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-4 space-y-2.5">
                      <div className="text-xs font-bold text-emerald-400 uppercase tracking-wider">
                        1. Your Own Answer
                      </div>
                      <div className="space-y-2">
                        {question.options.map((opt) => {
                          const selected = selfChoice === opt;
                          return (
                            <button
                              key={`self-${opt}`}
                              disabled={!!myChoice}
                              onClick={() => setSelfChoice(opt)}
                              className={`w-full px-3.5 py-2.5 rounded-xl border text-left text-xs font-medium transition cursor-pointer ${
                                selected
                                  ? "bg-emerald-600/25 border-emerald-400 text-emerald-100"
                                  : "bg-slate-900 border-slate-800 hover:border-slate-600 disabled:opacity-60"
                              }`}
                            >
                              {opt}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="bg-slate-950/60 border border-slate-800 rounded-2xl p-4 space-y-2.5">
                      <div className="text-xs font-bold text-amber-400 uppercase tracking-wider">
                        2. Guess {partnerName}&apos;s Answer
                      </div>
                      <div className="space-y-2">
                        {question.options.map((opt) => {
                          const selected = guessChoice === opt;
                          return (
                            <button
                              key={`guess-${opt}`}
                              disabled={!!myChoice}
                              onClick={() => setGuessChoice(opt)}
                              className={`w-full px-3.5 py-2.5 rounded-xl border text-left text-xs font-medium transition cursor-pointer ${
                                selected
                                  ? "bg-amber-500/25 border-amber-400 text-amber-100"
                                  : "bg-slate-900 border-slate-800 hover:border-slate-600 disabled:opacity-60"
                              }`}
                            >
                              {opt}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {!myChoice && (
                    <button
                      onClick={handleLockSyncOrSink}
                      disabled={!selfChoice || !guessChoice}
                      className="w-full py-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 font-semibold text-sm transition cursor-pointer"
                    >
                      Lock In Answer &amp; Guess
                    </button>
                  )}
                </div>
              )}

              {activeGame !== "connect_four" && myChoice && !roundResult && (
                <p className="text-center text-sm text-slate-400 animate-pulse py-2">
                  {partnerAnswered
                    ? "Syncing results..."
                    : `Locked in! Waiting for ${partnerName} to finish...`}
                </p>
              )}

              {activeGame !== "connect_four" && roundResult && (
                <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-5 space-y-4">
                  <div className="text-center font-bold text-lg">
                    {activeGame === "daily_questions" ? (
                      <span className="text-indigo-400">Both Answers Revealed!</span>
                    ) : activeGame === "sync_or_sink" ? (
                      <span className="text-emerald-400">Trivia Reveal!</span>
                    ) : roundResult.matched ? (
                      <span className="text-emerald-400">In Sync! +1 Point</span>
                    ) : (
                      <span className="text-amber-400">Different Vibes!</span>
                    )}
                  </div>

                  {activeGame === "sync_or_sink" && roundResult.triviaDetails ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                      {roundResult.triviaDetails.map((item, idx) => (
                        <div
                          key={idx}
                          className="bg-slate-900 border border-slate-800 p-4 rounded-xl space-y-1.5"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-bold text-sm text-slate-100">{item.name}</span>
                            <span
                              className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold ${
                                item.guessedRight
                                  ? "bg-emerald-500/20 text-emerald-300"
                                  : "bg-rose-500/20 text-rose-300"
                              }`}
                            >
                              {item.guessedRight ? "Guessed Right +1" : "Missed Guess"}
                            </span>
                          </div>
                          <div className="text-slate-300">
                            <span className="text-slate-500">Picked: </span>
                            {item.selfAnswer}
                          </div>
                          <div className="text-slate-300">
                            <span className="text-slate-500">Guessed partner: </span>
                            {item.partnerGuess}
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-sm">
                      {roundResult.answers.map((a, i) => (
                        <div
                          key={i}
                          className="bg-slate-900 border border-slate-800 px-4 py-3 rounded-xl"
                        >
                          <div className="text-xs text-pink-400 font-semibold mb-1">{a.name}</div>
                          <div className="font-medium text-slate-100 whitespace-pre-wrap">
                            {a.choice}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  <button
                    onClick={handleNextRound}
                    className={`w-full py-3 rounded-xl font-semibold text-sm transition cursor-pointer ${
                      activeGame === "daily_questions"
                        ? "bg-indigo-600 hover:bg-indigo-500"
                        : activeGame === "sync_or_sink"
                        ? "bg-emerald-600 hover:bg-emerald-500"
                        : "bg-pink-600 hover:bg-pink-500"
                    }`}
                  >
                    {roundInfo.roundNumber >= roundInfo.totalRounds
                      ? "Finish & View Summary"
                      : activeGame === "daily_questions"
                      ? "Next Prompt"
                      : "Next Question"}
                  </button>
                </div>
              )}
            </div>
          )}

          {/* GAME OVER SUMMARY */}
          {stage === "gameover" && (
            <div className="max-w-md mx-auto w-full bg-slate-900 border border-slate-800 rounded-3xl p-8 shadow-2xl text-center space-y-6">
              {activeGame === "this_or_that" && (
                <>
                  <div className="text-5xl font-extrabold text-pink-400">
                    {Math.round((syncScore / roundInfo.totalRounds) * 100)}%
                  </div>
                  <div>
                    <h2 className="text-xl font-bold">Compatibility Sync Score</h2>
                    <p className="text-sm text-slate-400 mt-1">
                      You matched on {syncScore} out of {roundInfo.totalRounds} questions!
                    </p>
                    <p className="text-xs text-amber-400 font-semibold mt-2">
                      Couple Streak: {streak}
                    </p>
                  </div>
                </>
              )}

              {activeGame === "daily_questions" && (
                <>
                  <div className="text-5xl font-extrabold text-indigo-400">
                    {roundInfo.totalRounds}/{roundInfo.totalRounds}
                  </div>
                  <div>
                    <h2 className="text-xl font-bold">Daily Prompts Complete!</h2>
                    <p className="text-sm text-slate-400 mt-1">
                      You both shared {roundInfo.totalRounds} honest answers together.
                    </p>
                    <p className="text-xs text-amber-400 font-semibold mt-2">
                      Couple Streak: {streak}
                    </p>
                  </div>
                </>
              )}

              {activeGame === "sync_or_sink" && (
                <>
                  <div className="text-5xl font-extrabold text-emerald-400">
                    {syncScore}/{roundInfo.totalRounds * 2}
                  </div>
                  <div>
                    <h2 className="text-xl font-bold">Partner Trivia Score</h2>
                    <div className="mt-4 space-y-2 text-sm">
                      {playerScores.map((p) => (
                        <div
                          key={p.name}
                          className="flex justify-between bg-slate-950 border border-slate-800 px-4 py-2.5 rounded-xl"
                        >
                          <span className="text-slate-300">{p.name}</span>
                          <span className="font-bold text-emerald-400">
                            {p.score} / {roundInfo.totalRounds} right
                          </span>
                        </div>
                      ))}
                    </div>
                    <p className="text-xs text-amber-400 font-semibold mt-3">
                      Couple Streak: {streak}
                    </p>
                  </div>
                </>
              )}

              <div className="space-y-2.5 pt-2">
                <button
                  onClick={handleReturnToHub}
                  className="w-full py-3.5 rounded-xl bg-pink-600 hover:bg-pink-500 font-semibold text-sm transition cursor-pointer"
                >
                  Back to Mini-Games &amp; History
                </button>
                <button
                  onClick={() => handleSduiAction({ type: "launch_game", game_id: activeGame })}
                  className="w-full py-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 font-semibold text-sm transition cursor-pointer"
                >
                  Invite to Play Again
                </button>
              </div>
            </div>
          )}
        </main>
      </div>

      {/* BOTTOM-CENTER PERSISTENT SLIDE-UP MESSAGING BAR */}
      {isPaired && activeNav !== "chat" && (
        <div className="fixed bottom-0 left-1/2 -translate-x-1/2 z-40 w-[94%] max-w-xl bg-slate-900 border border-b-0 border-slate-700/90 rounded-t-2xl shadow-2xl overflow-hidden">
          <div
            onClick={() => setChatOpen((prev) => !prev)}
            className="px-4 py-2.5 bg-slate-800/95 hover:bg-slate-800 flex items-center justify-between cursor-pointer select-none border-b border-slate-700/70"
          >
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="relative flex h-2.5 w-2.5 shrink-0">
                {partnerOnline && (
                  <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-emerald-400 opacity-75" />
                )}
                <span
                  className={`relative inline-flex rounded-full h-2.5 w-2.5 ${
                    partnerOnline ? "bg-emerald-400" : "bg-slate-500"
                  }`}
                />
              </span>
              <span className="font-bold text-xs sm:text-sm text-slate-100 truncate">
                Chat with {partnerName}
              </span>
              {!chatOpen && unreadCount > 0 && (
                <span className="bg-pink-600 text-white text-[10px] font-bold px-2 py-0.5 rounded-full">
                  {unreadCount} new
                </span>
              )}
              {partnerTypingName && !chatOpen && (
                <span className="text-[11px] text-pink-400 animate-pulse truncate">
                  typing...
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleSendNudge();
                }}
                title="Send Thinking of You Nudge"
                className="px-2.5 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 text-rose-300 text-[11px] font-semibold transition cursor-pointer"
              >
                {nudgeSent ? "Sent!" : "♥ Nudge"}
              </button>
              <span className="text-slate-300 text-xs font-bold px-1.5">
                {chatOpen ? "▼" : "▲"}
              </span>
            </div>
          </div>

          <div
            className={`transition-all duration-300 ease-in-out flex flex-col bg-slate-950 ${
              chatOpen ? "h-80 opacity-100" : "h-0 opacity-0 pointer-events-none"
            }`}
          >
            <div className="px-4 py-1.5 bg-slate-900/90 border-b border-slate-800 flex items-center justify-between text-[11px] text-slate-400 shrink-0">
              <span>Room {roomCode} · Live Sync</span>
              {partnerTypingName ? (
                <span className="text-pink-400 font-medium animate-pulse">
                  {partnerTypingName} is typing...
                </span>
              ) : (
                <span className={partnerOnline ? "text-emerald-400/80" : "text-slate-500"}>
                  {partnerOnline ? "Online" : "Offline"}
                </span>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-3.5 space-y-2.5">
              {messages.length === 0 ? (
                <p className="text-xs text-slate-500 text-center py-16">
                  No messages yet. Say hi to {partnerName}!
                </p>
              ) : (
                messages.map((msg) => {
                  const isMe =
                    msg.senderName.toLowerCase() === playerName.trim().toLowerCase();
                  return (
                    <div
                      key={msg.id}
                      className={`flex flex-col ${isMe ? "items-end" : "items-start"}`}
                    >
                      <div
                        className={`max-w-[80%] px-3 py-2 rounded-2xl text-xs leading-relaxed ${
                          isMe
                            ? "bg-pink-600 text-white rounded-br-sm"
                            : "bg-slate-800 text-slate-100 rounded-bl-sm"
                        }`}
                      >
                        <div className="break-words">{msg.text}</div>
                      </div>
                      <span className="text-[10px] text-slate-500 mt-0.5 px-1">
                        {isMe ? "You" : msg.senderName} · {msg.timestamp}
                      </span>
                    </div>
                  );
                })
              )}
              <div ref={dockChatEndRef} />
            </div>

            <div className="p-2.5 bg-slate-900 border-t border-slate-800 flex gap-2 shrink-0">
              <input
                type="text"
                placeholder={`Message ${partnerName}...`}
                value={chatInput}
                onChange={(e) => handleChatInputChange(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleSendMessage()}
                className="flex-1 rounded-xl bg-slate-800 border border-slate-700 px-3.5 py-2 text-xs focus:outline-none focus:border-pink-500"
              />
              <button
                onClick={handleSendMessage}
                disabled={!chatInput.trim()}
                className="px-4 py-2 rounded-xl bg-pink-600 hover:bg-pink-500 disabled:opacity-40 text-xs font-semibold transition cursor-pointer"
              >
                Send
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
