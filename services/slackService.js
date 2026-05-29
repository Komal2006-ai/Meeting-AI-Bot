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

  const ownerEntries = Object.entries(tasksByOwner);
  const chunks = [];
  for (let i = 0; i < ownerEntries.length; i += 10) {
    chunks.push(ownerEntries.slice(i, i + 10));
  }

  for (let i = 0; i < chunks.length; i++) {
    const part = chunks.length > 1 ? ` — Part ${i + 1}/${chunks.length}` : "";

    // Build table text with fixed width columns
    const COL1 = 22;
    const COL2 = 45;
    const COL3 = 12;

    function pad(str, len) {
      str = str || "";
      return str.length > len ? str.substring(0, len - 1) + "…" : str.padEnd(len);
    }

    const header = `${pad("Assignee", COL1)}${pad("Task", COL2)}${pad("Deadline", COL3)}`;
    const divider = "─".repeat(COL1 + COL2 + COL3);

    const rows = chunks[i].flatMap(([owner, ownerTasks]) =>
      ownerTasks.map((t, idx) => {
        const name = idx === 0 ? owner : "";
        const deadline = t.deadline && t.deadline !== "Not specified" ? t.deadline : "—";
        return `${pad(name, COL1)}${pad(t.task, COL2)}${pad(deadline, COL3)}`;
      })
    ).join("\n");

    const tableText = `\`\`\`\n${header}\n${divider}\n${rows}\n\`\`\``;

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
              text: `*Meeting:* ${meetingTitle}\n*Total Tasks:* ${tasks.length}`,
            },
          },
          { type: "divider" },
          {
            type: "section",
            text: {
              type: "mrkdwn",
              text: tableText,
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

  console.log(`  ✅ ${tasks.length} tasks posted in table format`);
}

module.exports = { postTasksToChannel };