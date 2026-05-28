const { google } = require("googleapis");
const { oauth2Client } = require("./googleAuth");

async function fetchTranscript(docId, tokens) {
  // Step 4: use the logged-in user’s tokens from session
  oauth2Client.setCredentials(tokens);

  const docs = google.docs({
    version: "v1",
    auth: oauth2Client,
  });

  const response = await docs.documents.get({
    documentId: docId,
  });

  const content = response.data.body.content;
  let transcript = "";

  content.forEach(item => {
    if (item.paragraph) {
      item.paragraph.elements.forEach(el => {
        if (el.textRun) {
          transcript += el.textRun.content;
        }
      });
    }
  });

  return transcript;
}

module.exports = fetchTranscript;