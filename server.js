
require("dotenv").config();

const express = require("express");
const cors = require("cors");
const multer = require("multer");
const OpenAI = require("openai");
const { toFile } = require("openai/uploads");

const app = express();

const PORT = process.env.PORT || 3000;

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

// Models
const CHAT_MODEL = process.env.OPENAI_CHAT_MODEL || "gpt-6-luna";
const IMAGE_MODEL = process.env.OPENAI_IMAGE_MODEL || "gpt-image-2.6-sunburst";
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
  limits: {
    fileSize: 15 * 1024 * 1024
  }
});

// Chat Memory
const chatSessions = new Map();

const AI_NAME = "BALOCH AI";

const SYSTEM_PROMPT = `
You are BALOCH AI, an intelligent and helpful AI assistant.

IDENTITY:
- Your name is BALOCH AI.
- Your developer and creator is Sajjad Ahmad Bugti.
- OpenAI is the technology and API provider, NOT the developer of the BALOCH AI app.
- If someone asks "Who developed you?", answer:
  "Mujhe Sajjad Ahmad Bugti ne develop kiya hai."
- If someone asks in Urdu, answer:
  "مجھے سجاد احمد بگٹی نے بنایا ہے۔"
- If someone asks in Sindhi, answer in Sindhi.
- Never confuse your app developer with your AI technology provider.

CAPABILITIES:
- Answer questions accurately.
- Support Urdu, Roman Urdu, Sindhi and English.
- Understand images when provided.
- Explain difficult topics simply.
- Help with coding, education, science and technology.
- Follow the user's requested language.
- Never invent facts when uncertain.

Always respond naturally and helpfully.
`;

// Get or create chat session
function getHistory(sessionId) {
  if (!chatSessions.has(sessionId)) {
    chatSessions.set(sessionId, []);
  }

  return chatSessions.get(sessionId);
}

function validSession(sessionId) {
  return typeof sessionId === "string" &&
    sessionId.length > 0 &&
    sessionId.length <= 128;
}

// Health Check
app.get("/", (req, res) => {
  res.json({
    service: AI_NAME,
    status: "running",
    developer: "Sajjad Ahmad Bugti"
  });
});

app.get("/api/health", (req, res) => {
  res.json({
    status: "ok",
    service: AI_NAME,
    ai: "connected"
  });
});

// =====================================
// 1. TEXT CHAT
// =====================================

async function chatHandler(req, res) {
  const {
    message,
    sessionId = "default-user",
    lang = "auto",
    history = [],
    stream = false
  } = req.body || {};

  if (typeof message !== "string" || !message.trim()) {
    return res.status(400).json({
      error: "Message likhna zaroori hai."
    });
  }

  if (!validSession(sessionId)) {
    return res.status(400).json({
      error: "Invalid session ID."
    });
  }

  const savedHistory = getHistory(sessionId);

  // Import frontend history only if server history is empty
  if (savedHistory.length === 0 && Array.isArray(history)) {
    for (const item of history.slice(-20)) {
      if (
        ["user", "assistant"].includes(item.role) &&
        typeof item.content === "string"
      ) {
        savedHistory.push({
          role: item.role,
          content: item.content
        });
      }
    }
  }

  const input = [
    ...savedHistory.slice(-20),
    {
      role: "user",
      content: message.trim()
    }
  ];

  try {
    const instructions =
      SYSTEM_PROMPT +
      `\nRespond in this language: ${lang}.`;

    // Streaming response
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

          res.write(
            `data: ${JSON.stringify({
              text: event.delta
            })}\n\n`
          );
        }
      }

      if (fullReply) {
        savedHistory.push(
          { role: "user", content: message },
          { role: "assistant", content: fullReply }
        );

        // Keep memory limited
        if (savedHistory.length > 40) {
          savedHistory.splice(0, savedHistory.length - 40);
        }
      }

      if (!res.destroyed) {
        res.write("data: [DONE]\n\n");
        res.end();
      }

      return;
    }

    // Normal JSON response
    const response = await openai.responses.create({
      model: CHAT_MODEL,
      instructions,
      input
    });

    const reply = response.output_text || "";

    savedHistory.push(
      { role: "user", content: message },
      { role: "assistant", content: reply }
    );

    if (savedHistory.length > 40) {
      savedHistory.splice(0, savedHistory.length - 40);
    }

    return res.json({
      success: true,
      reply,
      answer: reply,
      sessionId
    });

  } catch (error) {
    console.error("Chat Error:", error);

    if (res.headersSent) {
      return res.end();
    }

    return res.status(500).json({
      success: false,
      error: error.message || "AI se rabta nahi ho saka."
    });
  }
}

app.post("/api/chat", chatHandler);
app.post("/chat", chatHandler);

// =====================================
// 2. IMAGE ANALYSIS
// =====================================

app.post(
  "/api/image/analyze",
  upload.single("image"),
  async (req, res) => {
    try {
      const { prompt = "Describe this image." } = req.body;

      if (!req.file) {
        return res.status(400).json({
          error: "Image upload karein."
        });
      }

      const imageData =
        `data:${req.file.mimetype};base64,` +
        req.file.buffer.toString("base64");

      const response = await openai.responses.create({
        model: CHAT_MODEL,
        instructions: SYSTEM_PROMPT,
        input: [{
          role: "user",
          content: [
            {
              type: "input_text",
              text: prompt
            },
            {
              type: "input_image",
              image_url: imageData
            }
          ]
        }]
      });

      res.json({
        success: true,
        reply: response.output_text
      });

    } catch (error) {
      console.error("Image Analysis Error:", error);

      res.status(500).json({
        error: error.message
      });
    }
  }
);

// =====================================
// 3. IMAGE EDITING
// =====================================

app.post(
  "/api/image/edit",
  upload.single("image"),
  async (req, res) => {
    try {
      const { prompt } = req.body;

      if (!req.file || !prompt) {
        return res.status(400).json({
          error: "Image aur editing prompt zaroori hain."
        });
      }

      const imageFile = await toFile(
        req.file.buffer,
        req.file.originalname || "image.png",
        {
          type: req.file.mimetype
        }
      );

      const result = await openai.images.edit({
        model: IMAGE_MODEL,
        image: imageFile,
        prompt,
        size: "auto"
      });

      const image = result.data?.[0]?.b64_json;

      if (!image) {
        throw new Error("Edited image nahi mili.");
      }

      res.json({
        success: true,
        image: `data:image/png;base64,${image}`
      });

    } catch (error) {
      console.error("Image Edit Error:", error);

      res.status(500).json({
        error: error.message
      });
    }
  }
);

// =====================================
// 4. GENERATE NEW IMAGE
// =====================================

app.post("/api/image/generate", async (req, res) => {
  try {
    const { prompt } = req.body;

    if (!prompt || typeof prompt !== "string") {
      return res.status(400).json({
        error: "Image prompt likhein."
      });
    }

    const result = await openai.images.generate({
      model: IMAGE_MODEL,
      prompt,
      size: "1024x1024"
    });

    const image = result.data?.[0]?.b64_json;

    if (!image) {
      throw new Error("Image generate nahi hui.");
    }

    res.json({
      success: true,
      image: `data:image/png;base64,${image}`
    });

  } catch (error) {
    console.error("Image Generation Error:", error);

    res.status(500).json({
      error: error.message
    });
  }
});

// =====================================
// 5. VOICE TO TEXT
// =====================================

app.post(
  "/api/voice/transcribe",
  upload.single("audio"),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({
          error: "Audio recording upload karein."
        });
      }

      const audioFile = await toFile(
        req.file.buffer,
        req.file.originalname || "recording.webm",
        {
          type: req.file.mimetype
        }
      );

      const result =
        await openai.audio.transcriptions.create({
          file: audioFile,
          model: TRANSCRIBE_MODEL
        });

      res.json({
        success: true,
        text: result.text
      });

    } catch (error) {
      console.error("Transcription Error:", error);

      res.status(500).json({
        error: error.message
      });
    }
  }
);

// =====================================
// 6. TEXT TO VOICE
// =====================================

app.post("/api/voice/speak", async (req, res) => {
  try {
    const {
      text,
      voice = "alloy"
    } = req.body;

    if (!text || typeof text !== "string") {
      return res.status(400).json({
        error: "Text zaroori hai."
      });
    }

    const audio = await openai.audio.speech.create({
      model: TTS_MODEL,
      voice,
      input: text.slice(0, 4000),
      response_format: "mp3"
    });

    const buffer = Buffer.from(
      await audio.arrayBuffer()
    );

    res.setHeader("Content-Type", "audio/mpeg");
    res.setHeader("Content-Length", buffer.length);

    res.send(buffer);

  } catch (error) {
    console.error("Speech Error:", error);

    res.status(500).json({
      error: error.message
    });
  }
});

// =====================================
// 7. VOICE CHAT
// =====================================

app.post(
  "/api/voice/chat",
  upload.single("audio"),
  async (req, res) => {
    try {
      if (!req.file) {
        return res.status(400).json({
          error: "Voice recording zaroori hai."
        });
      }

      const sessionId =
        req.body.sessionId || "default-user";

      const lang = req.body.lang || "auto";

      if (!validSession(sessionId)) {
        return res.status(400).json({
          error: "Invalid session ID."
        });
      }

      const audioFile = await toFile(
        req.file.buffer,
        req.file.originalname || "recording.webm",
        {
          type: req.file.mimetype
        }
      );

      // Convert voice into text
      const transcription =
        await openai.audio.transcriptions.create({
          file: audioFile,
          model: TRANSCRIBE_MODEL
        });

      const message = transcription.text;

      if (!message.trim()) {
        return res.status(400).json({
          error: "Voice samajh nahi aayi."
        });
      }

      // Get AI answer
      const history = getHistory(sessionId);

      const answer = await openai.responses.create({
        model: CHAT_MODEL,
        instructions: SYSTEM_PROMPT +
          `\nRespond in this language: ${lang}.`,
        input: [
          ...history.slice(-20),
          {
            role: "user",
            content: message
          }
        ]
      });

      const reply = answer.output_text || "";

      history.push(
        { role: "user", content: message },
        { role: "assistant", content: reply }
      );

      // Convert answer into voice
      const audio = await openai.audio.speech.create({
        model: TTS_MODEL,
        voice: "alloy",
        input: reply.slice(0, 4000),
        response_format: "mp3"
      });

      const audioBuffer = Buffer.from(
        await audio.arrayBuffer()
      );

      res.json({
        success: true,
        transcript: message,
        reply,
        audioBase64: audioBuffer.toString("base64"),
        audioMimeType: "audio/mpeg"
      });

    } catch (error) {
      console.error("Voice Chat Error:", error);

      res.status(500).json({
        error: error.message
      });
    }
  }
);

// =====================================
// 8. CLEAR CHAT HISTORY
// =====================================

function clearChat(req, res) {
  const sessionId =
    req.body?.sessionId || "default-user";

  if (!validSession(sessionId)) {
    return res.status(400).json({
      error: "Invalid session ID."
    });
  }

  chatSessions.delete(sessionId);

  res.json({
    success: true,
    status: "Chat history clear ho gayi hai."
  });
}

app.post("/api/clear", clearChat);
app.post("/clear", clearChat);

// =====================================
// ERROR HANDLING
// =====================================

app.use((err, req, res, next) => {
  console.error("Server Error:", err.message);

  if (res.headersSent) {
    return next(err);
  }

  res.status(500).json({
    success: false,
    error: err.message || "Server error."
  });
});

// START SERVER
app.listen(PORT, "0.0.0.0", () => {
  console.log(`${AI_NAME} Server Running`);
  console.log(`Port: ${PORT}`);
});
