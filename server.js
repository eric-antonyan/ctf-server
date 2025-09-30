import dotenv from "dotenv";
import express from "express";
import mongoose from "mongoose";
import fs from "fs";
import path from "path";
import { UAParser } from "ua-parser-js";
import { randomUUID } from "crypto";
import cors from "cors";
import { fileURLToPath } from 'url';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = process.env.PORT || 4000;
const MONGO_URI = process.env.MONGO_URI || "mongodb://localhost:27017/jobapp";
const LOG_DIR = process.env.LOG_DIR || "logs";
const LOG_FILE = path.join(LOG_DIR, "access.log");

if (!fs.existsSync(LOG_DIR)) fs.mkdirSync(LOG_DIR, { recursive: true });

const app = express();

const allowedOrigins = process.env.NODE_ENV === 'production' 
  ? ['https://cyber-gray.duckdns.org', 'https://cyber-gray-api.duckdns.org']
  : ['http://localhost:5173', 'http://localhost:3000'];

app.use(cors({ 
  origin: allowedOrigins,
  credentials: true 
}));

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

// ====== MONGO ======
mongoose.connect(MONGO_URI, { autoIndex: false })
  .then(() => console.log("MongoDB connected"))
  .catch(err => {
    console.error("MongoDB connection error:", err);
    process.exit(1);
  });

// ====== MODELS ======
const userSchema = new mongoose.Schema({
  fullName: { type: String, required: true },
  telegram: { type: String, required: true },
  email: { type: String, required: true, index: true },
  ip: String,
  userAgent: Object,
}, { timestamps: true });

const teamSchema = new mongoose.Schema({
  leader: { type: mongoose.Schema.Types.ObjectId, ref: "User", required: true },
  members: [{ type: mongoose.Schema.Types.ObjectId, ref: "User" }],
  uuid: { type: String, required: true },
  teamName: { type: String, required: true },
}, { timestamps: true });

const User = mongoose.models.User || mongoose.model("User", userSchema);
const Team = mongoose.models.Team || mongoose.model("Team", teamSchema);

// ====== LOGGING MIDDLEWARE ======
app.use((req, res, next) => {
  const ip = (req.headers["x-forwarded-for"] || "").split(",")[0].trim() || req.socket.remoteAddress || "unknown";
  const ua = req.headers["user-agent"] || "";
  const logEntry = {
    id: randomUUID(),
    ts: new Date().toISOString(),
    ip,
    method: req.method,
    path: req.originalUrl || req.url,
    userAgent: ua
  };
  fs.appendFile(LOG_FILE, JSON.stringify(logEntry) + "\n", err => {
    if (err) console.error("Failed to write log:", err);
  });
  next();
});

// ====== ROUTES ======

// Health
app.get("/health", (req, res) => res.json({ ok: true }));

// Register user
app.post("/api/users", async (req, res) => {
  try {
    const { fullName, telegram, email } = req.body;
    if (!fullName || !telegram || !email) {
      return res.status(400).json({ success: false, error: "Missing fields" });
    }

    const exists = await User.findOne({ email });
    if (exists) return res.status(409).json({ success: false, error: "Email exists" });

    const user = await User.create({
      fullName,
      telegram,
      email,
      ip: req.ip,
      userAgent: new UAParser(req.headers["user-agent"]).getResult(),
    });

    res.json({ success: true, user: { id: user._id, fullName, email } });
  } catch (err) {
    console.error("USER CREATE ERROR:", err);
    res.status(500).json({ success: false, error: err.message || "Server error" });
  }
});

// Create / join team
app.post("/api/team", async (req, res) => {
  try {
    const { action, userId, teamName, joinCode } = req.body;
    if (!action || !userId) return res.status(400).json({ success: false, error: "Missing fields" });

    const user = await User.findById(userId);
    if (!user) return res.status(404).json({ success: false, error: "User not found" });

    if (action === "create") {
      const uuid = randomUUID();
      const team = await Team.create({ leader: user._id, members: [user._id], uuid, teamName: teamName || "Team" });
      return res.json({ success: true, team: { id: team._id, uuid: team.uuid, teamName: team.teamName } });
    } else if (action === "join") {
      const team = await Team.findOne({ uuid: joinCode });
      if (!team) return res.status(404).json({ success: false, error: "Team not found" });
      if (!team.members.includes(user._id)) { team.members.push(user._id); await team.save(); }
      return res.json({ success: true, team: { id: team._id, uuid: team.uuid } });
    } else {
      return res.status(400).json({ success: false, error: "Invalid action" });
    }
  } catch (err) {
    console.error("TEAM ERROR:", err);
    res.status(500).json({ success: false, error: err.message || "Server error" });
  }
});

// Start server
app.listen(PORT, () => console.log(`Server listening on http://0.0.0.0:${PORT}`));
