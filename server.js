const express = require('express');
const dotenv = require('dotenv');
const { GoogleGenAI } = require('@google/genai');
if (require.main === module) {
  dotenv.config();
}

const app = express();
app.use(express.json());
app.use(express.static('public'));

let nextId = 1;
const tasks = [];

app.get('/api/tasks', (req, res) => {
  res.json(tasks);
});

app.post('/api/tasks', (req, res) => {
  const { title, description = '', priority = 'Medium' } = req.body;
  if (!title || !title.trim()) {
    return res.status(400).json({ error: 'Task title is required' });
  }
  const task = {
    id: nextId++,
    title: title.trim(),
    description: description.trim(),
    priority,
    completed: false,
    subtasks: []
  };
  tasks.push(task);
  res.status(201).json(task);
});

app.post('/api/tasks/:id/subtasks/ai', async (req, res) => {
  const task = tasks.find((t) => t.id === Number(req.params.id));
if (!task) {
  return res.status(404).json({ error: 'Task not found' });
}
const apiKey = process.env.GEMINI_API_KEY;
if (!apiKey) {
  return res.status(500).json({ error: 'GEMINI_API_KEY is not configured' });
}
const ai = new GoogleGenAI({ apiKey });

  try {
    const prompt = `Break this task into 5 short, actionable subtasks. Return ONLY a valid JSON array of strings with no markdown or extra text.
Task: "${task.title}"
Details: "${task.description}"`;

    const response = await ai.models.generateContent({
      model: 'gemini-3.5-flash-lite',
      contents: prompt
    });

    const raw = (response.text || '').trim().replace(/^```json\s*|\s*```$/g, '');
    const generated = JSON.parse(raw);

    if (!Array.isArray(generated)) {
      return res.status(502).json({ error: 'AI returned unexpected format' });
    }

    const newSubtasks = generated.map((text) => ({
      title: String(text),
      completed: false
    }));
    task.subtasks.push(...newSubtasks);

    res.json({ subtasks: task.subtasks });
  } catch (err) {
    console.error('AI subtask error:', err);
    res.status(502).json({ error: 'Failed to generate subtasks' });
  }
});

app.patch('/api/tasks/:id/toggle', (req, res) => {
  const task = tasks.find((t) => t.id === Number(req.params.id));
  if (!task) return res.status(404).json({ error: 'Task not found' });
  task.completed = !task.completed;
  res.json(task);
});

app.delete('/api/tasks/:id', (req, res) => {
  const index = tasks.findIndex((t) => t.id === Number(req.params.id));
  if (index === -1) return res.status(404).json({ error: 'Task not found' });
  tasks.splice(index, 1);
  res.json({ deleted: true });
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Server running at http://localhost:${port}`);
});

module.exports = app;