/* ═══════════════════════════════════════════════════════════
   OpenCourse — SPA controller
   ═══════════════════════════════════════════════════════════ */

// ── State ────────────────────────────────────────────────────
const state = {
  courses:          [],
  course:           null,
  progress:         null,
  currentCourseId:  'cpp',
  currentModuleId:  null,
  currentLessonId:  null,
  currentExerciseId: null,
  hintIndex:        0,
  learnEditor:      null,
  exerciseEditor:   null,
  _lessonDoneTimer: null,
};

// ── Boot ─────────────────────────────────────────────────────
document.addEventListener('DOMContentLoaded', async () => {
  try {
    await loadProgress();
    await loadCourses();
    await loadCourse(state.currentCourseId);
  } catch (e) {
    showBootError('Cannot reach the OpenCourse server. Run <code>npm start</code> in the project directory, then refresh.');
    return;
  }

  if (!state.progress || !state.course) {
    showBootError('Failed to load course data. Check server logs.');
    return;
  }

  setupTabNav();
  renderCourseSelector();
  renderSidebar();

  const cp = courseProgress();
  state.currentModuleId   = cp.currentModule   || firstUnlockedModule()?.id;
  state.currentLessonId   = cp.currentLesson   || firstLesson()?.id;
  state.currentExerciseId = cp.currentExercise || firstExercise()?.id;

  renderLearn();
  renderExercise();
  renderProgress();
  renderMotivation();
  updateSidebarActive();
});

function showBootError(msg) {
  document.body.innerHTML = `
    <div style="display:flex;align-items:center;justify-content:center;height:100vh;font-family:system-ui;background:#F8FAFC">
      <div style="text-align:center;color:#7F1D1D;background:#FEF2F2;border:1px solid #FECACA;border-radius:10px;padding:32px 40px;max-width:440px">
        <div style="font-size:36px;margin-bottom:12px">⚠️</div>
        <div style="font-weight:700;font-size:16px;margin-bottom:10px">OpenCourse failed to load</div>
        <div style="font-size:13px;line-height:1.7">${msg}</div>
      </div>
    </div>`;
}

// ── API helpers ───────────────────────────────────────────────
async function api(method, path, body) {
  const res = await fetch(path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
  });
  // Throw on server errors so callers don't silently receive {error:'...'} objects
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    const err = new Error(data?.error || `HTTP ${res.status}`);
    err.data = data;
    throw err;
  }
  return res.json();
}

async function loadProgress() {
  state.progress = await api('GET', '/api/progress');
}

async function saveProgress() {
  // Reload before saving so teacher edits to progress.json (grades, notes, scores)
  // aren't overwritten by stale browser state on the next lesson navigation
  let fresh;
  try { fresh = await api('GET', '/api/progress'); } catch { fresh = state.progress; }
  const merged = {
    ...fresh,
    courses:        { ...fresh.courses, ...state.progress.courses },
    profile:        fresh.profile,
    categoryScores: fresh.categoryScores,
    motivation: {
      ...fresh.motivation,
      achievements: state.progress.motivation?.achievements ?? fresh.motivation?.achievements,
      milestones:   state.progress.motivation?.milestones   ?? fresh.motivation?.milestones,
    },
  };
  state.progress = merged;
  await api('POST', '/api/progress', merged);
}

async function loadCourses() {
  state.courses = await api('GET', '/api/courses');
}

async function loadCourse(id) {
  state.course = await api('GET', `/api/course/${id}`);
  state.currentCourseId = id;
}

// ── Course / progress helpers ─────────────────────────────────
function courseProgress() {
  return (state.progress.courses ||= {})[state.currentCourseId] ||= {
    currentModule: null,
    currentLesson: null,
    currentExercise: null,
    modules: {},
  };
}

function moduleProgress(moduleId) {
  const cp = courseProgress();
  return (cp.modules ||= {})[moduleId] ||= { lessons: {}, exercises: {} };
}

function firstUnlockedModule() {
  return state.course?.modules?.find(m => m.unlocked) || state.course?.modules?.[0];
}

function firstLesson() {
  const mod = getModule(state.currentModuleId);
  return mod?.lessons?.[0];
}

function firstExercise() {
  const mod = getModule(state.currentModuleId);
  return mod?.exercises?.[0];
}

function getModule(id) {
  return state.course?.modules?.find(m => m.id === id);
}

function getLesson(moduleId, lessonId) {
  return getModule(moduleId)?.lessons?.find(l => l.id === lessonId);
}

function getExercise(moduleId, exerciseId) {
  return getModule(moduleId)?.exercises?.find(e => e.id === exerciseId);
}

// ── Tab navigation ────────────────────────────────────────────
function setupTabNav() {
  document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });
}

function switchTab(tab) {
  document.querySelectorAll('.tab-btn').forEach(b =>
    b.classList.toggle('active', b.dataset.tab === tab));
  document.querySelectorAll('.tab-content').forEach(s =>
    s.classList.toggle('active', s.id === `tab-${tab}`));

  if (tab === 'exercise') refreshExerciseEditorSize();
}

// ── Course selector ───────────────────────────────────────────
function renderCourseSelector() {
  const sel = document.getElementById('course-selector');
  sel.innerHTML = '';
  (state.courses || []).forEach(c => {
    const opt = document.createElement('option');
    opt.value = c.id;
    opt.textContent = `${c.icon || ''} ${c.title}`;
    opt.selected = c.id === state.currentCourseId;
    sel.appendChild(opt);
  });
  // onchange instead of addEventListener — prevents stacking duplicate listeners on re-render
  sel.onchange = async () => {
    await loadCourse(sel.value);
    state.currentModuleId   = firstUnlockedModule()?.id;
    state.currentLessonId   = firstLesson()?.id;
    state.currentExerciseId = firstExercise()?.id;
    renderSidebar();
    renderLearn();
    renderExercise();
    updateSidebarActive();
  };
}

// ── Sidebar ───────────────────────────────────────────────────
function renderSidebar() {
  const tree = document.getElementById('module-tree');
  if (!tree || !state.course) return;
  tree.innerHTML = '';

  state.course.modules.forEach(mod => {
    const cp = courseProgress();
    const mp = (cp.modules || {})[mod.id] || {};
    const lessonsDone  = Object.keys(mp.lessons   || {}).length;
    const exsDone      = Object.keys(mp.exercises || {}).length;
    const totalLessons = mod.lessons.length;
    const totalExs     = mod.exercises.length;

    const item = document.createElement('div');
    item.className = 'module-item';
    item.dataset.moduleId = mod.id;
    if (mod.id === state.currentModuleId) item.classList.add('expanded');

    const header = document.createElement('div');
    header.className = 'module-header';
    header.innerHTML = `
      <span class="mod-chevron">▶</span>
      <span style="flex:1">${mod.title}</span>
      ${!mod.unlocked
        ? '<span class="mod-lock">🔒</span>'
        : `<span style="font-size:11px;color:var(--text-muted)">${lessonsDone + exsDone}/${totalLessons + totalExs}</span>`}
    `;

    header.addEventListener('click', () => {
      if (!mod.unlocked) return;
      item.classList.toggle('expanded');
    });

    const lessonList = document.createElement('div');
    lessonList.className = 'lesson-list';

    if (mod.lessons.length) {
      const lbl = document.createElement('div');
      lbl.className = 'sidebar-section-label';
      lbl.textContent = 'Lessons';
      lessonList.appendChild(lbl);

      mod.lessons.forEach(lesson => {
        const done = !!(mp.lessons || {})[lesson.id];
        const li = document.createElement('div');
        li.className = `lesson-item${done ? ' done' : ''}`;
        li.dataset.lessonId = lesson.id;
        li.dataset.moduleId = mod.id;
        li.innerHTML = `<span class="lesson-dot"></span>${lesson.title}`;
        li.addEventListener('click', () => {
          selectLesson(mod.id, lesson.id);
          switchTab('learn');
        });
        lessonList.appendChild(li);
      });
    }

    if (mod.exercises.length) {
      const lbl2 = document.createElement('div');
      lbl2.className = 'sidebar-section-label';
      lbl2.textContent = 'Exercises';
      lessonList.appendChild(lbl2);

      mod.exercises.forEach(ex => {
        const submitted = !!(mp.exercises || {})[ex.id];
        const li = document.createElement('div');
        li.className = `ex-item${submitted ? ' submitted' : ''}`;
        li.dataset.exId = ex.id;
        li.dataset.moduleId = mod.id;
        li.innerHTML = `<span class="ex-dot"></span>${ex.title}`;
        li.addEventListener('click', () => {
          selectExercise(mod.id, ex.id);
          switchTab('exercise');
        });
        lessonList.appendChild(li);
      });
    }

    item.appendChild(header);
    item.appendChild(lessonList);
    tree.appendChild(item);
  });
}

function updateSidebarActive() {
  document.querySelectorAll('.lesson-item').forEach(el => {
    el.classList.toggle('active',
      el.dataset.lessonId === state.currentLessonId &&
      el.dataset.moduleId === state.currentModuleId);
  });
  document.querySelectorAll('.ex-item').forEach(el => {
    el.classList.toggle('active',
      el.dataset.exId === state.currentExerciseId &&
      el.dataset.moduleId === state.currentModuleId);
  });
}

// ── Learn tab ─────────────────────────────────────────────────
function renderLearn() {
  const lesson = getLesson(state.currentModuleId, state.currentLessonId);
  if (!lesson) {
    document.getElementById('lesson-title').textContent = 'Select a lesson from the sidebar.';
    document.getElementById('lesson-explanation').innerHTML = '';
    return;
  }

  const mod = getModule(state.currentModuleId);
  document.getElementById('lesson-breadcrumb').textContent =
    `${state.course.title}  ›  ${mod.title}`;
  document.getElementById('lesson-title').textContent = lesson.title;

  // For CodeMirror(element, options) — NOT fromTextArea — the teardown is
  // getWrapperElement().remove(), which removes CM's injected div from the DOM.
  // toTextArea() only applies to the textarea-upgrade flow and is wrong here.
  const wrap = document.getElementById('lesson-editor-wrap');
  if (state.learnEditor) {
    state.learnEditor.getWrapperElement().remove();
    state.learnEditor = null;
  }
  state.learnEditor = CodeMirror(wrap, {
    value: lesson.example || '',
    mode: 'text/x-c++src',
    theme: 'one-dark',
    lineNumbers: true,
    readOnly: true,
    matchBrackets: true,
    lineWrapping: false,
  });

  // Explanation (markdown)
  document.getElementById('lesson-explanation').innerHTML =
    marked.parse(lesson.explanation || '');

  // Key points
  const kp = document.getElementById('lesson-keypoints');
  if (lesson.keyPoints?.length) {
    kp.innerHTML = `
      <div class="key-points-title">Key Takeaways</div>
      <ul>${lesson.keyPoints.map(p => `<li>${p}</li>`).join('')}</ul>
    `;
    kp.style.display = 'block';
  } else {
    kp.style.display = 'none';
  }

  // Navigation dots
  const dots = document.getElementById('lesson-dots');
  dots.innerHTML = '';
  mod.lessons.forEach(l => {
    const d = document.createElement('div');
    d.className = `lesson-dot-indicator${l.id === lesson.id ? ' active' : ''}`;
    d.addEventListener('click', () => selectLesson(mod.id, l.id));
    dots.appendChild(d);
  });

  // Nav buttons
  setupLessonNavButtons(mod, lesson);

  // Run example button
  setupRunButton('run-example-btn', () => state.learnEditor.getValue(), 'learn-output');

  // Open in editor: switch tab first (ensures editor is visible), then load code
  document.getElementById('open-in-exercise-btn').onclick = () => {
    const example = lesson.example || '';
    switchTab('exercise');
    if (state.exerciseEditor) {
      state.exerciseEditor.setValue(example);
      state.exerciseEditor.refresh();
    }
  };

  // Mark lesson done only after 8s of genuine dwell — not on every navigation click
  if (state._lessonDoneTimer) clearTimeout(state._lessonDoneTimer);
  state._lessonDoneTimer = setTimeout(() => {
    markLessonDone(state.currentModuleId, state.currentLessonId);
    state._lessonDoneTimer = null;
  }, 8000);
}

function setupLessonNavButtons(mod, lesson) {
  const lessons = mod.lessons;
  const idx = lessons.findIndex(l => l.id === lesson.id);

  const prevBtn = document.getElementById('prev-lesson-btn');
  const nextBtn = document.getElementById('next-lesson-btn');

  prevBtn.disabled = idx <= 0;
  prevBtn.onclick = () => { if (idx > 0) selectLesson(mod.id, lessons[idx - 1].id); };

  if (idx >= lessons.length - 1) {
    const mod2 = getModule(state.currentModuleId);
    if (mod2.exercises.length) {
      nextBtn.textContent = 'Go to Exercises →';
      nextBtn.onclick = () => {
        selectExercise(mod.id, mod2.exercises[0].id);
        switchTab('exercise');
        nextBtn.textContent = 'Next →';
      };
    } else {
      nextBtn.disabled = true;
    }
  } else {
    nextBtn.textContent = 'Next →';
    nextBtn.disabled = false;
    nextBtn.onclick = () => selectLesson(mod.id, lessons[idx + 1].id);
  }
}

function selectLesson(moduleId, lessonId) {
  state.currentModuleId = moduleId;
  state.currentLessonId = lessonId;
  courseProgress().currentModule = moduleId;
  courseProgress().currentLesson = lessonId;
  saveProgress();
  renderLearn();
  updateSidebarActive();
}

function markLessonDone(moduleId, lessonId) {
  const mp = moduleProgress(moduleId);
  mp.lessons[lessonId] = { viewedAt: new Date().toISOString() };
  saveProgress();
  document.querySelectorAll(`.lesson-item[data-lesson-id="${lessonId}"]`)
    .forEach(el => el.classList.add('done'));
}

// ── Exercise tab ──────────────────────────────────────────────
function renderExercise() {
  const ex = getExercise(state.currentModuleId, state.currentExerciseId);

  const wrap = document.getElementById('exercise-editor-wrap');
  if (!state.exerciseEditor) {
    wrap.innerHTML = '';
    state.exerciseEditor = CodeMirror(wrap, {
      value: ex?.starterCode || '// Select an exercise from the sidebar',
      mode: 'text/x-c++src',
      theme: 'one-dark',
      lineNumbers: true,
      matchBrackets: true,
      autoCloseBrackets: true,
      indentUnit: 4,
      tabSize: 4,
      indentWithTabs: false,
      extraKeys: { Tab: cm => cm.execCommand('insertSoftTab') },
    });
  }

  if (!ex) return;

  // Meta badges
  const diffBadge = document.getElementById('ex-difficulty-badge');
  diffBadge.textContent = ex.difficulty || 'exercise';
  diffBadge.className   = `badge badge-${ex.difficulty || 'easy'}`;

  const gradeBadge = document.getElementById('ex-grade-badge');
  gradeBadge.textContent = ex.gradeType === 'auto' ? '⚡ Auto-graded' : '👁 Teacher-graded';
  gradeBadge.className   = `badge badge-outline badge-${ex.gradeType}`;

  const mp  = moduleProgress(state.currentModuleId);
  const sub = (mp.exercises || {})[ex.id];
  if (sub) {
    gradeBadge.textContent += ' · Submitted ✓';
    gradeBadge.classList.add('badge-submitted');
  }

  document.getElementById('exercise-title').textContent = ex.title;
  document.getElementById('exercise-desc').innerHTML = marked.parse(ex.description || '');

  // Hints
  state.hintIndex = 0;
  const hints    = ex.hints || [];
  const hintBtn  = document.getElementById('hint-btn');
  const hintText = document.getElementById('hint-text');
  const hintCount= document.getElementById('hint-count');
  hintCount.textContent = hints.length;
  hintText.classList.add('hidden');
  hintText.textContent = '';

  hintBtn.onclick = () => {
    if (state.hintIndex < hints.length) {
      hintText.textContent = hints[state.hintIndex];
      hintText.classList.remove('hidden');
      state.hintIndex++;
      hintCount.textContent = hints.length - state.hintIndex;
    } else {
      hintText.textContent = "No more hints — you've got this!";
    }
  };

  setupExerciseNav();

  // Only load starter code if editor is empty / showing the default placeholder
  const currentCode = state.exerciseEditor.getValue().trim();
  const starter     = (ex.starterCode || '').trim();
  if (!currentCode || currentCode === starter || currentCode === '// Select an exercise from the sidebar') {
    state.exerciseEditor.setValue(ex.starterCode || '');
  }

  // Run button
  setupRunButton('run-exercise-btn', () => state.exerciseEditor.getValue(), 'exercise-output');

  // Reset button
  document.getElementById('reset-exercise-btn').onclick = () => {
    if (confirm('Reset to starter code?')) {
      state.exerciseEditor.setValue(ex.starterCode || '');
      hideOutput('exercise-output');
    }
  };

  // Submit button
  document.getElementById('submit-exercise-btn').onclick = () => submitExercise(ex);
}

function setupExerciseNav() {
  const mod = getModule(state.currentModuleId);
  if (!mod) return;
  const exs = mod.exercises;
  const idx = exs.findIndex(e => e.id === state.currentExerciseId);

  document.getElementById('prev-ex-btn').disabled = idx <= 0;
  document.getElementById('prev-ex-btn').onclick = () => {
    if (idx > 0) selectExercise(state.currentModuleId, exs[idx - 1].id);
  };
  document.getElementById('next-ex-btn').disabled = idx >= exs.length - 1;
  document.getElementById('next-ex-btn').onclick = () => {
    if (idx < exs.length - 1) selectExercise(state.currentModuleId, exs[idx + 1].id);
  };
}

function selectExercise(moduleId, exerciseId) {
  // Guard against accidental WIP loss — check if current editor content differs from starter
  if (state.exerciseEditor && state.currentExerciseId !== exerciseId) {
    const prevEx      = getExercise(state.currentModuleId, state.currentExerciseId);
    const currentCode = state.exerciseEditor.getValue().trim();
    const prevStarter = (prevEx?.starterCode || '').trim();
    const isPlaceholder = currentCode === '// Select an exercise from the sidebar';
    const isDirty = !isPlaceholder && currentCode.length > 0 && currentCode !== prevStarter;
    if (isDirty && !confirm('Switch exercises? Your current code will be lost.')) {
      return;
    }
  }

  state.currentModuleId   = moduleId;
  state.currentExerciseId = exerciseId;
  courseProgress().currentModule   = moduleId;
  courseProgress().currentExercise = exerciseId;
  saveProgress();

  // Load new exercise's starter code (user confirmed above if dirty)
  if (state.exerciseEditor) {
    const ex = getExercise(moduleId, exerciseId);
    state.exerciseEditor.setValue(ex?.starterCode || '');
  }
  renderExercise();
  updateSidebarActive();
  hideOutput('exercise-output');
}

async function submitExercise(ex) {
  const code = state.exerciseEditor.getValue();
  if (!code.trim()) return;

  const submitBtn = document.getElementById('submit-exercise-btn');
  submitBtn.disabled    = true;
  submitBtn.textContent = 'Running…';

  showLoading('exercise-output');

  const outputEl = document.getElementById('exercise-output');
  let result;
  try {
    result = await runCode(code);
  } finally {
    submitBtn.disabled    = false;
    submitBtn.textContent = 'Submit ↑';
  }

  showOutput('exercise-output', result);

  // Don't record a compile-error as a submission
  if (result.phase === 'compile') {
    outputEl.textContent += '\n⚠️  Fix compilation errors before submitting.';
    return;
  }

  let autoResult = null;

  if (ex.gradeType === 'auto' && ex.expectedOutput) {
    const actual   = (result.output || '').replace(/\r\n/g, '\n');
    const expected = ex.expectedOutput.replace(/\r\n/g, '\n');
    const passed   = actual.trim() === expected.trim();
    autoResult = { passed, actual, expected };

    const banner = passed
      ? '\n✅  Correct! Output matches expected.'
      : `\n❌  Output mismatch.\n   Expected: ${JSON.stringify(expected.trim())}\n   Got:      ${JSON.stringify(actual.trim())}`;
    outputEl.textContent = (outputEl.textContent || '') + banner;
    outputEl.classList.toggle('success', passed);
    outputEl.classList.toggle('error', !passed);
  } else {
    outputEl.textContent += '\n📬  Submitted for teacher review. Paste your code in the terminal conversation.';
  }

  await api('POST', '/api/submit', {
    courseId:   state.currentCourseId,
    moduleId:   state.currentModuleId,
    exerciseId: ex.id,
    code,
    autoResult,
  });

  // Reload fresh server state first — then award achievements on top so they
  // aren't stomped by the loadProgress() call (unawaited saves would be lost otherwise)
  await loadProgress();
  awardAchievement('first_run');   // unconditional — no-op if already earned
  checkModuleCompletion(state.currentModuleId);

  renderSidebar();
  renderProgress();
  renderExercise();  // updates submission badge immediately

  document.querySelectorAll(`.ex-item[data-ex-id="${ex.id}"]`)
    .forEach(el => el.classList.add('submitted'));
}

function checkModuleCompletion(moduleId) {
  const mod = getModule(moduleId);
  if (!mod) return;
  const mp = moduleProgress(moduleId);
  const allExsDone     = mod.exercises.every(e => !!(mp.exercises || {})[e.id]);
  const allLessonsDone = mod.lessons.every(l => !!(mp.lessons || {})[l.id]);
  if (allExsDone && allLessonsDone) {
    const milestoneMap = { m1: 'm1_complete', m2: 'raii_master', m5: 'stl_fluent' };
    if (milestoneMap[moduleId]) awardAchievement(milestoneMap[moduleId]);
    const allDone = state.course.modules.every(m => {
      const p = moduleProgress(m.id);
      return m.exercises.every(e => !!(p.exercises || {})[e.id]) &&
             m.lessons.every(l => !!(p.lessons || {})[l.id]);
    });
    if (allDone) awardAchievement('cpp_grad');
  }
}

// ── Run / output helpers ─────────────────────────────────────
function setupRunButton(btnId, getCode, outputId) {
  const btn = document.getElementById(btnId);
  if (!btn) return;
  btn.onclick = async () => {
    showLoading(outputId);
    const result = await runCode(getCode(), btn);
    showOutput(outputId, result);
  };
}

async function runCode(code, btn) {
  if (btn) { btn.disabled = true; btn.textContent = '⏳ Running…'; }
  try {
    return await api('POST', '/api/run', { code });
  } catch (e) {
    return { success: false, phase: 'network', output: 'Network error: ' + e.message };
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = '▶ Run'; }
  }
}

function showLoading(id) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('hidden', 'success', 'error');
  el.textContent = 'Compiling…';
}

function showOutput(id, result) {
  const el = document.getElementById(id);
  if (!el) return;
  el.classList.remove('hidden', 'success', 'error');
  el.textContent = result.output || '';
  if (result.phase === 'compile') {
    el.classList.add('error');
  } else if (result.success) {
    el.classList.add('success');
  } else {
    el.classList.add('error');
  }
}

function hideOutput(id) {
  document.getElementById(id)?.classList.add('hidden');
}

function refreshExerciseEditorSize() {
  if (state.exerciseEditor) state.exerciseEditor.refresh();
}

// ── Progress tab ──────────────────────────────────────────────
function renderProgress() {
  if (!state.progress || !state.course) return;

  const p    = state.progress;
  const cp   = courseProgress();
  const mods = state.course.modules;

  document.getElementById('prog-student-name').textContent = p.student?.name || 'Student';
  document.getElementById('prog-meta').textContent =
    `${state.course.title}  ·  Started ${p.student?.startDate || '—'}`;

  // Category scores — null score renders as a dashed "unscored" bar, not a 0% bar
  const cats = document.getElementById('category-bars');
  cats.innerHTML = '';
  Object.entries(p.categoryScores || {}).forEach(([name, score]) => {
    const isScored = score !== null;
    const pct      = isScored ? score : 0;
    const label    = isScored ? `${score}%` : 'Not yet scored';
    cats.innerHTML += `
      <div class="cat-bar-row">
        <div class="cat-bar-label">
          <span>${name}</span>
          <span style="color:var(--text-muted);font-size:12px">${label}</span>
        </div>
        <div class="cat-bar-track">
          <div class="cat-bar-fill${isScored ? '' : ' unscored'}" style="width:${pct}%"></div>
        </div>
      </div>`;
  });

  // Module table
  const modTable = document.getElementById('module-progress-table');
  modTable.innerHTML = '';
  mods.forEach(mod => {
    const mp     = (cp.modules || {})[mod.id] || {};
    const ldone  = Object.keys(mp.lessons   || {}).length;
    const edone  = Object.keys(mp.exercises || {}).length;
    const ltotal = mod.lessons.length;
    const etotal = mod.exercises.length;
    const locked = !mod.unlocked;

    modTable.innerHTML += `
      <div class="mod-prog-row">
        <span class="mod-prog-name">${locked ? '🔒 ' : ''}${mod.title}</span>
        <span class="mod-prog-stat">L: ${ldone}/${ltotal}</span>
        <span class="mod-prog-stat">Ex: ${edone}/${etotal}</span>
      </div>`;
  });

  // Submission history
  const hist = document.getElementById('submission-history');
  const allSubs = [];
  Object.entries(cp.modules || {}).forEach(([mid, mp]) => {
    Object.entries(mp.exercises || {}).forEach(([eid, sub]) => {
      allSubs.push({ moduleId: mid, exerciseId: eid, ex: getExercise(mid, eid), sub });
    });
  });

  if (!allSubs.length) {
    hist.innerHTML = '<p class="sub-empty">No submissions yet — complete an exercise to see it here.</p>';
  } else {
    const rows = allSubs.map(({ ex, sub }) => {
      const date = sub.submittedAt ? new Date(sub.submittedAt).toLocaleDateString() : '—';
      let status = '📬 Pending review';
      if (sub.autoResult?.passed === true)  status = '✅ Correct';
      if (sub.autoResult?.passed === false) status = '❌ Wrong output';
      if (sub.grade)                        status = `⭐ ${sub.grade}`;
      return `<tr>
        <td>${date}</td>
        <td>${ex?.title || ex?.id || '?'}</td>
        <td>${status}</td>
        <td style="color:var(--text-muted)">${sub.teacherNote || '—'}</td>
      </tr>`;
    }).join('');
    hist.innerHTML = `<table class="sub-table">
      <thead><tr><th>Date</th><th>Exercise</th><th>Status</th><th>Note</th></tr></thead>
      <tbody>${rows}</tbody>
    </table>`;
  }

  // Teacher notes
  const tn    = document.getElementById('teacher-notes');
  const notes = p.profile?.notes || [];
  tn.innerHTML = notes.length
    ? notes.map(n => `<p style="padding:6px 0;border-bottom:1px solid var(--border-light)">${n}</p>`).join('')
    : '<p style="color:var(--text-muted)">No notes yet. Keep working and your teacher will leave feedback here.</p>';
}

// ── Motivation tab ────────────────────────────────────────────
function renderMotivation() {
  if (!state.progress) return;
  const p = state.progress;

  document.getElementById('mot-name').textContent = p.student?.name || 'Student';
  document.getElementById('mot-tagline').textContent =
    `${p.student?.year || '2nd'} Year CS · IYTE (Erasmus) · ${state.course?.title || 'C++'} Student`;

  const sl = document.getElementById('mot-strengths');
  sl.innerHTML = (p.profile?.strengths || []).map(s => `<li>${s}</li>`).join('');

  const mg = document.getElementById('mot-milestones');
  mg.innerHTML = (p.motivation?.milestones || []).map(m => `
    <div class="milestone-card ${m.earned ? 'earned' : ''}">
      <div class="milestone-icon">${milestoneIcon(m.id)}</div>
      <div class="milestone-label">${m.label}</div>
      <div class="milestone-desc">${m.description}</div>
    </div>`).join('');

  const ach = document.getElementById('mot-achievements');
  const earned = (p.motivation?.achievements || []);
  ach.innerHTML = earned.length
    ? earned.map(a => `<p>🏅 ${a.label} — <span style="color:var(--text-muted)">${a.date}</span></p>`).join('')
    : '<p style="color:var(--text-muted)">Run your first program to earn your first achievement.</p>';

  document.getElementById('mot-message').textContent = p.motivation?.message || '';
}

function milestoneIcon(id) {
  const icons = { first_run: '🚀', m1_complete: '🏁', raii_master: '🛡️', stl_fluent: '📦', cpp_grad: '🎓' };
  return icons[id] || '⭐';
}

function awardAchievement(milestoneId) {
  const milestones = state.progress?.motivation?.milestones || [];
  const ms = milestones.find(m => m.id === milestoneId);
  if (!ms || ms.earned) return;

  ms.earned = true;
  (state.progress.motivation.achievements ||= []).push({
    id:    milestoneId,
    label: ms.label,
    date:  new Date().toLocaleDateString(),
  });
  saveProgress();
  renderMotivation();
}
