require("dotenv").config();

const express = require("express");
const { google } = require("googleapis");
const fs = require("fs");
const cron = require("node-cron");
const { postTasksToChannel } = require("./services/slackService");
const extractTasks = require("./services/aiService");

const app = express();
app.use(express.json());

const TOKEN_PATH = "./tokens.json";

const PROCESSED_PATH = "./processed.json";

function getProcessedDocs() {
  if (!fs.existsSync(PROCESSED_PATH)) return {};
  return JSON.parse(fs.readFileSync(PROCESSED_PATH));
}

function markDocAsProcessed(fileId, fileName) {
  const processed = getProcessedDocs();
  processed[fileId] = { fileName, processedAt: new Date().toISOString() };
  fs.writeFileSync(PROCESSED_PATH, JSON.stringify(processed, null, 2));
}

function isAlreadyProcessed(fileId) {
  const processed = getProcessedDocs();
  return !!processed[fileId];
}

// GOOGLE OAUTH CLIENT
const oauth2Client = new google.auth.OAuth2(
  process.env.GOOGLE_CLIENT_ID,
  process.env.GOOGLE_CLIENT_SECRET,
  process.env.GOOGLE_REDIRECT_URI
);

// Bootstrap tokens from env on cloud (no tokens.json needed)
if (!fs.existsSync(TOKEN_PATH) && process.env.GOOGLE_REFRESH_TOKEN) {
  const tokens = { refresh_token: process.env.GOOGLE_REFRESH_TOKEN };
  oauth2Client.setCredentials(tokens);
  fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens, null, 2));
  console.log("✓ Tokens seeded from env");
}

const scopes = [
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/documents.readonly",
];

// ─────────────────────────────────────────────
// CORE LOGIC — reusable by both route and scheduler
// ─────────────────────────────────────────────
async function processMeetingTranscript(checkRecent = false) {
  if (!fs.existsSync(TOKEN_PATH)) throw new Error("Not logged in.");

  const tokens = JSON.parse(fs.readFileSync(TOKEN_PATH));
  oauth2Client.setCredentials(tokens);

  const drive = google.drive({ version: "v3", auth: oauth2Client });
  const docs = google.docs({ version: "v1", auth: oauth2Client });

  // Build query — if checkRecent, only look at docs from last 35 mins
  let query = "mimeType='application/vnd.google-apps.document' and trashed=false";
  if (checkRecent) {
    const since = new Date(Date.now() - 35 * 60 * 1000).toISOString();
    query += ` and modifiedTime > '${since}'`;
  }

  const response = await drive.files.list({
    q: query,
    fields: "files(id, name, createdTime, modifiedTime)",
    orderBy: "createdTime desc",
    pageSize: 10,
    includeItemsFromAllDrives: true,
    supportsAllDrives: true,
    corpora: "allDrives",
  });

  const files = response.data.files;
  console.log(`Files found: ${files.map(f => f.name)}`);

  if (!files.length) {
    console.log("  No new docs in last 35 mins — skipping.");
    return null;
  }

  // Find doc with transcript content
  let transcriptText = "";
  let meetingFile = null;

  for (const file of files) {
    try {
      const doc = await docs.documents.get({
        documentId: file.id,
        includeTabsContent: true,
      });

      const tabs = doc.data.tabs || [];
      for (const tab of tabs) {
        const tabContent = tab.documentTab?.body?.content || [];
        const tabText = extractTextFromContent(tabContent);
        const speakerPattern = /[A-Z][a-z]+ [A-Z][a-z]+:/;

        if (tabText.length > 500 && speakerPattern.test(tabText)) {
          console.log(`  ✓ Found transcript in: "${file.name}"`);
          meetingFile = file;
          transcriptText = tabText;
          break;
        }
      }
      if (transcriptText) break;
    } catch (err) {
      console.log(`  ✗ Error reading "${file.name}": ${err.message}`);
    }
  }

  // Fallback: read body of latest doc
  if (!transcriptText && !checkRecent) {
    console.log("  No transcript tab found, reading latest doc body...");
    meetingFile = files[0];
    const doc = await docs.documents.get({ documentId: meetingFile.id });
    transcriptText = extractTextFromContent(doc.data.body.content);
  }

 if (!transcriptText?.trim()) return null;

  // ── DUPLICATE CHECK ──
  if (isAlreadyProcessed(meetingFile.id)) {
    console.log(`  ⏭ Already processed "${meetingFile.name}" — skipping.`);
    return null;
  }

  const tasks = await extractTasks(transcriptText);
  await postTasksToChannel(meetingFile.name, tasks);

  // Mark as processed so we never post this doc again
  markDocAsProcessed(meetingFile.id, meetingFile.name);

  return { fileName: meetingFile.name, tasks };
}

// ─────────────────────────────────────────────
// SCHEDULER — every 30 mins, 9am-8pm, Mon-Fri IST
// ─────────────────────────────────────────────
// IST = UTC+5:30 → 9am IST = 3:30 UTC, 8pm IST = 14:30 UTC
// Cron: minute hour * * day (0=Sun, 1=Mon ... 5=Fri)
cron.schedule("*/30 3-14 * * 1-5", async () => {
  const now = new Date();
  const istHour = (now.getUTCHours() + 5) % 24;
  const istMinute = (now.getUTCMinutes() + 30) % 60;
  const istTime = `${istHour}:${String(istMinute).padStart(2, "0")}`;

  console.log(`\n⏰ Scheduler running at ${istTime} IST`);

  try {
    const result = await processMeetingTranscript(true);
    if (result) {
      console.log(`  ✅ Scheduler posted ${result.tasks.length} tasks from "${result.fileName}"`);
    } else {
      console.log("  ⏭ No new transcript found — skipping.");
    }
  } catch (err) {
    console.log("  ✗ Scheduler error:", err.message);
  }
}, {
  timezone: "Asia/Kolkata"
});

// ─────────────────────────────────────────────
// LOGIN ROUTE
// ─────────────────────────────────────────────
app.get("/auth/google", (req, res) => {
  const url = oauth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: scopes,
  });
  res.redirect(url);
});

// ─────────────────────────────────────────────
// CALLBACK ROUTE
// ─────────────────────────────────────────────
app.get("/auth/google/callback", async (req, res) => {
  try {
    const { tokens } = await oauth2Client.getToken(req.query.code);
    oauth2Client.setCredentials(tokens);
    fs.writeFileSync(TOKEN_PATH, JSON.stringify(tokens, null, 2));
    console.log("✓ Tokens saved to tokens.json");
    res.send("✅ Google Login Success!");
  } catch (error) {
    console.log(error);
    res.status(500).json({ error: error.message });
  }
});

// ─────────────────────────────────────────────
// LIST DOCS
// ─────────────────────────────────────────────
app.get("/list-docs", async (req, res) => {
  try {
    if (!fs.existsSync(TOKEN_PATH)) {
      return res.status(401).json({ error: "Not logged in." });
    }
    const tokens = JSON.parse(fs.readFileSync(TOKEN_PATH));
    oauth2Client.setCredentials(tokens);
    const drive = google.drive({ version: "v3", auth: oauth2Client });

    const response = await drive.files.list({
      q: "mimeType='application/vnd.google-apps.document' and trashed=false",
      fields: "files(id, name, createdTime)",
      orderBy: "createdTime desc",
      pageSize: 20,
      includeItemsFromAllDrives: true,
      supportsAllDrives: true,
      corpora: "allDrives",
    });

    res.json(response.data.files);
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// ─────────────────────────────────────────────
// FETCH TRANSCRIPT (manual trigger)
// ─────────────────────────────────────────────
app.get("/fetch-transcript", async (req, res) => {
  try {
    const result = await processMeetingTranscript(false);
    if (!result) {
      return res.json({ success: false, message: "No transcript found" });
    }
    res.json({ success: true, ...result });
  } catch (error) {
    console.log(error);
    res.status(500).json({ error: error.message });
  }
});

// ─────────────────────────────────────────────
// Helper — extract text from doc content
// ─────────────────────────────────────────────
function extractTextFromContent(content) {
  let text = "";
  for (const item of content) {
    if (item.paragraph) {
      for (const el of item.paragraph.elements) {
        if (el.textRun) text += el.textRun.content;
      }
    }
    if (item.table) {
      for (const row of item.table.tableRows) {
        for (const cell of row.tableCells) {
          text += extractTextFromContent(cell.content);
        }
      }
    }
  }
  return text;
}

// SERVER
const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
  console.log("⏰ Scheduler active: every 30 mins, 9am-8pm IST, Mon-Fri");
});