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

  // Split owners into chunks of 10 owners per message
  const ownerEntries = Object.entries(tasksByOwner);
  const chunks = [];
  for (let i = 0; i < ownerEntries.length; i += 10) {
    chunks.push(ownerEntries.slice(i, i + 10));
  }

  for (let i = 0; i < chunks.length; i++) {
    const part = chunks.length > 1 ? ` — Part ${i + 1}/${chunks.length}` : "";
    const blocks = [
      {
        type: "header",
        text: { type: "plain_text", text: `📋 Meeting Tasks${part}`, emoji: true },
      },
      {
        type: "section",
        text: {
          type: "mrkdwn",
          text: `*Meeting:* ${meetingTitle}\n*Total Tasks:* ${tasks.length}`,
        },
      },
      { type: "divider" },
    ];

    for (const [owner, ownerTasks] of chunks[i]) {
      // Owner name as a bold section
      const taskList = ownerTasks.map((t) => {
        const deadline = t.deadline && t.deadline !== "Not specified"
          ? `  ⏰ *${t.deadline}*`
          : "";
        return `• ${t.task}${deadline}`;
      }).join("\n");

      blocks.push({
        type: "section",
        text: {
          type: "mrkdwn",
          text: `*👤 ${owner}*\n${taskList}`,
        },
      });
      blocks.push({ type: "divider" });
    }

    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ blocks }),
    });

    if (!response.ok) throw new Error("Slack error: " + response.status);
    console.log(`  ✅ Part ${i + 1} posted`);

    if (i < chunks.length - 1) {
      await new Promise((res) => setTimeout(res, 500));
    }
  }

  console.log(`  ✅ ${tasks.length} tasks posted to Slack`);
}

module.exports = { postTasksToChannel };