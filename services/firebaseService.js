const admin = require("firebase-admin");

const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT);

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount)
});

const db = admin.firestore();

// ─────────────────────────────────────────────
// TOKEN FUNCTIONS
// ─────────────────────────────────────────────
async function saveUserTokens(userId, tokens) {
  await db.collection("user_tokens").doc(userId).set({
    tokens,
    updatedAt: new Date()
  });
  console.log(`✓ Tokens saved for user: ${userId}`);
}

async function getUserTokens(userId) {
  const doc = await db.collection("user_tokens").doc(userId).get();
  if (!doc.exists) return null;
  return doc.data().tokens;
}

async function getAllUserTokens() {
  const snapshot = await db.collection("user_tokens").get();
  const users = [];
  snapshot.forEach(doc => {
    users.push({ userId: doc.id, tokens: doc.data().tokens });
  });
  return users;
}

// ─────────────────────────────────────────────
// PROCESSED DOCS FUNCTIONS (replaces processed.json)
// ─────────────────────────────────────────────
async function isDocProcessed(fileId) {
  const doc = await db.collection("processed_docs").doc(fileId).get();
  return doc.exists;
}

async function markDocProcessed(fileId, fileName) {
  await db.collection("processed_docs").doc(fileId).set({
    fileName,
    processedAt: new Date()
  });
}

// ─────────────────────────────────────────────
// TASK FUNCTIONS
// ─────────────────────────────────────────────
async function saveTasks(tasks) {
  for (const task of tasks) {
    await db.collection("tasks").add({
      owner: task.owner,
      task: task.task,
      deadline: task.deadline,
      status: "pending",
      createdAt: new Date()
    });
  }
  console.log("Tasks saved to Firebase");
}

async function getAllTasks() {
  const snapshot = await db.collection("tasks").get();
  const tasks = [];
  snapshot.forEach(doc => {
    tasks.push({ id: doc.id, ...doc.data() });
  });
  return tasks;
}

async function updateTaskStatus(taskId, status) {
  await db.collection("tasks").doc(taskId).update({ status });
  return true;
}

async function deleteTask(taskId) {
  await db.collection("tasks").doc(taskId).delete();
  return true;
}

module.exports = {
  saveUserTokens,
  getUserTokens,
  getAllUserTokens,
  isDocProcessed,
  markDocProcessed,
  saveTasks,
  getAllTasks,
  updateTaskStatus,
  deleteTask
};