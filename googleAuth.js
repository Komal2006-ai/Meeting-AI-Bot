const { google } = require("googleapis");

const scopes = [
  "https://www.googleapis.com/auth/documents.readonly",
  "https://www.googleapis.com/auth/drive.readonly"
];

// Don't create it immediately — create it on demand
function createOAuthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    "http://localhost:3001/auth/google/callback"
  );
}

module.exports = { createOAuthClient, scopes };