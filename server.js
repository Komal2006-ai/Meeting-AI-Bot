require("dotenv").config();

const express = require("express");
const { google } = require("googleapis");
const fs = require("fs");
const { postTasksToChannel } = require("./services/slackService");
const extractTasks = require("./services/aiService");

const app = express();
app.use(express.json());

const TOKEN_PATH = "./tokens.json";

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
    res.send("✅ Google Login Success! You can close this tab and call /fetch-transcript");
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
// TEST TAB — debug tab structure of T100 doc
// ─────────────────────────────────────────────
app.get("/test-tab", async (req, res) => {
  try {
    if (!fs.existsSync(TOKEN_PATH)) {
      return res.status(401).json({ error: "Not logged in." });
    }
    const tokens = JSON.parse(fs.readFileSync(TOKEN_PATH));
    oauth2Client.setCredentials(tokens);
    const docs = google.docs({ version: "v1", auth: oauth2Client });

    const doc = await docs.documents.get({
      documentId: "1_ehBll1_LOA7934B4S7sH3S6eMvPXbNF6-SZpLiLZzY",
      includeTabsContent: true,
    });

    const tabs = doc.data.tabs || [];

    res.json({
      tabCount: tabs.length,
      tabs: tabs.map((t, i) => ({
        index: i,
        keys: Object.keys(t),
        documentTabKeys: Object.keys(t.documentTab || {}),
        propertiesKeys: Object.keys(t.documentTab?.properties || {}),
        title: t.documentTab?.properties?.title,
        tabId: t.documentTab?.properties?.tabId,
        contentLength: extractTextFromContent(t.documentTab?.body?.content || []).length,
        preview: extractTextFromContent(t.documentTab?.body?.content || []).substring(0, 200),
      })),
    });
  } catch (error) {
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

// ─────────────────────────────────────────────
// FETCH TRANSCRIPT
// ─────────────────────────────────────────────
app.get("/fetch-transcript", async (req, res) => {
  try {
    if (!fs.existsSync(TOKEN_PATH)) {
      return res.status(401).json({
        error: "Not logged in. Visit http://localhost:3001/auth/google first.",
      });
    }

    const tokens = JSON.parse(fs.readFileSync(TOKEN_PATH));
    oauth2Client.setCredentials(tokens);

    const drive = google.drive({ version: "v3", auth: oauth2Client });
    const docs = google.docs({ version: "v1", auth: oauth2Client });

    // STEP 1 — Find latest docs
    const response = await drive.files.list({
      q: "mimeType='application/vnd.google-apps.document' and trashed=false",
      fields: "files(id, name, createdTime)",
      orderBy: "createdTime desc",
      pageSize: 10,
      includeItemsFromAllDrives: true,
      supportsAllDrives: true,
      corpora: "allDrives",
    });

    const files = response.data.files;
    console.log("Files found:", files.map(f => f.name));

    if (!files.length) {
      return res.json({ success: false, message: "No docs found" });
    }

    // STEP 2 — Find latest doc with transcript content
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

    // STEP 3 — Fallback: read body of latest doc
    if (!transcriptText) {
      console.log("  No transcript tab found, reading latest doc body...");
      meetingFile = files[0];
      const doc = await docs.documents.get({ documentId: meetingFile.id });
      transcriptText = extractTextFromContent(doc.data.body.content);
    }

    if (!transcriptText.trim()) {
      return res.json({ success: false, message: "Transcript is empty" });
    }

    // STEP 4 — Extract tasks with Gemini
    const tasks = await extractTasks(transcriptText);

    // STEP 5 — Post to Slack
    await postTasksToChannel(meetingFile.name, tasks);

    // FINAL RESPONSE
    res.json({
      success: true,
      fileName: meetingFile.name,
      tasks,
    });

  } catch (error) {
    console.log(error);
    res.status(500).json({ error: error.message });
  }
});

// SERVER
app.listen(3001, () => {
  console.log("🚀 Server running on http://localhost:3001");
  console.log("   First time? → http://localhost:3001/auth/google");
});