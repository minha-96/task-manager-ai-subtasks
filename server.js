const express = require('express');
const dotenv = require('dotenv');
const crypto = require('crypto');
const { GoogleGenAI } = require('@google/genai');

if (require.main === module) {
  dotenv.config();
}

const app = express();
app.use(express.json());
app.use(express.static('public'));

const users = [];
const tasks = [];
let nextUserId = 1;
let nextTaskId = 1;
let nextSubtaskId = 1;

function getAuthSecret() {
  return process.env.AUTH_SECRET || 'dev-secret-change-me';
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${hash}`;
}

function verifyPassword(password, storedHash) {
  const [salt, originalHex] = String(storedHash || '').split(':');
  if (!salt || !originalHex) return false;
  const candidateBuf = crypto.scryptSync(password, salt, 64);
  const originalBuf = Buffer.from(originalHex, 'hex');
  if (candidateBuf.length !== originalBuf.length) return false;
  return crypto.timingSafeEqual(candidateBuf, originalBuf);
}

function createToken(userId) {
  const payload = Buffer.from(
    JSON.stringify({ userId, exp: Date.now() + 7 * 24 * 60 * 60 * 1000 })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', getAuthSecret())
    .update(payload)
    .digest('base64url');
  return `${payload}.${sig}`;
}

function getAuthenticatedUser(req) {
  const authHeader = req.headers.authorization || '';
  const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : '';
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;

  const expectedSig = crypto
    .createHmac('sha256', getAuthSecret())
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!data.userId || Date.now() > data.exp) return null;
    return users.find((u) => u.id === data.userId) || null;
  } catch {
    return null;
  }
}

function requireAuth(req, res, next) {
  const user = getAuthenticatedUser(req);
  if (!user) {
    return res.status(401).json({ error: 'Please log in first' });
  }
  req.user = user;
  next();
}

app.post('/api/auth/register', (req, res) => {
  const { name, email, password } = req.body || {};
  if (!email || !password || String(password).length < 6) {
    return res.status(400).json({ error: 'Email and password (min 6 characters) are required' });
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const exists = users.some((u) => u.email === normalizedEmail);
  if (exists) {
    return res.status(409).json({ error: 'An account with this email already exists' });
  }

  const user = {
    id: nextUserId++,
    name: String(name || normalizedEmail.split('@')[0]).trim(),
    email: normalizedEmail,
    passwordHash: hashPassword(String(password)),
  };
  users.push(user);

  const token = createToken(user.id);
  res.status(201).json({
    token,
    user: { id: user.id, name: user.name, email: user.email },
  });
});

app.post('/api/auth/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!email || !password) {
    return res.status(400).json({ error: 'Email and password are required' });
  }

  const normalizedEmail = String(email).trim().toLowerCase();
  const user = users.find((u) => u.email === normalizedEmail);
  if (!user || !verifyPassword(String(password), user.passwordHash)) {
    return res.status(401).json({ error: 'Invalid email or password' });
  }

  const token = createToken(user.id);
  res.json({
    token,
    user: { id: user.id, name: user.name, email: user.email },
  });
});

app.get('/api/tasks', requireAuth, (req, res) => {
  const userTasks = tasks.filter((t) => t.userId === req.user.id);
  res.json(userTasks);
});

app.post('/api/tasks', requireAuth, (req, res) => {
  const { title, description = '', priority = 'Medium' } = req.body || {};
  if (!title || !String(title).trim()) {
    return res.status(400).json({ error: 'Task title is required' });
  }

  const task = {
    id: nextTaskId++,
    userId: req.user.id,
    title: String(title).trim(),
    description: String(description).trim(),
    priority: ['Low', 'Medium', 'High'].includes(priority) ? priority : 'Medium',
    completed: false,
    subtasks: [],
  };
  tasks.unshift(task);
  res.status(201).json(task);
});

app.patch('/api/tasks/:id/toggle', requireAuth, (req, res) => {
  const task = tasks.find((t) => t.id === Number(req.params.id) && t.userId === req.user.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });
  task.completed = !task.completed;
  res.json(task);
});

app.delete('/api/tasks/:id', requireAuth, (req, res) => {
  const idx = tasks.findIndex((t) => t.id === Number(req.params.id) && t.userId === req.user.id);
  if (idx === -1) return res.status(404).json({ error: 'Task not found' });
  tasks.splice(idx, 1);
  res.json({ deleted: true });
});

app.post('/api/tasks/:id/subtasks/ai', requireAuth, async (req, res) => {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'GEMINI_API_KEY is missing' });
  }

  const task = tasks.find((t) => t.id === Number(req.params.id) && t.userId === req.user.id);
  if (!task) return res.status(404).json({ error: 'Task not found' });

  try {
    const ai = new GoogleGenAI({ apiKey });
    const prompt = `Break this task into 5 short, actionable subtasks. Return ONLY a valid JSON array of strings with no markdown.
Task: "${task.title}"
Description: "${task.description}"`;

    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash',
      contents: prompt,
    });

    const cleaned = (response.text || '').trim().replace(/^```json\s*|\s*```$/g, '');
    const items = JSON.parse(cleaned);
    if (!Array.isArray(items)) {
      return res.status(502).json({ error: 'Unexpected AI response format' });
    }

    const created = items.map((titleText) => ({
      id: nextSubtaskId++,
      title: String(titleText),
      completed: false,
    }));
    task.subtasks.push(...created);
    res.json(task);
  } catch (err) {
    console.error('AI error:', err);
    res.status(502).json({ error: 'Failed to generate AI subtasks' });
  }
});

const port = process.env.PORT || 3000;
app.listen(port, () => {
  console.log(`Server listening on http://localhost:${port}`);
});

module.exports = app;