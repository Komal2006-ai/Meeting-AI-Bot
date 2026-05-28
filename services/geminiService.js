const { GoogleGenerativeAI } = require("@google/generative-ai");

const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);

async function extractTasks(transcript) {

    const model = genAI.getGenerativeModel({
        model: "gemini-1.5-flash-latest"
    });

    const prompt = `
    Extract ONLY actionable tasks from this meeting transcript.

    Return ONLY JSON array format like:
    [
      {
        "owner": "",
        "task": "",
        "deadline": ""
      }
    ]

    Rules:
    - Ignore greetings
    - Ignore casual conversation
    - Ignore explanations
    - Extract only assigned work/tasks
    - Return ONLY JSON

    Transcript:
    ${transcript}
    `;

    const result = await model.generateContent(prompt);

    const response = await result.response;

    const text = response.text();

    const cleanedText = text
        .replace(/```json/g, "")
        .replace(/```/g, "")
        .trim();

    return JSON.parse(cleanedText);
}

module.exports = extractTasks;