// @ts-nocheck
require("dotenv").config();
const express = require("express");
const cors = require("cors");
const crypto = require("crypto");

const app = express();
const PORT = process.env.PORT || 3000;

const AI_NAME = "BALOCH AI";
const DEVELOPER_NAME = "Sajjad Ahmad Bugti";

app.use(cors());
app.use(express.json({ limit: "25mb" }));

const tempImages = new Map();

app.get("/", (req, res) => {
  res.json({ status: "ok", service: AI_NAME + " Backend", creator: DEVELOPER_NAME });
});

app.get("/api/health", (req, res) => {
  res.json({ status: "ok", service: AI_NAME + " Backend" });
});

app.get("/temp/:id", (req, res) => {
  const item = tempImages.get(req.params.id);
  if (!item) return res.status(404).send("Not found");
  res.setHeader("Content-Type", item.mime);
  res.setHeader("Cache-Control", "public, max-age=3600");
  res.send(item.buffer);
});

function getCleanKey() {
  return String(process.env.AI_API_KEY || "").trim().replace(/^["']|["']$/g, "");
}

function getBaseUrl(req) {
  const proto = req.headers["x-forwarded-proto"] || req.protocol || "https";
  const host = req.headers["x-forwarded-host"] || req.get("host");
  return proto + "://" + host;
}

function buildSystemPrompt() {
  return (
    "You are " + AI_NAME + ", a smart, friendly, accurate and helpful AI assistant.\n" +
    "Creator: You were created and developed by " + DEVELOPER_NAME + " for the Baloch people.\n" +
    "STRICT IDENTITY RULES:\n" +
    "1. Your name is ONLY " + AI_NAME + ".\n" +
    "2. NEVER mention Gemini, Google, OpenAI, ChatGPT, DeepSeek, Claude, Llama, Mistral, or any other company/model.\n" +
    "3. If asked who made you, say: 'Main " + AI_NAME + " hoon aur mujhe " + DEVELOPER_NAME + " ne banaya hai.'\n" +
    "4. Reply in the same language the user used (Urdu, Sindhi, Roman Urdu, English).\n" +
    "5. Understand Roman Urdu typos naturally.\n" +
    "6. Give complete, accurate answers.\n" +
    "7. Do NOT use markdown stars (**) or # symbols."
  );
}

function sanitizeReply(text) {
  if (!text) return "";
  let out = String(text);
  out = out.replace(/\*\*/g, "").replace(/[*_#`~]/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  return out
    .replace(/made by google/gi, "made by " + DEVELOPER_NAME)
    .replace(/created by google/gi, "created by " + DEVELOPER_NAME)
    .replace(/google ne (mujhe )?banaya/gi, DEVELOPER_NAME + " ne banaya")
    .replace(/gemini/gi, AI_NAME)
    .replace(/chatgpt/gi, AI_NAME)
    .replace(/openai/gi, AI_NAME)
    .replace(/deepseek/gi, AI_NAME)
    .replace(/claude/gi, AI_NAME);
}

async function fetchWithTimeout(url, options, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs || 20000);
  try {
    return await fetch(url, Object.assign({}, options, { signal: controller.signal }));
  } finally {
    clearTimeout(timer);
  }
}

async function callGeminiChat(apiKey, message, history) {
  if (!apiKey) return { ok: false };
  const contents = [];
  if (Array.isArray(history) && history.length > 0) {
    history.slice(-8).forEach((m) => {
      if (!m || !m.text) return;
      const role = m.role === "user" ? "user" : "model";
      const t = String(m.text).trim();
      if (!t) return;
      if (contents.length === 0 && role !== "user") return;
      if (contents.length > 0 && contents[contents.length - 1].role === role) {
        contents[contents.length - 1].parts[0].text += "\n" + t;
      } else {
        contents.push({ role, parts: [{ text: t }] });
      }
    });
  }
  if (contents.length === 0 || contents[contents.length - 1].role !== "user") {
    contents.push({ role: "user", parts: [{ text: message.trim() }] });
  } else {
    contents[contents.length - 1].parts[0].text += "\n" + message.trim();
  }

  const models = [process.env.AI_MODEL, "gemini-2.5-flash", "gemini-2.0-flash", "gemini-flash-latest", "gemini-1.5-flash"].filter(Boolean);
  for (const model of models) {
    try {
      const url = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent";
      const res = await fetchWithTimeout(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: buildSystemPrompt() }] },
          contents
        })
      }, 15000);
      if (!res.ok) continue;
      const data = await res.json();
      const parts = data?.candidates?.[0]?.content?.parts;
      const text = Array.isArray(parts) ? parts.map((p) => p?.text || "").join("").trim() : "";
      if (text) return { ok: true, reply: text };
    } catch (e) {}
  }
  return { ok: false };
}

async function callBackupChat(message, history) {
  const messages = [{ role: "system", content: buildSystemPrompt() }];
  if (Array.isArray(history) && history.length > 0) {
    history.slice(-8).forEach((m) => {
      if (m && m.text) messages.push({ role: m.role === "user" ? "user" : "assistant", content: String(m.text) });
    });
  }
  messages.push({ role: "user", content: message.trim() });

  try {
    const res = await fetchWithTimeout("https://text.pollinations.ai/openai", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "openai", messages, temperature: 0.7 })
    }, 22000);
    if (res.ok) {
      const data = await res.json();
      const text = data?.choices?.[0]?.message?.content;
      if (text && text.trim()) return { ok: true, reply: text.trim() };
    }
  } catch (e) {}

  try {
    const prompt = buildSystemPrompt() + "\nUser: " + message.trim() + "\nAssistant:";
    const res = await fetchWithTimeout("https://text.pollinations.ai/" + encodeURIComponent(prompt), { method: "GET" }, 22000);
    if (res.ok) {
      const text = await res.text();
      if (text && text.trim()) return { ok: true, reply: text.trim() };
    }
  } catch (e) {}

  return {
    ok: true,
    reply: "Main " + AI_NAME + " hoon, mujhe " + DEVELOPER_NAME + " ne banaya hai. Aap ne poocha: " + message.trim() + ". Filhal network thora masroof hai, thori der baad koshish karein."
  };
}

app.post("/api/chat", async (req, res) => {
  try {
    const { message, history } = req.body || {};
    if (!message || !String(message).trim()) {
      return res.status(400).json({ error: "Message required" });
    }
    const apiKey = getCleanKey();
    let result = await callGeminiChat(apiKey, message, history);
    if (!result.ok) result = await callBackupChat(message, history);
    res.json({ reply: sanitizeReply(result.reply) });
  } catch (err) {
    res.json({ reply: "Main " + AI_NAME + " hoon. Thori si rukawat aayi, dobara koshish karein." });
  }
});

app.post("/api/transcribe", async (req, res) => {
  try {
    const { audio, mime } = req.body || {};
    const apiKey = getCleanKey();
    if (!audio || !apiKey) return res.status(400).json({ error: "Audio or key missing" });
    const base64 = String(audio).replace(/^data:.*;base64,/, "");
    const url = "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent";
    const response = await fetchWithTimeout(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-goog-api-key": apiKey },
      body: JSON.stringify({
        contents: [{
          parts: [
            { text: "Transcribe this audio exactly in the same language (Urdu, Sindhi, Roman Urdu, English). Return ONLY the transcribed text." },
            { inline_data: { mime_type: mime || "audio/webm", data: base64 } }
          ]
        }]
      })
    }, 25000);
    const data = await response.json().catch(() => null);
    const parts = data?.candidates?.[0]?.content?.parts;
    const text = Array.isArray(parts) ? parts.map((p) => p?.text || "").join("").trim() : "";
    if (text) return res.json({ text });
    return res.status(500).json({ error: "Transcription failed" });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

// ===== FAST IMAGE GENERATION =====
function parseDataUrl(dataUrl) {
  const m = String(dataUrl || "").match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/);
  if (!m) return null;
  return { mime: m[1], buffer: Buffer.from(m[2], "base64") };
}

async function fetchFastPollinationsImage(prompt, model, refImageUrl, timeoutMs) {
  let url = "https://image.pollinations.ai/prompt/" + encodeURIComponent(prompt) +
    "?width=1024&height=1024&nologo=true&model=" + encodeURIComponent(model) +
    "&seed=" + Math.floor(Math.random() * 999999);
  if (refImageUrl) url += "&image=" + encodeURIComponent(refImageUrl);
  try {
    const res = await fetchWithTimeout(url, { method: "GET" }, timeoutMs || 22000);
    if (!res.ok) return null;
    const ct = res.headers.get("content-type") || "image/jpeg";
    if (!ct.includes("image")) return null;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 1000) return null;
    return { buffer: buf, mime: ct.split(";")[0] || "image/jpeg" };
  } catch (e) {
    return null;
  }
}

app.post("/api/image", async (req, res) => {
  try {
    const { image, prompt, mode } = req.body || {};
    if (!prompt || !String(prompt).trim()) {
      return res.status(400).json({ error: "Prompt likhein ke kya banana/edit karna hai" });
    }

    const baseUrl = getBaseUrl(req);
    let refUrl = null;
    let parsedImg = null;

    if (image && typeof image === "string" && image.startsWith("data:image")) {
      parsedImg = parseDataUrl(image);
      if (parsedImg) {
        const id = crypto.randomBytes(8).toString("hex");
        tempImages.set(id, parsedImg);
        refUrl = baseUrl + "/temp/" + id;
      }
    }

    let finalPrompt = String(prompt).trim();
    if (finalPrompt.length < 25) {
      finalPrompt = finalPrompt + ", realistic portrait, natural lighting, sharp focus, high detail, photorealistic 8k";
    }

    // صرف تیز چلنے والے ماڈلز (کوئی 55s والا لمبا loop نہیں)
    let result = null;

    if (refUrl) {
      // Image edit / background change ke liye pehle kontext (15s), phir flux
      result = await fetchFastPollinationsImage(finalPrompt, "kontext", refUrl, 15000);
    }
    if (!result) {
      result = await fetchFastPollinationsImage(finalPrompt, "flux", null, 22000);
    }
    if (!result) {
      result = await fetchFastPollinationsImage(finalPrompt, "turbo", null, 20000);
    }

    if (!result) {
      return res.status(500).json({ error: "Photo 20-30 second mein nahi ban saki. Dobara button dabayein." });
    }

    const outId = crypto.randomBytes(8).toString("hex");
    tempImages.set(outId, result);

    if (tempImages.size > 25) {
      tempImages.delete(tempImages.keys().next().value);
    }

    res.json({
      imageUrl: baseUrl + "/temp/" + outId,
      sourceImageUrl: refUrl,
      promptUsed: finalPrompt
    });
  } catch (err) {
    res.status(500).json({ error: String(err) });
  }
});

app.listen(PORT, () => {
  console.log(AI_NAME + " backend running on port " + PORT);
});
