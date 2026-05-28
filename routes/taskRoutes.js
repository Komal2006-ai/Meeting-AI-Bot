const express = require("express");

const router = express.Router();

const {
    getAllTasks,
    updateTaskStatus,
    deleteTask
} = require("../services/firebaseService");


// GET ALL TASKS
router.get("/", async (req, res) => {

    const tasks = await getAllTasks();

    res.json(tasks);
});


// UPDATE STATUS
router.patch("/:id", async (req, res) => {

    const taskId = req.params.id;

    const { status } = req.body;

    await updateTaskStatus(taskId, status);

    res.json({
        success: true
    });
});


// DELETE TASK
router.delete("/:id", async (req, res) => {

    const taskId = req.params.id;

    await deleteTask(taskId);

    res.json({
        success: true
    });
});

module.exports = router;