// @ts-nocheck
require("dotenv").config();
const express = require("express");
const cors = require("cors");

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json({ limit: "10mb" }));

app.get("/api/health", (req, res) => {
  res.json({ status: "ok", service: "BALOCH AI Backend" });
});

app.post("/api/chat", async (req, res) => {
  try {
    const { message } = req.body || {};
    if (!message) return res.status(400).json({ error: "Message required" });

    const apiKey = process.env.AI_API_KEY;
    if (!apiKey) return res.status(500).json({ error: "API key missing in backend" });

    // ✅ نیا ماڈل
    const model = "gemini-3.5-flash-lite";
    const url = "https://generativelanguage.googleapis.com/v1beta/models/" + model + ":generateContent";

    const response = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": apiKey
      },
      body: JSON.stringify({
        contents: [{ parts: [{ text: message }] }]
      })
    });

    const data = await response.json();

    // ✅ اگر API نے کوئی ایرر دیا ہے تو اسے واضح طور پر دکھائیں
    if (!response.ok) {
      return res.status(500).json({
        error: "Gemini API error",
        details: data
      });
    }

    // ✅ جواب نکالیں (کچھ جوابات میں parts خالی ہو سکتے ہیں)
    const reply =
      (data.candidates &&
        data.candidates[0] &&
        data.candidates[0].content &&
        data.candidates[0].content.parts &&
        data.candidates[0].content.parts[0] &&
        data.candidates[0].content.parts[0].text) ||
      "No reply from Gemini. (Yeh content moderation ya khaali response ki wajah se ho sakta hai)";

    res.json({ reply });
  } catch (err) {
    res.status(500).json({ error: "Server error", details: String(err) });
  }
});

app.listen(PORT, () => console.log("BALOCH AI backend running on port " + PORT));
