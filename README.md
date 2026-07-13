# OpenCourse

A personal, fully local, adaptive programming tutor — with a deliberate twist: **the app contains no AI model at all.** It is the *context layer* an AI teacher plugs into.

Most "AI learning" tools wrap a chat window around an API call and hope the model remembers you. OpenCourse inverts that: the platform owns the memory — a persistent student profile, graded submissions, and a mastery-gated course graph — and any sufficiently capable AI agent acts as the teacher by reading that state and writing it back. Swap the model tomorrow; the student's history, weaknesses, and progress survive untouched.

## How it works

```
┌─────────────────────┐         ┌──────────────────────────────┐
│  AI teacher (agent) │ reads   │  data/progress.json          │
│  e.g. an LLM agent  │────────▶│   student profile, strengths,│
│                     │         │   repeated mistakes, grades  │
│  teaches, grades,   │ writes  │  courses/<id>/course.json    │
│  unlocks modules    │────────▶│   modules, lessons, unlock   │
└─────────────────────┘         │   flags                      │
                                └──────────────┬───────────────┘
                                               │ serves
                                ┌──────────────▼───────────────┐
                                │  Node/Express + vanilla JS   │
                                │  SPA: lessons, code editor,  │
                                │  local C++ compile & run     │
                                └──────────────────────────────┘
```

**The context contract** — everything the teacher knows lives in two files:

- `data/progress.json` — who the student is: strengths, weaknesses, repeated mistakes, learning style, per-lesson views, per-exercise submissions (with `grade` and `teacherNote` fields the teacher fills in), milestones, and per-category skill scores.
- `courses/<id>/course.json` — the course itself: modules with `unlocked` flags, lessons with runnable example code and explanations. Modules stay locked until the teacher judges real submitted work and flips the flag.

The student never re-explains themselves, and the teacher never re-teaches what the student has already proven — the context does that work.

## Features

- **Sandboxed compile-and-run** — student code is compiled (`g++`/`clang++`, auto-detected, C++23, full warnings) and executed locally with UUID-isolated temp files, an 8s CPU limit, memory caps, a stripped environment, and stdin closed.
- **Localhost only, by design** — the server binds to `127.0.0.1` exclusively; an endpoint that compiles and runs arbitrary code is treated as the RCE it would otherwise be.
- **Mastery gating** — modules unlock through graded work, not scrolling.
- **100% local** — no accounts, no cloud, no telemetry. Nothing leaves the machine.
- **Atomic state writes** — progress is saved via write-to-temp-then-rename, so a crash can't corrupt the student's history.

## Running it

Requires Node.js and a C++ compiler (`g++` or `clang++`) on PATH.

```bash
npm install
npm start        # → http://localhost:3000
```

The first course is **Modern C++** (8 modules), written for a developer coming from Java/Python — because that was the context I needed. New courses are folders under `courses/` with a `course.json`; the platform picks them up automatically.

## Why I built it

Generic AI chat makes learning passive: you ask, it answers, nothing accumulates. I wanted the opposite — a system where the AI's usefulness comes from *engineered context* (what it knows about me, what I've proven, what I keep getting wrong) rather than from the model itself. OpenCourse is that idea, running on my machine.

## License

MIT — see [LICENSE](LICENSE).
