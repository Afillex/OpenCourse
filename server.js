const express = require('express');
const { exec, execSync } = require('child_process');
const fs = require('fs').promises;
const path = require('path');
const crypto = require('crypto');

const app = express();
const PORT = 3000;
const TEMP_DIR = path.join(__dirname, 'temp');
const DATA_DIR = path.join(__dirname, 'data');
const COURSES_DIR = path.join(__dirname, 'courses');

app.use(express.json({ limit: '512kb' }));
app.use(express.static(path.join(__dirname, 'public')));

// Detect the best available C++ compiler at startup
function detectCompiler() {
  for (const cc of ['g++-15', 'g++-14', 'g++', 'clang++']) {
    try { execSync(`which ${cc}`, { stdio: 'ignore' }); return cc; }
    catch {}
  }
  return null;
}
const COMPILER = detectCompiler();

// POST /api/run — compile and run C++ code
app.post('/api/run', async (req, res) => {
  if (!COMPILER) {
    return res.status(500).json({
      success: false, phase: 'compile',
      output: 'No C++ compiler found. Install g++ or clang++ and restart the server.',
    });
  }

  const { code } = req.body;
  if (!code || typeof code !== 'string' || code.length > 64000) {
    return res.status(400).json({ error: 'Invalid code payload' });
  }

  const id = crypto.randomUUID();
  const srcFile = path.join(TEMP_DIR, `${id}.cpp`);
  const binFile = path.join(TEMP_DIR, id);

  try {
    await fs.writeFile(srcFile, code, 'utf8');
  } catch (e) {
    return res.status(500).json({ error: 'Failed to write source file' });
  }

  const compileCmd = `${COMPILER} -std=c++23 -Wall -Wextra -Wpedantic -o "${binFile}" "${srcFile}" 2>&1`;

  exec(compileCmd, { timeout: 15000 }, async (compileErr, compileOut) => {
    if (compileErr) {
      await cleanup(srcFile, binFile);
      return res.json({ success: false, phase: 'compile', output: compileOut });
    }

    // ulimit caps CPU time (8s) and virtual memory (512MB) before exec.
    // input:'' gives stdin EOF so std::cin doesn't block forever.
    // env is stripped to PATH only — prevents leaking credentials from the shell.
    // ulimit -v (virtual memory) is unsupported on macOS — silence the error with 2>/dev/null
    const runCmd = `/bin/sh -c 'ulimit -t 8; ulimit -v 524288 2>/dev/null; exec "${binFile}"'`;
    exec(runCmd,
      { timeout: 10000, input: '', env: { PATH: process.env.PATH } },
      async (runErr, stdout, stderr) => {
        await cleanup(srcFile, binFile);

        if (runErr?.killed || runErr?.signal === 'SIGTERM') {
          return res.json({ success: false, phase: 'run', output: 'Execution timed out (10s limit).' });
        }

        const output = stdout + (stderr ? `\n[stderr]\n${stderr}` : '');
        res.json({
          success: runErr === null || runErr.code === 0,
          phase: 'run',
          output: output || '(no output)',
          exitCode: runErr ? runErr.code : 0,
        });
      });
  });
});

async function cleanup(...files) {
  for (const f of files) {
    await fs.unlink(f).catch(() => {});
  }
}

async function writeAtomic(filePath, data) {
  const tmp = filePath + '.tmp';
  await fs.writeFile(tmp, data, 'utf8');
  await fs.rename(tmp, filePath);
}

// GET /api/progress
app.get('/api/progress', async (req, res) => {
  try {
    const raw = await fs.readFile(path.join(DATA_DIR, 'progress.json'), 'utf8');
    res.json(JSON.parse(raw));
  } catch {
    res.json(defaultProgress());
  }
});

// POST /api/progress
app.post('/api/progress', async (req, res) => {
  const body = req.body;
  // Refuse to overwrite with garbage — require minimal valid structure
  if (!body || typeof body !== 'object' || !body.student || !body.courses) {
    return res.status(400).json({ error: 'Invalid progress payload — refusing to overwrite' });
  }
  try {
    await writeAtomic(
      path.join(DATA_DIR, 'progress.json'),
      JSON.stringify(body, null, 2)
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to save progress' });
  }
});

// GET /api/course/:id
app.get('/api/course/:id', async (req, res) => {
  try {
    const raw = await fs.readFile(
      path.join(COURSES_DIR, req.params.id, 'course.json'),
      'utf8'
    );
    res.json(JSON.parse(raw));
  } catch {
    res.status(404).json({ error: 'Course not found' });
  }
});

// GET /api/courses — list available courses
app.get('/api/courses', async (req, res) => {
  try {
    const dirs = await fs.readdir(COURSES_DIR, { withFileTypes: true });
    const courses = [];
    for (const d of dirs) {
      if (!d.isDirectory()) continue;
      try {
        const raw = await fs.readFile(
          path.join(COURSES_DIR, d.name, 'course.json'),
          'utf8'
        );
        const { id, title, subtitle, icon } = JSON.parse(raw);
        courses.push({ id, title, subtitle, icon });
      } catch {}
    }
    res.json(courses);
  } catch {
    res.json([]);
  }
});

// POST /api/submit — save an exercise submission
app.post('/api/submit', async (req, res) => {
  const { courseId, moduleId, exerciseId, code, autoResult } = req.body;
  if (!courseId || !moduleId || !exerciseId || !code) {
    return res.status(400).json({ error: 'Missing fields' });
  }

  try {
    const raw = await fs.readFile(path.join(DATA_DIR, 'progress.json'), 'utf8');
    const progress = JSON.parse(raw);

    const course = (progress.courses[courseId] ||= {});
    const mod = (course.modules ||= {})[moduleId] ||= { exercises: {}, lessons: {} };
    mod.exercises[exerciseId] = {
      submittedAt: new Date().toISOString(),
      code,
      autoResult: autoResult || null,
      grade: null,
      teacherNote: null,
    };

    await writeAtomic(
      path.join(DATA_DIR, 'progress.json'),
      JSON.stringify(progress, null, 2)
    );
    res.json({ ok: true });
  } catch (e) {
    res.status(500).json({ error: 'Failed to save submission' });
  }
});

function defaultProgress() {
  return {
    student: { name: 'Ege', startDate: new Date().toISOString().slice(0, 10) },
    courses: {},
    profile: {
      strengths: [
        'Built a bare-metal OS — understands memory and hardware better than most developers',
        'Java/Python background: strong OOP foundations and algorithm fluency',
        'Real C experience from EgePod: pointers, structs, manual memory are not foreign',
      ],
      weaknesses: [],
      repeatedMistakes: [],
      learningStyle: 'code-first, project-driven, ~1hr sessions, prefers working examples over lectures',
      notes: [],
    },
    motivation: {
      achievements: [],
      milestones: [
        { id: 'first_run',   label: 'First Run',         description: 'Run your first C++ program',            earned: false },
        { id: 'm1_complete', label: 'Module 1 Complete', description: 'Finish all lessons and exercises in M1', earned: false },
        { id: 'raii_master', label: 'RAII Master',       description: 'Complete Module 2 with full marks',      earned: false },
        { id: 'stl_fluent',  label: 'STL Fluent',        description: 'Complete Module 5',                      earned: false },
        { id: 'cpp_grad',    label: 'C++ Graduate',      description: 'Complete all 8 modules',                 earned: false },
      ],
    },
    categoryScores: {
      'Syntax & Idioms': null,
      'Memory Safety':   null,
      'OOP & Design':    null,
      'STL Fluency':     null,
      'Modern C++':      null,
      'Reliability':     null,
    },
  };
}

// Bind to 127.0.0.1 only — never 0.0.0.0. /api/run executes arbitrary C++ code;
// exposing it on LAN interfaces would be an unauthenticated RCE endpoint.
(async () => {
  await fs.mkdir(TEMP_DIR, { recursive: true });
  await fs.mkdir(DATA_DIR,  { recursive: true });
  app.listen(PORT, '127.0.0.1', () => {
    const comp = COMPILER || '(no compiler found — install g++ or clang++)';
    console.log(`\n  OpenCourse → http://localhost:${PORT}  [${comp}]\n`);
  });
})();
