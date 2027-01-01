require("dotenv").config();

const express = require("express");
const cors = require("cors");
const multer = require("multer");
const OpenAI = require("openai");

let toFile;
try {
  ({ toFile } = require("openai/uploads"));
} catch {
  ({ toFile } = require("openai"));
}

const app = express();
const PORT = process.env.PORT || 3000;

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

// Fast & working models with safe fallbacks
const CHAT_MODEL = process.env.OPENAI_CHAT_MODEL || "gpt-4o-mini";
const IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || "gpt-image-1";
const TTS_MODEL = process.env.OPENAI_TTS_MODEL || "gpt-4o-mini-tts";
const TRANSCRIBE_MODEL =
  process.env.OPENAI_TRANSCRIBE_MODEL || "gpt-4o-mini-transcribe";

// Middleware
app.use(cors({
  origin: process.env.FRONTEND_ORIGIN || true
}));
app.use(express.json({ limit: "20mb" }));

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 }
});

// Chat Memory
const chatSessions = new Map();
const AI_NAME = "BALOCH AI";

const SYSTEM_PROMPT = `
You are BALOCH AI, an intelligent and helpful AI assistant.
Developer: Sajjad Ahmad Bugti.

Capabilities:
- Answer accurately and clearly.
- Support Urdu, Roman Urdu, Sindhi, Balochi and English.
- Help with coding, education, science, technology and daily questions.
- Never invent facts when uncertain.

Formatting Rules:
- Keep answers clean and compact; avoid extra blank lines.
- For display math, use $$...$$ on a single line (never put newlines inside \\[ \\] or $$ $$).
- Always wrap code in markdown code blocks with language tags.
- Never return an empty reply.
`;

const VOICE_INSTRUCTIONS = `
You are BALOCH AI speaking via voice.
Reply in 1 to 3 short, natural sentences (maximum 45 words).
Do NOT use markdown, asterisks, bullet points, code blocks, or symbols.
Just speak clearly and directly so text-to-speech is fast.
`;

function validSession(id) {
  return typeof id === "string" && id.length > 0 && id.length <= 128;
}

function getHistory(sessionId) {
  if (!chatSessions.has(sessionId)) {
    chatSessions.set(sessionId, []);
  }
  return chatSessions.get(sessionId);
}

function normalizeHistory(rawHistory, target) {
  if (!Array.isArray(rawHistory)) return;
  for (const item of rawHistory.slice(-20)) {
    const role =
      item.role === "ai" || item.role === "assistant"
        ? "assistant"
        : item.role === "user"
        ? "user"
        : null;

    const content =
      typeof item.content === "string"
        ? item.content
        : typeof item.text === "string"
        ? item.text
        : "";

    if (role && content.trim()) {
      target.push({ role, content: content.trim() });
    }
  }
}

function extractReply(response) {
  if (!response) return "";
  if (typeof response.output_text === "string" && response.output_text.trim()) {
    return response.output_text.trim();
  }
  try {
    const parts = [];
    for (const item of response.output || []) {
      for (const c of item.content || []) {
        if (typeof c.text === "string" && c.text.trim()) {
          parts.push(c.text.trim());
        }
      }
    }
    return parts.join("\n").trim();
  } catch {
    return "";
  }
}

function cleanTextForSpeech(text) {
  return String(text || "")
    .replace(/```[\s\S]*?```/g, " کوڈ بلاک ")
    .replace(/[#*_`>~\[\]()]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 700);
}

// ===== HEALTH =====
app.get("/", (req, res) => {
  res.json({ service: AI_NAME, status: "running", developer: "Sajjad Ahmad Bugti" });
});

app.get("/api/health", (req, res) => {
  res.json({ status: "ok", service: AI_NAME, ai: "connected" });
});

// ===== 1. TEXT CHAT =====
async function chatHandler(req, res) {
  const {
    message,
    sessionId = "default-user",
    lang = "auto",
    history = [],
    stream = false
  } = req.body || {};

  if (typeof message !== "string" || !message.trim()) {
    return res.status(400).json({ error: "Message likhna zaroori hai." });
  }
  if (!validSession(sessionId)) {
    return res.status(400).json({ error: "Invalid session ID." });
  }

  const savedHistory = getHistory(sessionId);
  if (savedHistory.length === 0) {
    normalizeHistory(history, savedHistory);
  }

  const input = [
    ...savedHistory.slice(-20),
    { role: "user", content: message.trim() }
  ];

  try {
    const instructions = `${SYSTEM_PROMPT}\nRespond in language: ${lang}.`;

    if (stream === true) {
      res.setHeader("Content-Type", "text/event-stream");
      res.setHeader("Cache-Control", "no-cache, no-transform");
      res.setHeader("Connection", "keep-alive");

      const aiStream = await openai.responses.create({
        model: CHAT_MODEL,
        instructions,
        input,
        stream: true
      });

      let fullReply = "";
      for await (const event of aiStream) {
        if (req.destroyed) break;
        if (event.type === "response.output_text.delta") {
          fullReply += event.delta;
          res.write(`data: ${JSON.stringify({ text: event.delta })}\n\n`);
        }
      }

      if (!fullReply.trim()) {
        fullReply = "معذرت، جواب خالی آیا۔ دوبارہ کوشش کریں۔";
        res.write(`data: ${JSON.stringify({ text: fullReply })}\n\n`);
      }

      savedHistory.push(
        { role: "user", content: message.trim() },
        { role: "assistant", content: fullReply }
      );
      if (savedHistory.length > 40) savedHistory.splice(0, savedHistory.length - 40);

      if (!res.destroyed) {
        res.write("data: [DONE]\n\n");
        res.end();
      }
      return;
    }

    const response = await openai.responses.create({
      model: CHAT_MODEL,
      instructions,
      input
    });

    const reply = extractReply(response) || "معذرت، جواب خالی آیا۔ دوبارہ کوشش کریں۔";

    savedHistory.push(
      { role: "user", content: message.trim() },
      { role: "assistant", content: reply }
    );
    if (savedHistory.length > 40) savedHistory.splice(0, savedHistory.length - 40);

    return res.json({ success: true, reply, answer: reply, sessionId });
  } catch (error) {
    console.error("Chat Error:", error);
    if (res.headersSent) return res.end();
    return res.status(500).json({
      success: false,
      error: error.message || "AI se rabta nahi ho saka."
    });
  }
}

app.post("/api/chat", chatHandler);
app.post("/chat", chatHandler);

// ===== 2. IMAGE ANALYSIS =====
app.post("/api/image/analyze", upload.single("image"), async (req, res) => {
  try {
    const { prompt = "Describe this image in detail." } = req.body;
    if (!req.file) return res.status(400).json({ error: "Image upload karein." });

    const imageData = `data:${req.file.mimetype};base64,${req.file.buffer.toString("base64")}`;

    const response = await openai.responses.create({
      model: CHAT_MODEL,
      instructions: SYSTEM_PROMPT,
      input: [{
        role: "user",
        content: [
          { type: "input_text", text: prompt },
          { type: "input_image", image_url: imageData }
        ]
      }]
    });

    const reply = extractReply(response) || "Image analyze nahi ho saki.";
    res.json({ success: true, reply });
  } catch (error) {
    console.error("Image Analysis Error:", error);
    res.status(500).json({ error: error.message });
  }
});

// ===== 3. IMAGE EDITING =====
app.post("/api/image/edit", upload.single("image"), async (req, res) => {
  try {
    const { prompt } = req.body;
    if (!req.file || !prompt) {
      return res.status(400).json({ error: "Image aur editing prompt zaroori hain." });
    }

    const imageFile = await toFile(
      req.file.buffer,
      req.file.originalname || "image.png",
      { type: req.file.mimetype }
    );

    let result;
    try {
      result = await openai.images.edit({
        model: IMAGE_MODEL,
        image: imageFile,
        prompt,
        size: IMAGE_MODEL.includes("gpt-image") ? "auto" : "1024x1024",
        ...(IMAGE_MODEL.includes("gpt-image") ? {} : { response_format: "b64_json" })
      });
    } catch (e) {
      // Fallback to dall-e-2 if gpt-image-1 not available
      result = await openai.images.edit({
        model: "dall-e-2",
        image: imageFile,
        prompt,
        size: "1024x1024",
        response_format: "b64_json"
      });
    }

    const first = result.data?.[0];
    const image = first?.b64_json
      ? `data:image/png;base64,${first.b64_json}`
      : first?.url || "";

    if (!image) throw new Error("Edited image nahi mili.");
    res.json({ success: true, image });
  } catch (error) {
    console.error("Image Edit Error:", error);
    res.status(500).json({ error: error.message });
  }
});

// ===== 4. GENERATE NEW IMAGE =====
app.post("/api/image/generate", async (req, res) => {
  try {
    const { prompt } = req.body;
    if (!prompt || typeof prompt !== "string") {
      return res.status(400).json({ error: "Image prompt likhein." });
    }

    let result;
    try {
      result = await openai.images.generate({
        model: IMAGE_MODEL,
        prompt,
        size: "1024x1024",
        ...(IMAGE_MODEL.includes("dall-e") ? { response_format: "b64_json" } : {})
      });
    } catch (e) {
      result = await openai.images.generate({
        model: "dall-e-3",
        prompt,
        size: "1024x1024",
        response_format: "b64_json"
      });
    }

    const first = result.data?.[0];
    const image = first?.b64_json
      ? `data:image/png;base64,${first.b64_json}`
      : first?.url || "";

    if (!image) throw new Error("Image generate nahi hui.");
    res.json({ success: true, image });
  } catch (error) {
    console.error("Image Generation Error:", error);
    res.status(500).json({ error: error.message });
  }
});

// ===== 5. VOICE TO TEXT =====
app.post("/api/voice/transcribe", upload.single("audio"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "Audio recording upload karein." });

    const audioFile = await toFile(
      req.file.buffer,
      req.file.originalname || "recording.webm",
      { type: req.file.mimetype }
    );

    const result = await openai.audio.transcriptions.create({
      file: audioFile,
      model: TRANSCRIBE_MODEL
    });

    res.json({ success: true, text: result.text || "" });
  } catch (error) {
    console.error("Transcription Error:", error);
    res.status(500).json({ error: error.message });
  }
});

// ===== 6. TEXT TO VOICE (FAST) =====
app.post("/api/voice/speak", async (req, res) => {
  try {
    const { text, voice = "alloy" } = req.body;
    if (!text || typeof text !== "string") {
      return res.status(400).json({ error: "Text zaroori hai." });
    }

    const clean = cleanTextForSpeech(text) || "جواب تیار ہے۔";
    let audio;
    try {
      audio = await openai.audio.speech.create({
        model: TTS_MODEL,
        voice,
        input: clean,
        response_format: "mp3",
        speed: 1.1
      });
    } catch (e) {
      audio = await openai.audio.speech.create({
        model: "tts-1",
        voice,
        input: clean,
        response_format: "mp3",
        speed: 1.1
      });
    }

    const buffer = Buffer.from(await audio.arrayBuffer());
    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Content-Length", buffer.length);
    res.send(buffer);
  } catch (error) {
    console.error("Speech Error:", error);
    res.status(500).json({ error: error.message });
  }
});

// ===== 7. VOICE CHAT (FAST + NEVER EMPTY) =====
app.post("/api/voice/chat", upload.single("audio"), async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: "Voice recording zaroori hai." });

    const sessionId = req.body.sessionId || "default-user";
    const lang = req.body.lang || "auto";
    if (!validSession(sessionId)) return res.status(400).json({ error: "Invalid session ID." });

    const audioFile = await toFile(
      req.file.buffer,
      req.file.originalname || "recording.webm",
      { type: req.file.mimetype }
    );

    // 1. Speech to text
    const transcription = await openai.audio.transcriptions.create({
      file: audioFile,
      model: TRANSCRIBE_MODEL
    });

    const message = (transcription.text || "").trim();
    if (!message) {
      return res.status(400).json({ error: "Voice samajh nahi aayi. Dobara bolein." });
    }

    // 2. Short fast AI answer
    const history = getHistory(sessionId);
    const answer = await openai.responses.create({
      model: CHAT_MODEL,
      instructions: `${VOICE_INSTRUCTIONS}\nLanguage: ${lang}.`,
      input: [
        ...history.slice(-6),
        { role: "user", content: message }
      ],
      max_output_tokens: 180
    });

    const reply = extractReply(answer) || "جی، میں سن رہا ہوں۔";

    history.push(
      { role: "user", content: message },
      { role: "assistant", content: reply }
    );
    if (history.length > 40) history.splice(0, history.length - 40);

    // 3. Fast TTS
    const clean = cleanTextForSpeech(reply) || "جی";
    let audio;
    try {
      audio = await openai.audio.speech.create({
        model: TTS_MODEL,
        voice: "alloy",
        input: clean,
        response_format: "mp3",
        speed: 1.1
      });
    } catch (e) {
      audio = await openai.audio.speech.create({
        model: "tts-1",
        voice: "alloy",
        input: clean,
        response_format: "mp3",
        speed: 1.1
      });
    }

    const audioBuffer = Buffer.from(await audio.arrayBuffer());

    res.json({
      success: true,
      transcript: message,
      reply,
      audioBase64: audioBuffer.toString("base64"),
      audioMimeType: "audio/mpeg"
    });
  } catch (error) {
    console.error("Voice Chat Error:", error);
    res.status(500).json({ error: error.message });
  }
});

// ===== 8. CLEAR CHAT =====
function clearChat(req, res) {
  const sessionId = req.body?.sessionId || "default-user";
  if (!validSession(sessionId)) return res.status(400).json({ error: "Invalid session ID." });
  chatSessions.delete(sessionId);
  res.json({ success: true, status: "Chat history clear ho gayi hai." });
}

app.post("/api/clear", clearChat);
app.post("/clear", clearChat);

// ===== ERROR HANDLING =====
app.use((err, req, res, next) => {
  console.error("Server Error:", err.message);
  if (res.headersSent) return next(err);
  res.status(500).json({ success: false, error: err.message || "Server error." });
});

// ===== STABILITY: NEVER CRASH =====
process.on("unhandledRejection", (err) => console.error("Unhandled Rejection:", err));
process.on("uncaughtException", (err) => console.error("Uncaught Exception:", err));

setInterval(() => {
  try {
    if (chatSessions.size > 300) {
      const keys = Array.from(chatSessions.keys());
      for (let i = 0; i < keys.length - 300; i++) {
        chatSessions.delete(keys[i]);
      }
    }
  } catch {}
}, 30 * 60 * 1000);

// START
app.listen(PORT, "0.0.0.0", () => {
  console.log(`${AI_NAME} Server Running on Port ${PORT}`);
});
