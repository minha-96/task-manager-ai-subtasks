\# Spec Sheet — Task Management System



\## 1. Stack \& Model

\- \*\*Frontend:\*\* HTML, CSS, JavaScript (`public/index.html`)

\- \*\*Backend:\*\* Node.js + Express (`server.js`)

\- \*\*AI:\*\* `@google/genai`

\- \*\*Storage:\*\* In-memory starter store (with `schema.sql` ready for PostgreSQL / Supabase persistence)



\## 2. Data Shape

\- \*\*Task:\*\* `{ id, title, description, priority, completed, subtasks }`

\- \*\*Subtask:\*\* `{ title, completed }`



\## 3. API Endpoints

\- `GET /api/tasks` — returns all tasks and subtasks

\- `POST /api/tasks` — creates a new task

\- `POST /api/tasks/:id/subtasks/ai` — generates AI subtasks for a task

\- `PATCH /api/tasks/:id/toggle` — toggles task `completed` status

\- `DELETE /api/tasks/:id` — deletes a task

