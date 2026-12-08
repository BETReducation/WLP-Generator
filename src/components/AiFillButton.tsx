import { useRef, useState } from 'react';
import { usePlan } from '../store/PlanContext';
import type { AiLessonContent } from '../store/planReducer';
import type { Subject } from '../types';
import { newId } from '../utils/id';
import { guessWeekName } from '../utils/weekName';
import { Modal } from './Modal';

interface AiImportData {
  source: string;
  subjectId: string;
  generatedAt: string;
  lessons: AiLessonContent[];
}

interface Textbook {
  id: string;
  name: string;
  path: string;
  subjectIds: string[];
}

const TEXTBOOKS: Textbook[] = [
  {
    id: 'al-econ-tb',
    name: 'Cambridge A-Level Economics (4th Ed)',
    path: 'textbooks/Economics A-Level/Cambridge International AS  A level Economics Coursebook 4th Edition (Colin Bamford  Susan Grant).pdf',
    subjectIds: ['al-econ'],
  },
  {
    id: 'al-cs-tb',
    name: 'A-Level Computer Science (2023)',
    path: 'textbooks/Computer Science A-Level/A-Level Computer Science 2023.pdf',
    subjectIds: ['al-cs'],
  },
  {
    id: 'igcse-cs-tb',
    name: 'Cambridge IGCSE Computer Science (2nd Ed)',
    path: 'textbooks/Computer Science GCSE/Cambridge IGCSE Computer Science 2nd Edition Course Book.pdf',
    subjectIds: ['ig1-cs', 'ig2-cs'],
  },
  {
    id: 'igcse-econ-tb',
    name: 'Cambridge IGCSE & O Level Economics',
    path: 'textbooks/Economics GCSE/cambridge igcse and o level economics v2.pdf',
    subjectIds: ['ig2-econ'],
  },
];

function buildPrompt(subject: Subject, textbook: Textbook, chapter: string, draft: string, lessons: number, start: number): string {
  const source = `${textbook.name} — ${chapter || 'Teams draft plan'}`;
  const draftSection = draft
    ? `
**My draft plan (as posted to students on Teams):**
<draft>
${draft}
</draft>

The draft plan decides the content. Where it conflicts with the rules below, follow the draft:
- Cover its topics, in its order, spread sensibly over the lessons requested. Check its section and
  page numbers against the textbook and tell me about any mismatch.
- Use its homework tasks and due dates as written, on the last lesson of the day that sets them.
  Do not invent other homework or add flipped-classroom pre-reading; use "" for Homework elsewhere.
- Reading or note-making it places in a lesson is a lesson activity, so don't assume prior study.
- Keep the LO, Activities and Consolidation line formats below.
`
    : '';
  return `Generate WLP lesson content for the following:

**Textbook:** ${textbook.name}
**File:** ${textbook.path}
**Chapter:** ${chapter || 'see the draft plan below'}
**Lessons to generate:** ${lessons} (lesson ${start} to lesson ${start + lessons - 1}) — start at lesson ${start + 1} of the week; use these exact "lesson" index values in the JSON
**Subject ID:** ${subject.id}
**Subject name:** ${subject.name}
${draftSection}
Read the chapter from the textbook file, then POST the content as JSON to:
${window.location.origin}/api/ai-import
with header: X-AI-Import-Secret: ${AI_IMPORT_SECRET || '<set VITE_AI_IMPORT_SECRET and redeploy>'}

Use this exact JSON structure as the POST body:
{
  "source": ${JSON.stringify(source)},
  "subjectId": "${subject.id}",
  "generatedAt": "${new Date().toISOString().slice(0, 10)}",
  "lessons": [
    { "lesson": 0, "LO": "...", "Activities": "...", "Consolidation": "...", "Homework": "..." }
  ]
}

Keep everything short and precise — the WLP must be scannable. Each category value is a
newline-separated string; every line becomes one bullet in the app. No "I do / We do / You do"
structure (the school no longer uses it).

This is still a flipped-classroom model: homework comes BEFORE the lesson and delivers the new
content; the lesson itself practises and deepens it. Students are expected to have done the
homework, so lesson content should assume that knowledge.

For each lesson entry:
- **Homework**: a specific note-making task from the chapter, with the section number and page
  range ("make notes on 1.2.2 - Representation of sound (p29-30) covering...") plus, where
  genuinely relevant, a specific video (name the topic/search term if you can't give a real URL).
  Grounded in the chapter, not invented.
- **LO**: exactly 4 lines, in this order:
  1. One clear learning objective, drawn from the chapter content
  2. "Learn: ..." — knowledge to secure, e.g. definitions, writing a paragraph, key terms
  3. "Explore: ..." — seeing it in action, e.g. watch an explainer, see the code run, apply the
     diagram/chart to a real context
  4. "Practice: ..." — using the knowledge, e.g. questions with support, exam-style questions
  Keep the "Learn", "Explore" and "Practice" labels exactly as written, but vary what each one
  says to fit the lesson's content. Each success criterion is one short line.
- **Activities**: exactly 3 lines, one short bullet per activity, each enabling students to meet
  one of the success criteria (grounded in the chapter's examples, figures or textbook
  questions). Terse and simple — no explanations, no sub-points.
- **Consolidation**: exactly 2 lines:
  1. "Review: ..." — a review of the learning and how the success criteria were met
  2. "Next steps: ..." — what comes next (following topic or what to prepare)

Use curl, e.g.:
curl -X POST ${window.location.origin}/api/ai-import \\
  -H "Content-Type: application/json" \\
  -H "X-AI-Import-Secret: ${AI_IMPORT_SECRET || '<set VITE_AI_IMPORT_SECRET and redeploy>'}" \\
  -d @/path/to/generated.json

When done, tell me to click ✦ AI Fill on ${subject.name} in the app.`;
}

function chunkByWeek(lessons: AiLessonContent[], periods: number): AiLessonContent[][] {
  const byWeek = new Map<number, AiLessonContent[]>();
  for (const l of lessons) {
    const w = Math.floor(l.lesson / periods);
    byWeek.set(w, [...(byWeek.get(w) ?? []), l]);
  }
  return [...byWeek.entries()].sort((a, b) => a[0] - b[0]).map(([, chunk]) => chunk);
}

// Baked in at build time from Railway's VITE_AI_IMPORT_SECRET so the prompt can tell
// Claude Code what to send — this is a shared secret to keep randoms from POSTing
// junk to the endpoint, not a real security boundary (it's visible in the page source).
const AI_IMPORT_SECRET = import.meta.env.VITE_AI_IMPORT_SECRET as string | undefined;

export function AiFillButton({ subject }: { subject: Subject }) {
  const { state, currentWeek, dispatch } = usePlan();

  const defaultTextbook = TEXTBOOKS.find((tb) => tb.subjectIds.includes(subject.id)) ?? TEXTBOOKS[0];
  const periods = subject.periods;

  const [open, setOpen] = useState(false);
  const [textbookId, setTextbookId] = useState(defaultTextbook.id);
  const [chapter, setChapter] = useState('');
  const [draft, setDraft] = useState('');
  const [lessonCount, setLessonCount] = useState(subject.periods);
  const [fromLesson, setFromLesson] = useState(1);
  const [prompt, setPrompt] = useState('');
  const [copied, setCopied] = useState(false);
  const [importStatus, setImportStatus] = useState<'idle' | 'loading' | 'preview' | 'error'>('idle');
  const [importData, setImportData] = useState<AiImportData | null>(null);
  const [importError, setImportError] = useState('');
  // One entry per week's worth of overflow lessons beyond the current week. Each is 'new'
  // (create a fresh week), 'none' (skip), or the id of an existing week to import into.
  const [overflowTargets, setOverflowTargets] = useState<string[]>([]);
  const [overflowNewWeekNames, setOverflowNewWeekNames] = useState<string[]>([]);
  const promptRef = useRef<HTMLTextAreaElement>(null);

  const selectedTextbook = TEXTBOOKS.find((tb) => tb.id === textbookId) ?? defaultTextbook;

  // A week's grid only has room for `periods` lessons, so a generated batch longer than that
  // needs to be split one week's worth at a time. Weeks are derived from each lesson's own
  // index (floor(lesson / periods)), so a batch can start part-way through a week — e.g. lessons
  // 4-10 for a 7-period class fill the rest of this week, then the first 4 slots of the next.
  const rawChunks = importData ? chunkByWeek(importData.lessons, periods) : [];
  const inWeekLessons = (rawChunks[0] ?? []).map((l) => ({ ...l, lesson: l.lesson % periods }));
  const overflowChunks = rawChunks.slice(1).map((chunk) => ({
    startLesson: chunk[0].lesson + 1,
    endLesson: chunk[chunk.length - 1].lesson + 1,
    lessons: chunk.map((l) => ({ ...l, lesson: l.lesson % periods })),
  }));

  const overflowChunkInfo = overflowChunks.map((chunk, i) => {
    const target = overflowTargets[i] ?? 'new';
    const existingWeek = target !== 'new' && target !== 'none' ? state.weeks.find((w) => w.id === target) : undefined;
    const weekName =
      target === 'none' ? null : target === 'new' ? overflowNewWeekNames[i]?.trim() || 'New week' : (existingWeek?.name ?? 'Unknown week');
    // Only warn about overwriting when the target week actually has content there already —
    // a brand-new or still-empty week doesn't need an alarming "this will overwrite" message.
    const hasContent = existingWeek
      ? chunk.lessons.some((l) => {
          const cell = existingWeek.grid[subject.id]?.[l.lesson];
          return cell && Object.values(cell).some((lines) => lines && lines.length > 0);
        })
      : false;
    return { ...chunk, target, weekName, hasContent };
  });

  function updateOverflowTarget(index: number, value: string) {
    setOverflowTargets((prev) => prev.map((t, i) => (i === index ? value : t)));
  }

  function updateOverflowNewWeekName(index: number, value: string) {
    setOverflowNewWeekNames((prev) => prev.map((n, i) => (i === index ? value : n)));
  }

  function handleOpen() {
    setTextbookId(defaultTextbook.id);
    setChapter('');
    setDraft('');
    setLessonCount(subject.periods);
    setFromLesson(1);
    setPrompt('');
    setCopied(false);
    setImportStatus('idle');
    setImportData(null);
    setOpen(true);
  }

  function handleClose() {
    setOpen(false);
    setPrompt('');
    setImportStatus('idle');
    setImportData(null);
  }

  function handleGenerate() {
    if (!chapter.trim() && !draft.trim()) return;
    setPrompt(buildPrompt(subject, selectedTextbook, chapter.trim(), draft.trim(), lessonCount, fromLesson - 1));
  }

  async function handleCopy() {
    if (!prompt) return;
    await navigator.clipboard.writeText(prompt);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  }

  async function handleImport() {
    setImportStatus('loading');
    try {
      const res = await fetch('/api/ai-import?t=' + Date.now());
      if (!res.ok) throw new Error('No AI content found — paste the prompt into Claude Code and try again.');
      const json = (await res.json()) as AiImportData;
      if (!json.lessons || !json.subjectId) throw new Error('The JSON file does not look like valid AI content.');
      if (json.subjectId !== subject.id) {
        throw new Error(
          `This content was generated for "${json.subjectId}", not "${subject.id}".\nRegenerate the prompt for the correct subject.`,
        );
      }

      const overflowChunkCount = Math.max(0, chunkByWeek(json.lessons, periods).length - 1);
      const targets: string[] = [];
      const names: string[] = [];
      for (let i = 0; i < overflowChunkCount; i++) {
        const guessedName = guessWeekName(currentWeek.name, i + 1);
        const matchingWeek = state.weeks.find(
          (w) => w.id !== currentWeek.id && w.name.trim().toLowerCase() === guessedName.trim().toLowerCase(),
        );
        targets.push(matchingWeek ? matchingWeek.id : 'new');
        names.push(guessedName);
      }

      setImportData(json);
      setOverflowTargets(targets);
      setOverflowNewWeekNames(names);
      setImportStatus('preview');
    } catch (e) {
      setImportError(e instanceof Error ? e.message : 'Unknown error');
      setImportStatus('error');
    }
  }

  function handleConfirmImport() {
    if (!importData) return;
    const originalWeekId = currentWeek.id;
    if (inWeekLessons.length > 0) {
      dispatch({ type: 'IMPORT_AI_CONTENT', weekId: originalWeekId, subjectId: subject.id, lessons: inWeekLessons });
    }
    let createdNewWeek = false;
    overflowChunkInfo.forEach((chunk, i) => {
      if (chunk.lessons.length === 0) return;
      if (chunk.target === 'new') {
        const weekId = newId();
        dispatch({
          type: 'NEW_WEEK',
          id: weekId,
          name: overflowNewWeekNames[i]?.trim() || guessWeekName(currentWeek.name, i + 1),
        });
        dispatch({ type: 'IMPORT_AI_CONTENT', weekId, subjectId: subject.id, lessons: chunk.lessons });
        createdNewWeek = true;
      } else if (chunk.target !== 'none') {
        dispatch({ type: 'IMPORT_AI_CONTENT', weekId: chunk.target, subjectId: subject.id, lessons: chunk.lessons });
      }
    });
    if (createdNewWeek) {
      // NEW_WEEK switches the current week to the one it just created — stay on the week the
      // user was actually working in instead of yanking them onto the last overflow week.
      dispatch({ type: 'SWITCH_WEEK', weekId: originalWeekId });
    }
    handleClose();
  }

  return (
    <>
      <button type="button" className="btn-ai" onClick={handleOpen} title="Generate AI lesson content">
        ✦ AI Fill
      </button>

      {open && (
        <Modal title={`AI Fill — ${subject.name}`} onClose={handleClose} wide>
          <div className="ai-modal">

            {/* ── Step 1: Configure ── */}
            <section className="ai-step">
              <h3 className="ai-step-title">1. Configure</h3>
              <div className="ai-form">
                <label>
                  Textbook
                  <select value={textbookId} onChange={(e) => setTextbookId(e.target.value)}>
                    {TEXTBOOKS.map((tb) => (
                      <option key={tb.id} value={tb.id}>
                        {tb.name}{tb.subjectIds.includes(subject.id) ? ' ★' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Chapter
                  <input
                    type="text"
                    placeholder="e.g. Chapter 30 — Utility"
                    value={chapter}
                    onChange={(e) => setChapter(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') handleGenerate(); }}
                  />
                </label>
                <label>
                  From lesson
                  <input
                    type="number"
                    min={1}
                    max={periods}
                    value={fromLesson}
                    onChange={(e) => setFromLesson(Math.min(periods, Math.max(1, Number(e.target.value))))}
                  />
                </label>
                <label>
                  Number of lessons
                  <input
                    type="number"
                    min={1}
                    max={40}
                    value={lessonCount}
                    onChange={(e) => setLessonCount(Math.max(1, Number(e.target.value)))}
                  />
                </label>
              </div>
              <label className="ai-draft">
                Draft plan from Teams (optional — use instead of, or with, the chapter)
                <textarea
                  rows={6}
                  placeholder="Paste your Teams plan here"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
              </label>
              <p className="ai-status-msg">
                {subject.name} has {periods} lesson{periods !== 1 ? 's' : ''} per week. "From lesson" starts
                partway through the current week. If the lessons run past the end of the week, the extra lessons will be split one week's worth at a time — on import you'll be offered a
                destination week for each batch.
              </p>
              <button
                type="button"
                className="btn-primary"
                onClick={handleGenerate}
                disabled={!chapter.trim() && !draft.trim()}
              >
                Generate Prompt
              </button>
            </section>

            {/* ── Step 2: Copy prompt ── */}
            {prompt && (
              <section className="ai-step">
                <h3 className="ai-step-title">2. Copy &amp; paste into Claude Code</h3>
                <textarea
                  ref={promptRef}
                  className="ai-prompt-output"
                  readOnly
                  value={prompt}
                  rows={8}
                  onClick={() => promptRef.current?.select()}
                />
                <button type="button" className="btn-primary" onClick={handleCopy}>
                  {copied ? 'Copied ✓' : 'Copy Prompt'}
                </button>
              </section>
            )}

            {/* ── Step 3: Import ── */}
            <section className="ai-step">
              <h3 className="ai-step-title">3. Import after Claude generates the content</h3>
              <p className="ai-status-msg">
                Already have content generated for {subject.name} (from this session or an earlier one)? You can
                import it directly — no need to regenerate the prompt above first.
              </p>

                {importStatus === 'idle' && (
                  <button type="button" className="btn-secondary" onClick={handleImport}>
                    Import AI Content
                  </button>
                )}

                {importStatus === 'loading' && (
                  <p className="ai-status-msg">Loading…</p>
                )}

                {importStatus === 'error' && (
                  <div>
                    <p className="ai-fill-error-msg">{importError}</p>
                    <button type="button" className="btn-secondary" onClick={() => setImportStatus('idle')}>
                      Try Again
                    </button>
                  </div>
                )}

                {importStatus === 'preview' && importData && (
                  <div className="ai-fill-preview">
                    <p className="ai-fill-source"><strong>Source:</strong> {importData.source}</p>

                    {inWeekLessons.length > 0 && (
                      <>
                        <p className="ai-fill-warning">
                          This will <strong>overwrite</strong> existing content in {inWeekLessons.length} lesson
                          {inWeekLessons.length !== 1 ? 's' : ''} for <strong>{subject.name}</strong> in the
                          current week ("{currentWeek.name}").
                        </p>
                        <div className="ai-fill-lesson-list">
                          {inWeekLessons.map((l) => (
                            <div key={l.lesson} className="ai-fill-lesson">
                              <h4>Lesson {l.lesson + 1}</h4>
                              <dl>
                                <dt>LO</dt><dd>{l.LO}</dd>
                                <dt>Activities</dt><dd>{l.Activities}</dd>
                                <dt>Consolidation</dt><dd>{l.Consolidation}</dd>
                                <dt>Homework</dt><dd>{l.Homework}</dd>
                              </dl>
                            </div>
                          ))}
                        </div>
                      </>
                    )}

                    {overflowChunkInfo.length > 0 && (
                      <p className="ai-fill-warning">
                        {subject.name} only has {periods} lesson{periods !== 1 ? 's' : ''} per week, so the
                        remaining {importData.lessons.length - inWeekLessons.length} lessons span{' '}
                        {overflowChunkInfo.length} more week{overflowChunkInfo.length !== 1 ? 's' : ''}. Choose a
                        destination for each below.
                      </p>
                    )}

                    {overflowChunkInfo.map((chunk, i) => (
                      <div key={i} className="ai-step" style={{ background: 'transparent' }}>
                        <h3 className="ai-step-title">
                          Lessons {chunk.startLesson}
                          {chunk.endLesson !== chunk.startLesson ? `-${chunk.endLesson}` : ''}
                        </h3>
                        <label className="ai-fill-new-week-name">
                          Put these {chunk.lessons.length} lesson{chunk.lessons.length !== 1 ? 's' : ''} into
                          <select value={chunk.target} onChange={(e) => updateOverflowTarget(i, e.target.value)}>
                            <option value="new">A new week</option>
                            {state.weeks
                              .filter((w) => w.id !== currentWeek.id)
                              .map((w) => (
                                <option key={w.id} value={w.id}>
                                  {w.name} (existing)
                                </option>
                              ))}
                            <option value="none">Don't import these</option>
                          </select>
                        </label>
                        {chunk.target === 'new' && (
                          <label className="ai-fill-new-week-name">
                            New week name
                            <input
                              type="text"
                              value={overflowNewWeekNames[i] ?? ''}
                              onChange={(e) => updateOverflowNewWeekName(i, e.target.value)}
                            />
                          </label>
                        )}
                        {chunk.target !== 'none' && chunk.target !== 'new' && chunk.hasContent && (
                          <p className="ai-fill-warning">
                            "{chunk.weekName}" already has content in this range — this will{' '}
                            <strong>overwrite</strong> the existing {chunk.lessons.length} lesson
                            {chunk.lessons.length !== 1 ? 's' : ''} of <strong>{subject.name}</strong> there.
                          </p>
                        )}
                        {chunk.target !== 'none' && chunk.target !== 'new' && !chunk.hasContent && (
                          <p className="ai-status-msg">
                            "{chunk.weekName}" doesn't have any {subject.name} content in this range yet — these
                            lessons will be added there safely.
                          </p>
                        )}
                        <div className="ai-fill-lesson-list">
                          {chunk.lessons.map((l) => (
                            <div key={l.lesson} className="ai-fill-lesson">
                              <h4>
                                {chunk.weekName ?? 'Not imported'} — Lesson {l.lesson + 1}
                              </h4>
                              <dl>
                                <dt>LO</dt><dd>{l.LO}</dd>
                                <dt>Activities</dt><dd>{l.Activities}</dd>
                                <dt>Consolidation</dt><dd>{l.Consolidation}</dd>
                                <dt>Homework</dt><dd>{l.Homework}</dd>
                              </dl>
                            </div>
                          ))}
                        </div>
                      </div>
                    ))}

                    <div className="ai-fill-actions">
                      <button type="button" className="btn-primary" onClick={handleConfirmImport}>
                        Confirm Import
                      </button>
                      <button type="button" className="btn-secondary" onClick={() => setImportStatus('idle')}>
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
            </section>

          </div>
        </Modal>
      )}
    </>
  );
}
