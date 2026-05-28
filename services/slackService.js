require("dotenv").config();

async function postTasksToChannel(meetingTitle, tasks) {
  const webhookUrl = process.env.SLACK_WEBHOOK_URL;
  if (!webhookUrl) throw new Error("SLACK_WEBHOOK_URL not set in .env");
  if (!tasks.length) { console.log("  No tasks to post."); return; }

  const taskLines = tasks.map((t, i) => {
    const assignee = t.owner || "Unassigned";
    const deadline = t.deadline && t.deadline !== "Not specified" ? `   ⏰ ${t.deadline}` : "";
    return `*${i + 1}. ${t.task}*\n   👤 ${assignee}${deadline}`;
  }).join("\n\n");

  const response = await fetch(webhookUrl, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      blocks: [
        {
          type: "header",
          text: { type: "plain_text", text: "📋 Meeting Tasks", emoji: true },
        },
        {
          type: "section",
          text: { type: "mrkdwn", text: `*Meeting:* ${meetingTitle} — *${tasks.length} tasks found*` },
        },
        { type: "divider" },
        {
          type: "section",
          text: { type: "mrkdwn", text: taskLines },
        },
      ],
    }),
  });

  if (!response.ok) throw new Error("Slack error: " + response.status);
  console.log(`  ✅ ${tasks.length} tasks posted to Slack`);
}

module.exports = { postTasksToChannel };