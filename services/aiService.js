const { GoogleGenAI } = require("@google/genai");

async function withRetry(fn, retries = 6, delayMs = 5000) {
  for (let i = 0; i < retries; i++) {
    try {
      return await fn();
    } catch (err) {
      const is503 = err?.message?.includes("503") || err?.message?.includes("UNAVAILABLE");
      if (is503 && i < retries - 1) {
        const waitTime = delayMs * (i + 1); // increases each attempt
        console.log(`  Gemini overloaded, retrying in ${waitTime/1000}s... (attempt ${i + 2}/${retries})`);
        await new Promise((res) => setTimeout(res, waitTime));
      } else {
        throw err;
      }
    }
  }
}

async function extractTasks(transcript) {

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY,
  });

  const prompt = [
    "You are an expert meeting assistant analyzing a conversation transcript.",
    "",
    "STEP 1 - Identify all speakers (names before the colon, e.g. Komal Jha: ...)",
    "STEP 2 - Identify who is the ORGANIZER giving instructions",
    "STEP 3 - Identify who is being ASSIGNED tasks",
    "STEP 4 - Extract tasks assigned to each person",
    "",
    "ASSIGNMENT RULES:",
    "- If person A tells person B to do something, owner is person B",
    "- If someone says you should, can you, please do, your task is, the person being spoken TO is the owner",
    "- If someone says I will, I'll, I can do, that speaker is the owner",
    "- Use the EXACT full name as it appears in the transcript",
    "- Only use Unassigned if truly impossible to determine",
    "",
    "TASK RULES:",
    "- Maximum 15 words per task, be specific and descriptive",
    "- Include context like client name, platform, or feature if mentioned",
    "- Start with a verb like Create, Watch, Research, Review, Build",
    "- No filler words",
    "- ONLY include clear, explicit action items — skip small talk, acknowledgements, and vague mentions",
    "- If someone just says 'okay', 'noted', 'I'll check', without a clear deliverable, SKIP it",
    "- A task must have a clear owner AND a clear deliverable to be included",
    "",
    "GROUPING RULES:",
    "- If the same person has multiple tasks on the same topic, COMBINE them into one task",
    "- For example: 'Post hiring JD', 'Review hiring pipeline', 'Follow up with recruiter' → 'Drive end-to-end hiring process including JD, pipeline review and recruiter follow-up'",
    "- Maximum 3 tasks per person unless they are clearly distinct topics",
    "- Prefer fewer, more meaningful tasks over many small ones",
    "",
    "IGNORE THESE:",
    "- Tasks that were already completed in a previous meeting",
    "- Observations or status updates with no action needed",
    "- Anything that is just a question with no assigned follow-up",
    "- Administrative trivia like checking calendar invites or attendance reasons",
    "",
    "DEADLINE RULES:",
    "- Extract exact dates or timeframes mentioned",
    "- If none, use Not specified",
    "",
    "Return ONLY valid JSON array, no markdown:",
    '[{"owner":"Exact Name","task":"Short verb-first task","deadline":"date or Not specified"}]',
    "",
    "Transcript:",
    transcript,
].join("\n");

  return await withRetry(async () => {

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
    });

    const text = response.text;
    const cleanedText = text
      .replace(/```json/g, "")
      .replace(/```/g, "")
      .trim();

    return JSON.parse(cleanedText);
  });
}

module.exports = extractTasks;