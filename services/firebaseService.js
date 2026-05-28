const admin = require("firebase-admin");

const serviceAccount = require("../firebase-key.json");

admin.initializeApp({
    credential: admin.credential.cert(serviceAccount)
});

const db = admin.firestore();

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

module.exports = { saveTasks };
async function getAllTasks() {

    const snapshot = await db.collection("tasks").get();

    const tasks = [];

    snapshot.forEach(doc => {

        tasks.push({
            id: doc.id,
            ...doc.data()
        });
    });

    return tasks;
}
async function updateTaskStatus(taskId, status) {

    await db.collection("tasks").doc(taskId).update({
        status
    });

    return true;
}
async function deleteTask(taskId) {

    await db.collection("tasks").doc(taskId).delete();

    return true;
}
module.exports = {
    saveTasks,
    getAllTasks,
    updateTaskStatus,
    deleteTask
};