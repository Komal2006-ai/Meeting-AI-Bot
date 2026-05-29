require("dotenv").config();

const express = require("express");
const { google } = require("googleapis");
const cron = require("node-cron");
const { postTasksToChannel } = require("./services/slackService");
const extractTasks = require("./services/aiService");
const {
  saveUserTokens,
  getUserTokens,
  getAllUserTokens,
  isDocProcessed,
  markDocProcessed,
} = require("./services/firebaseService");

const app = express();
app.use(express.json());

const scopes = [
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/documents.readonly",
];

function createOAuthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

app.get("/auth/google", (req, res) => {
  const userId = req.query.user;
  if (!userId) return res.status(400).send("❌ Missing ?user= parameter.");

  const oauth2Client = createOAuthClient();
  const url = oauth2Client.generateAuthUrl({
    access_type: "offline",
    prompt: "consent",
    scope: scopes,
    state: userId,
  });
  res.redirect(url);
});

app.get("/auth/google/callback", async (req, res) => {
  try {
    const userId = req.query.state;
    if (!userId) return res.status(400).send("❌ Missing user state");

    const oauth2Client = createOAuthClient();
    const { tokens } = await oauth2Client.getToken(req.query.code);
    await saveUserTokens(userId, tokens);

    console.log(`✓ Tokens saved for user: ${userId}`);
    res.send(`✅ Google Login Success for ${userId}! You can close this tab.`);
  } catch (error) {
    console.log(error);
    res.status(500).json({ error: error.message });
  }
});

// ─────────────────────────────────────────────
// PROCESS ONE USER'S DRIVE
// FIX: added `forceReprocess` flag for manual trigger
// ─────────────────────────────────────────────
async function processUserDrive(userId, tokens, checkRecent = false, forceReprocess = false) {
  const oauth2Client = createOAuthClient();
  oauth2Client.setCredentials(tokens);

  oauth2Client.on("tokens", async (newTokens) => {
    const merged = { ...tokens, ...newTokens };
    await saveUserTokens(userId, merged);
    console.log(`  ✓ Refreshed tokens saved for ${userId}`);
  });

  const drive = google.drive({ version: "v3", auth: oauth2Client });
  const docs = google.docs({ version: "v1", auth: oauth2Client });

  let query = "mimeType='application/vnd.google-apps.document' and trashed=false";
  if (checkRecent) {
    const since = new Date(Date.now() - 35 * 60 * 1000).toISOString();
    query += ` and (modifiedTime > '${since}' or createdTime > '${since}')`;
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
  console.log(`  [${userId}] Files found: ${files.length}`);

  if (!files.length) {
    console.log(`  [${userId}] No docs found — skipping.`);
    return null;
  }

  let transcriptText = "";
  let meetingFile = null;

  for (const file of files) {
    // FIX: skip dedup check when forceReprocess is true (manual trigger)
    if (!forceReprocess && (await isDocProcessed(file.id))) {
      console.log(`  [${userId}] Already processed "${file.name}" — skipping.`);
      continue;
    }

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
          console.log(`  [${userId}] ✓ Found transcript: "${file.name}"`);
          meetingFile = file;
          transcriptText = tabText;
          break;
        }
      }
      if (transcriptText) break;
    } catch (err) {
      console.log(`  [${userId}] ✗ Error reading "${file.name}": ${err.message}`);
    }
  }

  if (!transcriptText?.trim()) {
    console.log(`  [${userId}] No valid transcript found in any doc.`);
    return null;
  }

  const tasks = await extractTasks(transcriptText);
  console.log(`  [${userId}] AI extracted ${tasks.length} tasks.`);

  // FIX: only mark processed AFTER both steps succeed, and only if tasks exist
  if (!tasks.length) {
    console.log(`  [${userId}] ⚠️  No tasks extracted — NOT marking as processed so it retries next time.`);
    return null;
  }

  await postTasksToChannel(meetingFile.name, tasks); // if this throws, markDocProcessed won't run
  await markDocProcessed(meetingFile.id, meetingFile.name);

  return { fileName: meetingFile.name, tasks };
}

// ─────────────────────────────────────────────
// PROCESS ALL USERS
// FIX: pass forceReprocess flag through
// ─────────────────────────────────────────────
async function processAllUsers(checkRecent = false, forceReprocess = false) {
  const users = await getAllUserTokens();

  if (!users.length) {
    console.log("  No users logged in yet.");
    return;
  }

  console.log(`  Processing ${users.length} user(s)... [forceReprocess=${forceReprocess}]`);

  for (const { userId, tokens } of users) {
    try {
      console.log(`\n  Checking drive for: ${userId}`);
      const result = await processUserDrive(userId, tokens, checkRecent, forceReprocess);
      if (result) {
        console.log(`  ✅ [${userId}] Posted ${result.tasks.length} tasks from "${result.fileName}"`);
      }
    } catch (err) {
      console.log(`  ✗ [${userId}] Error: ${err.message}`);
    }
  }
}

// ─────────────────────────────────────────────
// SCHEDULER — every 30 mins, 9am-8pm, Mon-Fri IST
// Normal mode: dedup ON, no force
// ─────────────────────────────────────────────
cron.schedule("*/30 3-14 * * 1-5", async () => {
  const now = new Date();
  const istHour = (now.getUTCHours() + 5) % 24;
  const istMinute = (now.getUTCMinutes() + 30) % 60;
  console.log(`\n⏰ Scheduler running at ${istHour}:${String(istMinute).padStart(2, "0")} IST`);

  try {
    await processAllUsers(true, false); // checkRecent=true, forceReprocess=false
  } catch (err) {
    console.log("  ✗ Scheduler error:", err.message);
  }
}, { timezone: "Asia/Kolkata" });

// ─────────────────────────────────────────────
// MANUAL TRIGGER — /fetch-transcript
// ?force=true  → reprocess even already-processed docs (for testing)
// ?force=false → normal dedup (default)
// ─────────────────────────────────────────────
app.get("/fetch-transcript", async (req, res) => {
  try {
    const forceReprocess = req.query.force === "true";
    console.log(`\n🔧 Manual trigger [force=${forceReprocess}]`);
    await processAllUsers(false, forceReprocess);
    res.json({ success: true, message: "All users processed", forceReprocess });
  } catch (error) {
    console.log(error);
    res.status(500).json({ error: error.message });
  }
});

app.get("/list-users", async (req, res) => {
  try {
    const users = await getAllUserTokens();
    res.json({ users: users.map(u => u.userId) });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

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

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  console.log(`🚀 Server running on port ${PORT}`);
  console.log("⏰ Scheduler active: every 30 mins, 9am-8pm IST, Mon-Fri");
});