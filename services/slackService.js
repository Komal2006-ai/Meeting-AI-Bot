require("dotenv").config();

async function postTasksToChannel(meetingTitle, tasks) {
  const webhookUrl = process.env.SLACK_WEBHOOK_URL;
  if (!webhookUrl) throw new Error("SLACK_WEBHOOK_URL not set in .env");
  if (!tasks.length) { console.log("  No tasks to post."); return; }

  // Helper: create a rich_text table cell
  function cell(text, bold = false) {
    return {
      type: "rich_text_section",
      elements: [
        {
          type: "text",
          text: text || "—",
          ...(bold ? { style: { bold: true } } : {}),
        },
      ],
    };
  }

  // Build table rows: header + one row per task
  const headerRow = {
    type: "rich_text_table_row",
    cells: [cell("Assignee", true), cell("Task", true), cell("Deadline", true)],
  };

  const dataRows = tasks.map((t) => ({
    type: "rich_text_table_row",
    cells: [
      cell(t.owner || "Unassigned"),
      cell(t.task),
      cell(t.deadline && t.deadline !== "Not specified" ? t.deadline : "—"),
    ],
  }));

  // Slack rich_text_table supports max ~100 rows; chunk if needed
  const CHUNK_SIZE = 50;
  const rowChunks = [];
  for (let i = 0; i < dataRows.length; i += CHUNK_SIZE) {
    rowChunks.push(dataRows.slice(i, i + CHUNK_SIZE));
  }

  for (let i = 0; i < rowChunks.length; i++) {
    const part = rowChunks.length > 1 ? ` — Part ${i + 1}/${rowChunks.length}` : "";

    const payload = {
      blocks: [
        {
          type: "header",
          text: { type: "plain_text", text: `📋 Meeting Tasks${part}`, emoji: true },
        },
        {
          type: "section",
          text: {
            type: "mrkdwn",
            text: `*Meeting:* ${meetingTitle}   *Total Tasks:* ${tasks.length}`,
          },
        },
        { type: "divider" },
        {
          // Native Slack table block
          type: "rich_text",
          elements: [
            {
              type: "rich_text_table",
              columns: 3,                  // must match number of cells per row
              border: 1,                   // 0 = no border, 1 = bordered (like the screenshot)
              elements: [headerRow, ...rowChunks[i]],
            },
          ],
        },
      ],
    };

    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!response.ok) {
      const errText = await response.text();
      throw new Error(`Slack error ${response.status}: ${errText}`);
    }

    console.log(`  ✅ Part ${i + 1} posted (${rowChunks[i].length} tasks)`);

    if (i < rowChunks.length - 1) {
      await new Promise((res) => setTimeout(res, 500));
    }
  }

  console.log(`  ✅ ${tasks.length} tasks posted as native Slack table`);
}

module.exports = { postTasksToChannel };