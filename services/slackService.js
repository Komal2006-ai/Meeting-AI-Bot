require("dotenv").config();

async function postTasksToChannel(meetingTitle, tasks) {
  const webhookUrl = process.env.SLACK_WEBHOOK_URL;
  if (!webhookUrl) throw new Error("SLACK_WEBHOOK_URL not set in .env");
  if (!tasks.length) { console.log("  No tasks to post."); return; }

  // Group tasks by owner
  const tasksByOwner = {};
  for (const task of tasks) {
    const owner = task.owner || "Unassigned";
    if (!tasksByOwner[owner]) tasksByOwner[owner] = [];
    tasksByOwner[owner].push(task);
  }

  // Build table rows
  const header = `*Assignee*\t\t*Task*\t\t\t\t\t*Deadline*`;
  const divider = `─────────────────────────────────────────────────`;

  const rows = Object.entries(tasksByOwner).map(([owner, ownerTasks]) => {
    return ownerTasks.map((t, i) => {
      const name = i === 0 ? `*${owner}*` : ``;
      const deadline = t.deadline && t.deadline !== "Not specified" ? t.deadline : "—";
      return `${name}\n> ${t.task}\t\t_${deadline}_`;
    }).join("\n");
  }).join("\n\n");

  const chunks = [];
  const allRows = Object.entries(tasksByOwner);
  let currentChunk = [];
  let currentCount = 0;

  for (const [owner, ownerTasks] of allRows) {
    currentChunk.push({ owner, ownerTasks });
    currentCount += ownerTasks.length;
    if (currentCount >= 20) {
      chunks.push(currentChunk);
      currentChunk = [];
      currentCount = 0;
    }
  }
  if (currentChunk.length) chunks.push(currentChunk);

  for (let i = 0; i < chunks.length; i++) {
    const part = chunks.length > 1 ? ` — Part ${i + 1}/${chunks.length}` : "";
    const chunkRows = chunks[i].map(({ owner, ownerTasks }) => {
      return ownerTasks.map((t, idx) => {
        const deadline = t.deadline && t.deadline !== "Not specified" ? `⏰ ${t.deadline}` : "—";
        if (idx === 0) {
          return `*${owner}*\n>📌 ${t.task}\n>_${deadline}_`;
        }
        return `>📌 ${t.task}\n>_${deadline}_`;
      }).join("\n");
    }).join("\n\n");

    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        blocks: [
          {
            type: "header",
            text: { type: "plain_text", text: `📋 Meeting Tasks${part}`, emoji: true },
          },
          {
            type: "section",
            text: {
              type: "mrkdwn",
              text: `*Meeting:* ${meetingTitle} — *${tasks.length} tasks found*`,
            },
          },
          { type: "divider" },
          {
            type: "section",
            text: {
              type: "mrkdwn",
              text: `*👤 Assignee → Tasks*`,
            },
          },
          { type: "divider" },
          {
            type: "section",
            text: {
              type: "mrkdwn",
              text: chunkRows,
            },
          },
        ],
      }),
    });

    if (!response.ok) throw new Error("Slack error: " + response.status);
    console.log(`  ✅ Part ${i + 1} posted`);

    if (i < chunks.length - 1) {
      await new Promise((res) => setTimeout(res, 500));
    }
  }

  console.log(`  ✅ ${tasks.length} tasks posted to Slack in tabular format`);
}

module.exports = { postTasksToChannel };