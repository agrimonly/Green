const express = require("express");
const http = require("http");
const fs = require("fs");
const path = require("path");
const { Server } = require("socket.io");
const cors = require("cors");
const { DatabaseSync } = require("node:sqlite");

const allowedOrigins = (process.env.CLIENT_URL || "http://localhost:3000")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);

const corsOptions = {
  origin: (origin, callback) => {
    if (
      !origin ||
      allowedOrigins.includes("*") ||
      allowedOrigins.includes(origin) ||
      origin.endsWith(".vercel.app")
    ) {
      return callback(null, true);
    }
    callback(new Error("Not allowed by CORS"));
  },
  methods: ["GET", "POST"],
};

const app = express();
app.use(cors(corsOptions));
app.use(express.json());

const server = http.createServer(app);
const io = new Server(server, {
  cors: corsOptions,
});

// Initialize SQLite Database (supports persistent cloud volume via DB_PATH)
const dbPath = process.env.DB_PATH || path.join(__dirname, "couples.db");
fs.mkdirSync(path.dirname(dbPath), { recursive: true });
const db = new DatabaseSync(dbPath);

db.exec(`
  CREATE TABLE IF NOT EXISTS rooms (
    code TEXT PRIMARY KEY,
    p1_name TEXT NOT NULL,
    p2_name TEXT,
    streak INTEGER DEFAULT 0,
    games_played INTEGER DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    msg_uid TEXT NOT NULL,
    room_code TEXT NOT NULL,
    sender_name TEXT NOT NULL,
    text TEXT NOT NULL,
    timestamp TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS game_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_code TEXT NOT NULL,
    game_id TEXT NOT NULL,
    game_title TEXT NOT NULL,
    summary TEXT NOT NULL,
    played_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS moods (
    room_code TEXT NOT NULL,
    player_name TEXT NOT NULL,
    emoji TEXT NOT NULL,
    label TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (room_code, player_name)
  );

  CREATE TABLE IF NOT EXISTS bucket_list (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_code TEXT NOT NULL,
    title TEXT NOT NULL,
    category TEXT NOT NULL,
    added_by TEXT NOT NULL,
    completed INTEGER DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS milestones (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    room_code TEXT NOT NULL,
    title TEXT NOT NULL,
    target_date TEXT NOT NULL,
    added_by TEXT NOT NULL,
    repeat_yearly INTEGER DEFAULT 1
  );
`);

try {
  db.exec("ALTER TABLE milestones ADD COLUMN repeat_yearly INTEGER DEFAULT 1;");
} catch {
  // Column already exists
}

const THIS_OR_THAT_QUESTIONS = [
  { id: 1, prompt: "Ideal weekend date?", optionA: "Late-night drive & chai", optionB: "Cozy movie marathon at home" },
  { id: 2, prompt: "Vacation vibe?", optionA: "Mountains & bonfires", optionB: "Beaches & sunsets" },
  { id: 3, prompt: "Food craving at 1 AM?", optionA: "Maggi / Street food", optionB: "Ice cream & dessert" },
  { id: 4, prompt: "Who says sorry first?", optionA: "Me", optionB: "My partner" },
  { id: 5, prompt: "Morning routine?", optionA: "Early bird", optionB: "Snooze button champion" },
];

const DAILY_QUESTIONS = [
  { id: 101, prompt: "What is one small thing your partner did recently that made you smile?" },
  { id: 102, prompt: "If we could teleport anywhere together for 24 hours right now, where would we go?" },
  { id: 103, prompt: "What song or movie always reminds you of us?" },
];

const SYNC_OR_SINK_QUESTIONS = [
  {
    id: 201,
    prompt: "Biggest comfort food after a long, stressful day?",
    options: ["Maggi or spicy street food", "Pizza or burgers", "Ice cream or chocolate", "Hot chai / coffee & snacks"],
  },
  {
    id: 202,
    prompt: "If given a completely free Sunday with zero chores, what wins?",
    options: ["Sleeping in until noon", "Binge-watching a show", "Going out on a spontaneous drive", "Hanging out with friends"],
  },
  {
    id: 203,
    prompt: "Which superpower would be the instant pick?",
    options: ["Teleportation", "Time travel", "Mind reading", "Invisibility"],
  },
  {
    id: 204,
    prompt: "What annoys them the fastest in daily life?",
    options: ["Slow Wi-Fi or dead phone battery", "Being late / waiting on people", "Loud chewing or noise", "Messy rooms or clutter"],
  },
];

const activeRooms = new Map();

function generateCode() {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return code;
}

function getDeck(gameId) {
  if (gameId === "daily_questions") return DAILY_QUESTIONS;
  if (gameId === "sync_or_sink") return SYNC_OR_SINK_QUESTIONS;
  return THIS_OR_THAT_QUESTIONS;
}

function getGameTitle(gameId) {
  if (gameId === "daily_questions") return "Daily Questions";
  if (gameId === "sync_or_sink") return "Sync or Sink";
  if (gameId === "connect_four") return "Connect Four Duel";
  return "This or That";
}

function checkConnectFourWin(board, row, col, player) {
  const directions = [
    [0, 1],
    [1, 0],
    [1, 1],
    [-1, 1],
  ];

  for (const [dr, dc] of directions) {
    const cells = [[row, col]];

    let r = row + dr;
    let c = col + dc;
    while (r >= 0 && r < 6 && c >= 0 && c < 7 && board[r][c] === player) {
      cells.push([r, c]);
      r += dr;
      c += dc;
    }

    r = row - dr;
    c = col - dc;
    while (r >= 0 && r < 6 && c >= 0 && c < 7 && board[r][c] === player) {
      cells.push([r, c]);
      r -= dr;
      c -= dc;
    }

    if (cells.length >= 4) {
      return cells;
    }
  }
  return null;
}

function getRoomMessages(code) {
  const rows = db
    .prepare("SELECT msg_uid, sender_name, text, timestamp FROM messages WHERE room_code = ? ORDER BY id DESC LIMIT 100")
    .all(code);
  return rows.reverse().map((r) => ({
    id: r.msg_uid,
    senderName: r.sender_name,
    text: r.text,
    timestamp: r.timestamp,
  }));
}

function getRoomHistory(code) {
  return db
    .prepare("SELECT id, game_id, game_title, summary, played_at FROM game_history WHERE room_code = ? ORDER BY id DESC LIMIT 12")
    .all(code);
}

function getRoomMoods(code) {
  const rows = db
    .prepare("SELECT player_name, emoji, label, updated_at FROM moods WHERE room_code = ?")
    .all(code);
  const map = {};
  for (const r of rows) {
    map[r.player_name] = {
      emoji: r.emoji,
      label: r.label,
      updatedAt: r.updated_at,
    };
  }
  return map;
}

function getRoomBucketList(code) {
  return db
    .prepare(
      "SELECT id, title, category, added_by, completed, created_at FROM bucket_list WHERE room_code = ? ORDER BY completed ASC, id DESC"
    )
    .all(code)
    .map((r) => ({
      id: r.id,
      title: r.title,
      category: r.category,
      addedBy: r.added_by,
      completed: !!r.completed,
      createdAt: r.created_at,
    }));
}

function getRoomMilestones(code) {
  return db
    .prepare("SELECT id, title, target_date, added_by, repeat_yearly FROM milestones WHERE room_code = ? ORDER BY target_date ASC, id DESC")
    .all(code)
    .map((r) => ({
      id: r.id,
      title: r.title,
      targetDate: r.target_date,
      addedBy: r.added_by,
      repeatYearly: r.repeat_yearly !== 0,
    }));
}

function hydrateRoom(code) {
  if (activeRooms.has(code)) return activeRooms.get(code);

  const row = db.prepare("SELECT * FROM rooms WHERE code = ?").get(code);
  if (!row) return null;

  const players = [{ id: null, name: row.p1_name, online: false }];
  if (row.p2_name) {
    players.push({ id: null, name: row.p2_name, online: false });
  }

  const room = {
    code: row.code,
    players,
    streak: row.streak || 0,
    gamesPlayed: row.games_played || 0,
    pendingInvite: null,
    activeGame: null,
    roundIndex: 0,
    answers: {},
    syncScore: 0,
    playerScores: {},
    boardState: null,
  };

  activeRooms.set(code, room);
  return room;
}

function startGameForRoom(room, gameId) {
  const [p1, p2] = room.players;

  if (gameId === "connect_four") {
    room.activeGame = "connect_four";
    room.boardState = {
      board: Array.from({ length: 6 }, () => Array(7).fill(null)),
      currentTurn: p1.name,
      colors: {
        [p1.name]: "pink",
        [p2.name]: "amber",
      },
      winner: null,
      winningCells: [],
      isDraw: false,
      moveCount: 0,
    };

    return io.to(room.code).emit("game_started", {
      gameId: "connect_four",
      players: room.players,
      boardState: room.boardState,
    });
  }

  if (gameId !== "this_or_that" && gameId !== "daily_questions" && gameId !== "sync_or_sink") {
    return;
  }

  const deck = getDeck(gameId);
  room.activeGame = gameId;
  room.boardState = null;
  room.roundIndex = 0;
  room.answers = {};
  room.syncScore = 0;
  room.playerScores = { [p1.name]: 0, [p2.name]: 0 };

  io.to(room.code).emit("game_started", {
    gameId,
    players: room.players,
    question: deck[0],
    roundNumber: 1,
    totalRounds: deck.length,
    syncScore: 0,
    playerScores: [
      { name: p1.name, score: 0 },
      { name: p2.name, score: 0 },
    ],
  });
}

// Server-Driven UI (SDUI) Home Feed
app.get("/api/home", (req, res) => {
  res.json({
    page_config: {
      theme: "midnight_pink",
    },
    snippets: [
      {
        id: "hub-header",
        type: "section_header_v1",
        data: {
          title: "Couple's Game Hub",
          subtitle: "Tap any game card to send an invite to your partner.",
        },
      },
      {
        id: "game-this-or-that",
        type: "launch_game_card_v1",
        data: {
          game_id: "this_or_that",
          badge: "LIVE · 5 ROUNDS",
          title: "This or That",
          description: "Pick secretly in rapid-fire rounds and see how in sync your vibes are.",
          accent: "pink",
          disabled: false,
          click_action: {
            type: "launch_game",
            game_id: "this_or_that",
          },
        },
      },
      {
        id: "game-daily-questions",
        type: "launch_game_card_v1",
        data: {
          game_id: "daily_questions",
          badge: "LIVE · 3 PROMPTS",
          title: "Daily Questions",
          description: "Write honest answers to fun & deep prompts, then reveal together.",
          accent: "indigo",
          disabled: false,
          click_action: {
            type: "launch_game",
            game_id: "daily_questions",
          },
        },
      },
      {
        id: "game-sync-or-sink",
        type: "launch_game_card_v1",
        data: {
          game_id: "sync_or_sink",
          badge: "LIVE · 4 ROUNDS",
          title: "Sync or Sink",
          description: "Answer for yourself and guess your partner's pick to score points.",
          accent: "emerald",
          disabled: false,
          click_action: {
            type: "launch_game",
            game_id: "sync_or_sink",
          },
        },
      },
      {
        id: "game-connect-four",
        type: "launch_game_card_v1",
        data: {
          game_id: "connect_four",
          badge: "LIVE · 6×7 BOARD DUEL",
          title: "Connect Four Duel",
          description: "Drop discs turn-by-turn on a live board and line up four in a row to win.",
          accent: "amber",
          disabled: false,
          click_action: {
            type: "launch_game",
            game_id: "connect_four",
          },
        },
      },
    ],
  });
});

app.get("/", (req, res) => {
  res.json({ service: "Couples Sync Realtime Server", status: "running" });
});

app.get("/health", (req, res) => {
  const totalRooms = db.prepare("SELECT COUNT(*) as count FROM rooms").get().count;
  res.json({ status: "ok", activeRooms: activeRooms.size, persistedRooms: totalRooms });
});

io.on("connection", (socket) => {
  socket.on("create_room", ({ playerName }) => {
    const cleanName = (playerName || "Player 1").trim();
    let code = generateCode();
    while (db.prepare("SELECT code FROM rooms WHERE code = ?").get(code)) {
      code = generateCode();
    }

    db.prepare(
      "INSERT INTO rooms (code, p1_name, p2_name, streak, games_played, created_at) VALUES (?, ?, NULL, 0, 0, ?)"
    ).run(code, cleanName, new Date().toISOString());

    const room = {
      code,
      players: [{ id: socket.id, name: cleanName, online: true }],
      streak: 0,
      gamesPlayed: 0,
      pendingInvite: null,
      activeGame: null,
      roundIndex: 0,
      answers: {},
      syncScore: 0,
      playerScores: {},
      boardState: null,
    };

    activeRooms.set(code, room);
    socket.join(code);
    socket.emit("room_created", { code, playerName: cleanName });
  });

  socket.on("join_room", ({ code, playerName }) => {
    const cleanCode = (code || "").trim().toUpperCase();
    const cleanName = (playerName || "Player 2").trim();
    const room = hydrateRoom(cleanCode);

    if (!room) {
      return socket.emit("room_error", { message: "Room not found. Check the invite code." });
    }

    const existingIdx = room.players.findIndex(
      (p) => p.name.toLowerCase() === cleanName.toLowerCase()
    );

    if (existingIdx !== -1) {
      room.players[existingIdx].id = socket.id;
      room.players[existingIdx].online = true;
    } else if (room.players.length < 2) {
      db.prepare("UPDATE rooms SET p2_name = ? WHERE code = ?").run(cleanName, cleanCode);
      room.players.push({ id: socket.id, name: cleanName, online: true });
    } else {
      return socket.emit("room_error", { message: "This room is already full." });
    }

    socket.join(cleanCode);

    if (room.players.length < 2) {
      return socket.emit("room_created", { code: cleanCode, playerName: cleanName });
    }

    io.to(cleanCode).emit("room_paired", {
      code: cleanCode,
      players: room.players,
      streak: room.streak,
      gamesPlayed: room.gamesPlayed,
      messages: getRoomMessages(cleanCode),
      history: getRoomHistory(cleanCode),
      moods: getRoomMoods(cleanCode),
      bucketList: getRoomBucketList(cleanCode),
      milestones: getRoomMilestones(cleanCode),
    });
  });

  socket.on("rejoin_room", ({ code, playerName }) => {
    const cleanCode = (code || "").trim().toUpperCase();
    const cleanName = (playerName || "").trim();
    const room = hydrateRoom(cleanCode);

    if (!room || !cleanName) {
      return socket.emit("session_expired");
    }

    const existingIdx = room.players.findIndex(
      (p) => p.name.toLowerCase() === cleanName.toLowerCase()
    );

    if (existingIdx === -1) {
      return socket.emit("session_expired");
    }

    room.players[existingIdx].id = socket.id;
    room.players[existingIdx].online = true;
    socket.join(cleanCode);

    if (room.players.length < 2) {
      return socket.emit("room_created", { code: cleanCode, playerName: cleanName });
    }

    io.to(cleanCode).emit("room_paired", {
      code: cleanCode,
      players: room.players,
      streak: room.streak,
      gamesPlayed: room.gamesPlayed,
      messages: getRoomMessages(cleanCode),
      history: getRoomHistory(cleanCode),
      moods: getRoomMoods(cleanCode),
      bucketList: getRoomBucketList(cleanCode),
      milestones: getRoomMilestones(cleanCode),
    });

    if (
      room.pendingInvite &&
      room.pendingInvite.fromName.toLowerCase() !== cleanName.toLowerCase()
    ) {
      socket.emit("game_invite_received", {
        gameId: room.pendingInvite.gameId,
        gameTitle: room.pendingInvite.gameTitle,
        fromName: room.pendingInvite.fromName,
      });
    }
  });

  socket.on("add_milestone", ({ code, title, targetDate, repeatYearly }) => {
    const room = hydrateRoom(code);
    const cleanTitle = (title || "").trim();
    const cleanDate = (targetDate || "").trim();
    if (!room || !cleanTitle || !cleanDate) return;

    const sender = room.players.find((p) => p.id === socket.id);
    if (!sender) return;

    const repeatFlag = repeatYearly === false ? 0 : 1;
    db.prepare(
      "INSERT INTO milestones (room_code, title, target_date, added_by, repeat_yearly) VALUES (?, ?, ?, ?, ?)"
    ).run(code, cleanTitle, cleanDate, sender.name, repeatFlag);

    io.to(code).emit("milestones_updated", {
      milestones: getRoomMilestones(code),
    });
  });

  socket.on("delete_milestone", ({ code, milestoneId }) => {
    const room = hydrateRoom(code);
    if (!room || typeof milestoneId !== "number") return;

    db.prepare("DELETE FROM milestones WHERE id = ? AND room_code = ?").run(milestoneId, code);

    io.to(code).emit("milestones_updated", {
      milestones: getRoomMilestones(code),
    });
  });

  socket.on("update_mood", ({ code, emoji, label }) => {
    const room = hydrateRoom(code);
    if (!room || !emoji || !label) return;

    const sender = room.players.find((p) => p.id === socket.id);
    if (!sender) return;

    const updatedAt = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    db.prepare(
      `INSERT INTO moods (room_code, player_name, emoji, label, updated_at)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(room_code, player_name) DO UPDATE SET
         emoji = excluded.emoji,
         label = excluded.label,
         updated_at = excluded.updated_at`
    ).run(code, sender.name, emoji, label, updatedAt);

    io.to(code).emit("moods_updated", {
      moods: getRoomMoods(code),
    });
  });

  socket.on("add_bucket_item", ({ code, title, category }) => {
    const room = hydrateRoom(code);
    const cleanTitle = (title || "").trim();
    if (!room || !cleanTitle) return;

    const sender = room.players.find((p) => p.id === socket.id);
    if (!sender) return;

    const cleanCategory = (category || "Date Night").trim();
    const createdAt = new Date().toLocaleDateString([], { month: "short", day: "numeric" });

    db.prepare(
      "INSERT INTO bucket_list (room_code, title, category, added_by, completed, created_at) VALUES (?, ?, ?, ?, 0, ?)"
    ).run(code, cleanTitle, cleanCategory, sender.name, createdAt);

    io.to(code).emit("bucket_list_updated", {
      bucketList: getRoomBucketList(code),
    });
  });

  socket.on("toggle_bucket_item", ({ code, itemId }) => {
    const room = hydrateRoom(code);
    if (!room || typeof itemId !== "number") return;

    db.prepare("UPDATE bucket_list SET completed = 1 - completed WHERE id = ? AND room_code = ?").run(
      itemId,
      code
    );

    io.to(code).emit("bucket_list_updated", {
      bucketList: getRoomBucketList(code),
    });
  });

  socket.on("delete_bucket_item", ({ code, itemId }) => {
    const room = hydrateRoom(code);
    if (!room || typeof itemId !== "number") return;

    db.prepare("DELETE FROM bucket_list WHERE id = ? AND room_code = ?").run(itemId, code);

    io.to(code).emit("bucket_list_updated", {
      bucketList: getRoomBucketList(code),
    });
  });

  socket.on("request_game_invite", ({ code, gameId }) => {
    const room = hydrateRoom(code);
    if (!room || room.players.length < 2) return;

    const sender = room.players.find((p) => p.id === socket.id);
    const partner = room.players.find((p) => p.id !== socket.id);
    if (!sender || !partner) return;

    if (!partner.online || !partner.id) {
      return socket.emit("invite_notice", {
        type: "warning",
        message: `${partner.name} is currently offline. Wait for them to come online to play!`,
      });
    }

    const gameTitle = getGameTitle(gameId);
    room.pendingInvite = {
      gameId,
      gameTitle,
      fromName: sender.name,
      fromSocketId: socket.id,
    };

    socket.emit("game_invite_sent", {
      gameId,
      gameTitle,
      partnerName: partner.name,
    });

    io.to(partner.id).emit("game_invite_received", {
      gameId,
      gameTitle,
      fromName: sender.name,
    });
  });

  socket.on("respond_game_invite", ({ code, accepted }) => {
    const room = hydrateRoom(code);
    if (!room) return;

    const responder = room.players.find((p) => p.id === socket.id);
    const invite = room.pendingInvite;
    room.pendingInvite = null;

    io.to(code).emit("game_invite_cleared");

    if (!invite || !responder) return;

    if (accepted) {
      startGameForRoom(room, invite.gameId);
    } else if (invite.fromSocketId) {
      io.to(invite.fromSocketId).emit("invite_notice", {
        type: "declined",
        message: `${responder.name} chose not to join ${invite.gameTitle} right now.`,
      });
    }
  });

  socket.on("cancel_game_invite", ({ code }) => {
    const room = hydrateRoom(code);
    if (!room) return;
    room.pendingInvite = null;
    io.to(code).emit("game_invite_cleared");
  });

  socket.on("make_board_move", ({ code, col }) => {
    const room = hydrateRoom(code);
    if (!room || room.activeGame !== "connect_four" || !room.boardState) return;

    const bs = room.boardState;
    if (bs.winner || bs.isDraw) return;
    if (typeof col !== "number" || col < 0 || col > 6) return;

    const sender = room.players.find((p) => p.id === socket.id);
    if (!sender || sender.name !== bs.currentTurn) return;

    let targetRow = -1;
    for (let r = 5; r >= 0; r--) {
      if (bs.board[r][col] === null) {
        targetRow = r;
        break;
      }
    }
    if (targetRow === -1) return;

    bs.board[targetRow][col] = sender.name;
    bs.moveCount += 1;

    const winningCells = checkConnectFourWin(bs.board, targetRow, col, sender.name);
    if (winningCells) {
      bs.winner = sender.name;
      bs.winningCells = winningCells;
      room.streak += 1;
      room.gamesPlayed += 1;

      db.prepare("UPDATE rooms SET streak = ?, games_played = ? WHERE code = ?").run(
        room.streak,
        room.gamesPlayed,
        code
      );

      const playedAt = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      db.prepare(
        "INSERT INTO game_history (room_code, game_id, game_title, summary, played_at) VALUES (?, ?, ?, ?, ?)"
      ).run(code, "connect_four", "Connect Four Duel", `${sender.name} won the board duel!`, playedAt);

      return io.to(code).emit("board_updated", {
        boardState: bs,
        streak: room.streak,
        gamesPlayed: room.gamesPlayed,
      });
    }

    if (bs.moveCount >= 42) {
      bs.isDraw = true;
      room.streak += 1;
      room.gamesPlayed += 1;

      db.prepare("UPDATE rooms SET streak = ?, games_played = ? WHERE code = ?").run(
        room.streak,
        room.gamesPlayed,
        code
      );

      const playedAt = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      db.prepare(
        "INSERT INTO game_history (room_code, game_id, game_title, summary, played_at) VALUES (?, ?, ?, ?, ?)"
      ).run(code, "connect_four", "Connect Four Duel", "Epic draw (42 moves)", playedAt);

      return io.to(code).emit("board_updated", {
        boardState: bs,
        streak: room.streak,
        gamesPlayed: room.gamesPlayed,
      });
    }

    const [p1, p2] = room.players;
    bs.currentTurn = sender.name === p1.name ? p2.name : p1.name;

    io.to(code).emit("board_updated", {
      boardState: bs,
    });
  });

  socket.on("submit_answer", ({ code, choice }) => {
    const room = hydrateRoom(code);
    if (!room || !room.activeGame) return;

    const sender = room.players.find((p) => p.id === socket.id);
    if (!sender) return;

    room.answers[sender.name] = choice;
    socket.to(code).emit("partner_answered");

    if (Object.keys(room.answers).length === 2) {
      const [p1, p2] = room.players;

      if (room.activeGame === "sync_or_sink") {
        const a1 = room.answers[p1.name];
        const a2 = room.answers[p2.name];
        const p1GuessedRight = a1.partnerGuess === a2.selfAnswer;
        const p2GuessedRight = a2.partnerGuess === a1.selfAnswer;

        if (p1GuessedRight) room.playerScores[p1.name] += 1;
        if (p2GuessedRight) room.playerScores[p2.name] += 1;
        room.syncScore = room.playerScores[p1.name] + room.playerScores[p2.name];

        return io.to(code).emit("round_result", {
          gameId: "sync_or_sink",
          matched: p1GuessedRight && p2GuessedRight,
          syncScore: room.syncScore,
          playerScores: [
            { name: p1.name, score: room.playerScores[p1.name] },
            { name: p2.name, score: room.playerScores[p2.name] },
          ],
          triviaDetails: [
            {
              name: p1.name,
              selfAnswer: a1.selfAnswer,
              partnerGuess: a1.partnerGuess,
              guessedRight: p1GuessedRight,
            },
            {
              name: p2.name,
              selfAnswer: a2.selfAnswer,
              partnerGuess: a2.partnerGuess,
              guessedRight: p2GuessedRight,
            },
          ],
          answers: [],
        });
      }

      const isThisOrThat = room.activeGame === "this_or_that";
      const matched = isThisOrThat ? room.answers[p1.name] === room.answers[p2.name] : true;
      if (isThisOrThat && matched) room.syncScore += 1;

      io.to(code).emit("round_result", {
        gameId: room.activeGame,
        matched,
        syncScore: room.syncScore,
        answers: [
          { name: p1.name, choice: room.answers[p1.name] },
          { name: p2.name, choice: room.answers[p2.name] },
        ],
      });
    }
  });

  socket.on("next_round", ({ code }) => {
    const room = hydrateRoom(code);
    if (!room || !room.activeGame) return;

    const deck = getDeck(room.activeGame);
    const [p1, p2] = room.players;
    room.roundIndex += 1;
    room.answers = {};

    if (room.roundIndex >= deck.length) {
      room.streak += 1;
      room.gamesPlayed += 1;

      db.prepare("UPDATE rooms SET streak = ?, games_played = ? WHERE code = ?").run(
        room.streak,
        room.gamesPlayed,
        code
      );

      let summary = "";
      if (room.activeGame === "this_or_that") {
        const pct = Math.round((room.syncScore / deck.length) * 100);
        summary = `${pct}% Match (${room.syncScore}/${deck.length})`;
      } else if (room.activeGame === "daily_questions") {
        summary = `Completed ${deck.length} prompts together`;
      } else {
        summary = `${p1.name} (${room.playerScores[p1.name] || 0}) vs ${p2.name} (${room.playerScores[p2.name] || 0})`;
      }

      const playedAt = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      db.prepare(
        "INSERT INTO game_history (room_code, game_id, game_title, summary, played_at) VALUES (?, ?, ?, ?, ?)"
      ).run(code, room.activeGame, getGameTitle(room.activeGame), summary, playedAt);

      io.to(code).emit("game_over", {
        gameId: room.activeGame,
        syncScore: room.syncScore,
        totalRounds: deck.length,
        streak: room.streak,
        gamesPlayed: room.gamesPlayed,
        playerScores: [
          { name: p1.name, score: room.playerScores[p1.name] || 0 },
          { name: p2.name, score: room.playerScores[p2.name] || 0 },
        ],
      });
    } else {
      io.to(code).emit("new_round", {
        gameId: room.activeGame,
        question: deck[room.roundIndex],
        roundNumber: room.roundIndex + 1,
        totalRounds: deck.length,
        syncScore: room.syncScore,
      });
    }
  });

  socket.on("return_to_hub", ({ code }) => {
    const room = hydrateRoom(code);
    if (!room) return;
    room.activeGame = null;
    room.boardState = null;
    io.to(code).emit("returned_to_hub", {
      streak: room.streak,
      gamesPlayed: room.gamesPlayed,
      history: getRoomHistory(code),
      moods: getRoomMoods(code),
      bucketList: getRoomBucketList(code),
      milestones: getRoomMilestones(code),
    });
  });

  socket.on("send_message", ({ code, text }) => {
    const room = hydrateRoom(code);
    const cleanText = (text || "").trim();
    if (!room || !cleanText) return;

    const sender = room.players.find((p) => p.id === socket.id);
    if (!sender) return;

    const msgUid = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const timestamp = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

    db.prepare(
      "INSERT INTO messages (msg_uid, room_code, sender_name, text, timestamp) VALUES (?, ?, ?, ?, ?)"
    ).run(msgUid, code, sender.name, cleanText, timestamp);

    io.to(code).emit("receive_message", {
      id: msgUid,
      senderName: sender.name,
      text: cleanText,
      timestamp,
    });
  });

  socket.on("typing_status", ({ code, isTyping }) => {
    const room = hydrateRoom(code);
    if (!room) return;
    const sender = room.players.find((p) => p.id === socket.id);
    if (!sender) return;

    socket.to(code).emit("partner_typing", {
      isTyping: !!isTyping,
      name: sender.name,
    });
  });

  socket.on("send_nudge", ({ code }) => {
    const room = hydrateRoom(code);
    if (!room) return;
    const sender = room.players.find((p) => p.id === socket.id);
    if (!sender) return;

    socket.to(code).emit("receive_nudge", {
      fromName: sender.name,
    });
  });

  socket.on("disconnect", () => {
    for (const [code, room] of activeRooms.entries()) {
      const player = room.players.find((p) => p.id === socket.id);
      if (player) {
        player.online = false;
        player.id = null;
        if (room.pendingInvite) {
          room.pendingInvite = null;
          io.to(code).emit("game_invite_cleared");
        }
        io.to(code).emit("partner_status", {
          players: room.players,
        });
        break;
      }
    }
  });
});

const PORT = process.env.PORT || 4000;
server.listen(PORT, () => {
  console.log(`Couples Game Server (Production-Ready) running on port ${PORT}`);
});
