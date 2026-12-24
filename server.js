// @ts-nocheck
require("dotenv").config();
const express = require("express");
const cors = require("cors");

const app = express();
const PORT = process.env.PORT || 3000;

// ===== یہاں اپنا نام اور ایپ کا نام سیٹ کریں =====
const AI_NAME = "BALOCH AI";
const DEVELOPER_NAME = "Sajjad Ahmad Bugti";

app.use(cors());
app.use(express.json({ limit: "10mb" }));

app.get("/api/health", (req, res) => {
  res.json({ status: "ok", service: AI_NAME + " Backend" });
});

app.post("/api/chat", async (req, res) => {
  try {
    const { message, lang, history } = req.body || {};
    if (!message || typeof message !== "string") {
      return res.status(400).json({ error: "Message required" });
    }

    const apiKey = process.env.AI_API_KEY;
    if (!apiKey) {
      return res.status(500).json({ error: "API key missing in Railway Variables" });
    }

    const systemPrompt =
      "You are " + AI_NAME + ", a smart, friendly, and highly accurate AI assistant.\n" +
      "Creator: You were created and developed by " + DEVELOPER_NAME + " for the Baloch people.\n" +
      "STRICT IDENTITY RULES:\n" +
      "1. Your name is ONLY " + AI_NAME + ".\n" +
      "2. NEVER say that you are Gemini, Google, OpenAI, ChatGPT, or made by any other company.\n" +
      "3. If someone asks who you are or who made you, always say: 'Main " + AI_NAME + " hoon aur mujhe " + DEVELOPER_NAME + " ne banaya hai.'\n" +
      "4. Reply in the exact same language the user uses: Urdu, Sindhi, Roman Urdu, or English.\n" +
      "5. Understand spelling mistakes and typos in Roman Urdu (e.g., 'Sona' means 'Suna', 'mame' means 'mamay', 'ai' means 'hai') and answer naturally.\n" +
      "6. For difficult, coding, technical, academic, or detailed questions, give full, accurate, and helpful answers.\n" +
      "7. Do not use raw ** markdown stars; keep text clean and readable on mobile.";

    // ===== History کو محفوظ طریقے سے ترتیب دیں =====
    const contents = [];
    if (Array.isArray(history) && history.length > 0) {
      const cleanHistory = history
        .filter(function (m) {
          return m && typeof m.text === "string" && m.text.trim() !== "" && (m.role === "user" || m.role === "ai" || m.role === "model");
        })
        .slice(-10);

      cleanHistory.forEach(function (m) {
        const role = m.role === "user" ? "user" : "model";
        const textVal = m.text.trim();

        // Gemini API میں پہلا میسج 'user' ہونا چاہیے اور رولز باری باری آنے چاہیے
        if (contents.length === 0 && role !== "user") {
          return;
        }
        if (contents.length > 0 && contents[contents.length - 1].role === role) {
          contents[contents.length - 1].parts[0].text += "\n" + textVal;
        } else {
          contents.push({ role: role, parts: [{ text: textVal }] });
        }
      });
    }

    if (contents.length === 0 || contents[contents.length - 1].role !== "user") {
      contents.push({ role: "user", parts: [{ text: message.trim() }] });
    } else {
      contents[contents.length - 1].parts[0].text += "\n" + message.trim();
    }

    // ===== Gemini Models کی فہرست (ایک ناکام ہو تو دوسرا کام کرے گا) =====
    const modelsToTry = [
      process.env.AI_MODEL || "gemini-2.5-flash",
      "gemini-2.0-flash",
      "gemini-flash-latest",
      "gemini-1.5-flash"
    ];

    let finalReply = "";
    let lastErrorData = null;

    for (let i = 0; i < modelsToTry.length; i++) {
      const modelName = modelsToTry[i];
      const url =
        "https://generativelanguage.googleapis.com/v1beta/models/" +
        modelName +
        ":generateContent?key=" +
        encodeURIComponent(apiKey);

      try {
        const response = await fetch(url, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey
          },
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: systemPrompt }] },
            contents: contents,
            generationConfig: {
              temperature: 0.7,
              maxOutputTokens: 2048
            }
          })
        });

        const data = await response.json();

        if (!response.ok) {
          lastErrorData = data;
          continue;
        }

        const candidate = data.candidates && data.candidates[0];
        const parts = candidate && candidate.content && candidate.content.parts;
        let text = "";
        if (Array.isArray(parts)) {
          text = parts
            .map(function (p) { return p && p.text ? p.text : ""; })
            .join("")
            .trim();
        }

        if (text) {
          finalReply = text;
          break;
        } else {
          lastErrorData = data;
        }
      } catch (err) {
        lastErrorData = String(err);
      }
    }

    if (!finalReply) {
      return res.status(500).json({
        error: "AI se jawab nahi mila. API Key ya model check karein.",
        details: lastErrorData
      });
    }

    // ===== آخری حفاظتی پٹی: اگر AI پھر بھی اپنا نام Gemini/Google بتائے تو بدل دیں =====
    const identityRegex = /(i am gemini|i'm gemini|main gemini hoon|made by google|google ne mujhe banaya|created by google|i am chatgpt|openai)/i;
    if (identityRegex.test(finalReply)) {
      finalReply = finalReply
        .replace(/gemini/gi, AI_NAME)
        .replace(/chatgpt/gi, AI_NAME)
        .replace(/openai/gi, DEVELOPER_NAME)
        .replace(/google ne mujhe banaya/gi, DEVELOPER_NAME + " ne mujhe banaya")
        .replace(/made by google/gi, "made by " + DEVELOPER_NAME)
        .replace(/created by google/gi, "created by " + DEVELOPER_NAME);
    }

    res.json({ reply: finalReply });
  } catch (err) {
    res.status(500).json({ error: "Server error", details: String(err) });
  }
});

app.listen(PORT, () => {
  console.log(AI_NAME + " backend running on port " + PORT);
});
