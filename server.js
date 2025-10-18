// server.js
// Local MCP-style Gmail tool server — Node.js 22 compatible version
// Authorizes via Google OAuth and fetches recent Gmail messages (metadata only).

const express = require("express");
const { google } = require("googleapis");
const fs = require("fs");
const path = require("path");
const dotenv = require("dotenv");
const open = require("open").default; // ✅ fix for Node 22 / open@9.x

dotenv.config();

const PORT = process.env.PORT || 3000;
const CLIENT_ID = process.env.GOOGLE_CLIENT_ID;
const CLIENT_SECRET = process.env.GOOGLE_CLIENT_SECRET;
const REDIRECT_URI = process.env.GOOGLE_REDIRECT_URI || `http://localhost:${PORT}/oauth2callback`;
const DEFAULT_QUERY = process.env.DEFAULT_QUERY || "in:inbox category:primary";
const TOKEN_PATH = path.join(__dirname, "token.json");

// Debug print
console.log("✅ Loaded .env config:");
console.log("CLIENT_ID:", CLIENT_ID ? "OK" : "MISSING");
console.log("CLIENT_SECRET:", CLIENT_SECRET ? "OK" : "MISSING");
console.log("REDIRECT_URI:", REDIRECT_URI);

if (!CLIENT_ID || !CLIENT_SECRET) {
  console.error("❌ Missing GOOGLE_CLIENT_ID or GOOGLE_CLIENT_SECRET in .env");
  process.exit(1);
}

const app = express();
app.use(express.json());

function getOAuth2Client() {
  return new google.auth.OAuth2(CLIENT_ID, CLIENT_SECRET, REDIRECT_URI);
}

function loadTokens(oAuth2Client) {
  if (fs.existsSync(TOKEN_PATH)) {
    const tokens = JSON.parse(fs.readFileSync(TOKEN_PATH, "utf8"));
    oAuth2Client.setCredentials(tokens);
    return true;
  }
  return false;
}

async function saveTokens(tokens) {
  fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens, null, 2), "utf8");
}

// 1️⃣ Start OAuth flow
app.get("/auth", async (_req, res) => {
  try {
    const oAuth2Client = getOAuth2Client();
    const authUrl = oAuth2Client.generateAuthUrl({
      access_type: "offline",
      prompt: "consent",
      scope: ["https://www.googleapis.com/auth/gmail.readonly"],
    });

    console.log(`🔗 Open this URL in your browser if it doesn't auto-open:\n${authUrl}`);

    // Try to open browser automatically
    try {
      await open(authUrl);
    } catch {
      console.warn("⚠️ Could not auto-open browser, please open URL manually.");
    }

    res.status(200).send("OAuth flow started — check your browser to grant access.");
  } catch (err) {
    console.error("OAuth start error:", err.message);
    res.status(500).send("Failed to start OAuth");
  }
});

// 2️⃣ Handle redirect from Google
app.get("/oauth2callback", async (req, res) => {
  const code = req.query.code;
  if (!code) return res.status(400).send("Missing code");
  try {
    const oAuth2Client = getOAuth2Client();
    const { tokens } = await oAuth2Client.getToken(code);
    await saveTokens(tokens);
    console.log("✅ Tokens saved to", TOKEN_PATH);
    res.status(200).send("Authorization successful! You can now call /tools/fetchGmail");
  } catch (err) {
    console.error("OAuth callback error:", err.message);
    res.status(500).send("OAuth error");
  }
});

// 3️⃣ Gmail fetch endpoint (MCP tool)
app.get("/tools/fetchGmail", async (req, res) => {
  const count = Math.min(parseInt(req.query.count || "3", 10), 20);
  const query = (req.query.q || DEFAULT_QUERY).toString();

  try {
    const oAuth2Client = getOAuth2Client();
    const has = loadTokens(oAuth2Client);
    if (!has) {
      return res.status(401).json({
        error: "not_authorized",
        message: "Run /auth first to authorize Gmail access.",
      });
    }

    const gmail = google.gmail({ version: "v1", auth: oAuth2Client });

    const listResp = await gmail.users.messages.list({
      userId: "me",
      q: query,
      maxResults: count,
    });

    const ids = (listResp.data.messages || []).map((m) => m.id);
    if (ids.length === 0) {
      return res.json({ items: [] });
    }

    const items = [];
    for (const id of ids) {
      const m = await gmail.users.messages.get({
        userId: "me",
        id,
        format: "metadata",
        metadataHeaders: ["Subject", "From", "Date"],
      });
      const headers = m.data.payload?.headers || [];
      const h = (n) =>
        headers.find((x) => x.name.toLowerCase() === n.toLowerCase())?.value || "";
      items.push({
        subject: h("Subject"),
        from: h("From"),
        date: h("Date"),
      });
    }

    res.json({ items });
  } catch (err) {
    console.error("Fetch error:", err.message);
    res.status(500).json({ error: "internal_error", message: err.message });
  }
});

// 4️⃣ Health check
app.get("/healthz", (_req, res) => res.status(200).send("ok"));

app.listen(PORT, () => {
  console.log(`🚀 Server running at http://localhost:${PORT}`);
  console.log(`🔑 Authorize Gmail access: http://localhost:${PORT}/auth`);
});
