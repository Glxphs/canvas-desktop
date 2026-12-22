import { canvasApi } from "@/lib/canvasApi";
import type {
  CanvasQuiz,
  QuizQuestion,
  QuizQuestionAnswer,
  QuizSubmission,
  QuizSubmissionDataItem,
} from "@/types/canvas";

export interface MergedReviewQuestion {
  id: number;
  position: number;
  questionName: string;
  questionType: string;
  questionText: string;
  pointsPossible: number;
  pointsEarned?: number | null;
  correct?: boolean | "partial" | "defined" | string;
  answers: QuizQuestionAnswer[];
  studentAnswer?: unknown;
  studentText?: string | null;
  studentAnswerIds: Set<number>;
  comments?: string | null;
}

export function isResultsHiddenForSub(
  quiz: CanvasQuiz,
  sub: QuizSubmission | null
): boolean {
  if (quiz.hide_results === "always") return true;
  if (
    quiz.hide_results === "until_after_last_attempt" &&
    sub &&
    sub.attempts_left > 0
  ) {
    return true;
  }
  return false;
}

export function areCorrectAnswersVisible(quiz: CanvasQuiz): boolean {
  if (quiz.hide_results === "always") return false;
  if (quiz.show_correct_answers === false) return false;
  const now = Date.now();
  if (quiz.show_correct_answers_at) {
    const t = Date.parse(quiz.show_correct_answers_at);
    if (Number.isFinite(t) && now < t) return false;
  }
  if (quiz.hide_correct_answers_at) {
    const t = Date.parse(quiz.hide_correct_answers_at);
    if (Number.isFinite(t) && now > t) return false;
  }
  return true;
}

export function extractStudentAnswerIds(
  rawAnswer: unknown,
  subData?: QuizSubmissionDataItem
): Set<number> {
  const ids = new Set<number>();
  const addVal = (v: unknown) => {
    if (typeof v === "number" && Number.isFinite(v)) ids.add(v);
    else if (typeof v === "string" && /^\d+$/.test(v.trim())) {
      ids.add(Number(v.trim()));
    }
  };
  if (Array.isArray(rawAnswer)) {
    rawAnswer.forEach(addVal);
  } else {
    addVal(rawAnswer);
  }
  if (subData) {
    addVal(subData.answer_id);
    for (const [k, v] of Object.entries(subData)) {
      const m = k.match(/^answer_(\d+)$/);
      if (m && (v === "1" || v === 1 || v === true || v === "true")) {
        ids.add(Number(m[1]));
      }
    }
  }
  return ids;
}

export function mergeQuizReviewQuestions(
  subQuestions: QuizQuestion[],
  quizQuestions: QuizQuestion[],
  submissionData: QuizSubmissionDataItem[]
): MergedReviewQuestion[] {
  const quizQMap = new Map<number, QuizQuestion>();
  for (const q of quizQuestions) quizQMap.set(q.id, q);

  const subQMap = new Map<number, QuizQuestion>();
  for (const q of subQuestions) subQMap.set(q.id, q);

  const subDataMap = new Map<number, QuizSubmissionDataItem>();
  for (const sd of submissionData) {
    if (sd.question_id != null) subDataMap.set(Number(sd.question_id), sd);
  }

  const orderedIds: number[] = [];
  const seen = new Set<number>();
  const addId = (id: number) => {
    if (!seen.has(id)) {
      seen.add(id);
      orderedIds.push(id);
    }
  };
  subQuestions.forEach((q) => addId(q.id));
  quizQuestions.forEach((q) => addId(q.id));
  submissionData.forEach((sd) => {
    if (sd.question_id != null) addId(Number(sd.question_id));
  });

  return orderedIds.map((id, idx) => {
    const sq = subQMap.get(id);
    const qq = quizQMap.get(id);
    const sd = subDataMap.get(id);

    const answerMap = new Map<number, QuizQuestionAnswer>();
    for (const a of qq?.answers ?? []) answerMap.set(a.id, { ...a });
    for (const a of sq?.answers ?? []) {
      const existing = answerMap.get(a.id);
      answerMap.set(
        a.id,
        existing ? { ...existing, ...a, weight: existing.weight ?? a.weight } : { ...a }
      );
    }
    const mergedAnswers = Array.from(answerMap.values());

    const rawAnswer = sq?.answer ?? sd?.text ?? sd?.answer_id;
    const studentAnswerIds = extractStudentAnswerIds(sq?.answer, sd);
    const studentText =
      typeof sd?.text === "string" && sd.text.trim()
        ? sd.text
        : typeof sq?.answer === "string" &&
            sq.answer.trim() &&
            studentAnswerIds.size === 0
          ? sq.answer
          : null;

    const correct = sd?.correct ?? sq?.correct;
    const pointsEarned = sd?.points ?? sq?.points ?? sq?.score ?? null;
    const comments =
      sd?.more_comments ||
      (correct === true ? qq?.correct_comments ?? sq?.correct_comments : null) ||
      (correct === false ? qq?.incorrect_comments ?? sq?.incorrect_comments : null) ||
      qq?.neutral_comments ||
      sq?.neutral_comments ||
      null;

    return {
      id,
      position: sq?.position ?? qq?.position ?? idx + 1,
      questionName: sq?.question_name || qq?.question_name || `Question ${idx + 1}`,
      questionType: sq?.question_type || qq?.question_type || "unknown",
      questionText: sq?.question_text || qq?.question_text || "",
      pointsPossible: sq?.points_possible ?? qq?.points_possible ?? 0,
      pointsEarned,
      correct,
      answers: mergedAnswers,
      studentAnswer: rawAnswer,
      studentText,
      studentAnswerIds,
      comments,
    };
  });
}

export async function fetchQuizReviewData(
  courseId: number,
  quiz: CanvasQuiz,
  reviewSub: QuizSubmission | null
): Promise<MergedReviewQuestion[]> {
  if (isResultsHiddenForSub(quiz, reviewSub)) return [];

  const [subQsRes, quizQsRes, assignSubRes] = await Promise.allSettled([
    reviewSub
      ? canvasApi.getQuizSubmissionQuestions(reviewSub.id)
      : Promise.resolve({ quiz_submission_questions: [] as QuizQuestion[] }),
    canvasApi.getQuizQuestions(courseId, quiz.id, reviewSub?.id, reviewSub?.attempt),
    quiz.assignment_id
      ? canvasApi.getSubmission(courseId, quiz.assignment_id)
      : Promise.resolve(null),
  ]);

  const subQuestions =
    subQsRes.status === "fulfilled"
      ? subQsRes.value.quiz_submission_questions ?? []
      : [];
  const quizQuestions =
    quizQsRes.status === "fulfilled" ? quizQsRes.value ?? [] : [];
  const assignSub =
    assignSubRes.status === "fulfilled" ? assignSubRes.value : null;

  let submissionData: QuizSubmissionDataItem[] = [];
  if (assignSub?.submission_history?.length) {
    const targetAttempt = reviewSub?.attempt;
    const match =
      assignSub.submission_history.find(
        (h) => targetAttempt != null && h.attempt === targetAttempt
      ) ??
      assignSub.submission_history[assignSub.submission_history.length - 1];
    if (Array.isArray(match?.submission_data)) {
      submissionData = match.submission_data;
    }
  }

  return mergeQuizReviewQuestions(subQuestions, quizQuestions, submissionData);
}

export function htmlToReadableMarkdown(html?: string | null): string {
  if (!html) return "";
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6]|blockquote)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "- ")
    .replace(/<strong[^>]*>|<b[^>]*>/gi, "**")
    .replace(/<\/(strong|b)>/gi, "**")
    .replace(/<em[^>]*>|<i[^>]*>/gi, "*")
    .replace(/<\/(em|i)>/gi, "*")
    .replace(/<code[^>]*>/gi, "`")
    .replace(/<\/code>/gi, "`")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export type QuizExportMode = "review" | "practice";

export function formatQuizAsMarkdown(params: {
  quiz: CanvasQuiz;
  courseName?: string;
  reviewSub: QuizSubmission | null;
  questions: MergedReviewQuestion[];
  mode?: QuizExportMode;
}): string {
  const { quiz, courseName, reviewSub, questions, mode = "review" } = params;
  const isPractice = mode === "practice";
  const showCorrect = areCorrectAnswersVisible(quiz);
  const hidden = isResultsHiddenForSub(quiz, reviewSub);
  const lines: string[] = [];

  lines.push(`# ${quiz.title}${isPractice ? " (Practice)" : ""}`);
  lines.push("");

  if (courseName) lines.push(`- **Course:** ${courseName}`);
  if (quiz.due_at) lines.push(`- **Due:** ${quiz.due_at}`);
  if (quiz.points_possible != null) {
    lines.push(`- **Points Possible:** ${quiz.points_possible}`);
  }
  lines.push(`- **Question Count:** ${quiz.question_count}`);
  if (quiz.time_limit) lines.push(`- **Time Limit:** ${quiz.time_limit} min`);
  if (!isPractice && reviewSub) {
    lines.push(`- **Attempt:** ${reviewSub.attempt}`);
    if (reviewSub.score != null) {
      lines.push(
        `- **Score:** ${reviewSub.score} / ${
          reviewSub.quiz_points_possible ?? quiz.points_possible ?? "—"
        }`
      );
    }
    if (reviewSub.finished_at) {
      lines.push(`- **Submitted:** ${reviewSub.finished_at}`);
    }
  }
  if (quiz.html_url) lines.push(`- **Canvas URL:** ${quiz.html_url}`);
  lines.push("");

  const desc = htmlToReadableMarkdown(quiz.description);
  if (desc) {
    lines.push("## Instructions");
    lines.push("");
    lines.push(desc);
    lines.push("");
  }

  lines.push(isPractice ? "## Practice Questions" : "## Questions & Answers");
  lines.push("");

  if (hidden) {
    lines.push(
      "_Quiz results are hidden by the instructor for this attempt._"
    );
    lines.push("");
  } else if (questions.length === 0) {
    lines.push(
      "_Questions were not returned by the Canvas API (either not yet taken or restricted by quiz settings)._"
    );
    lines.push("");
  } else {
    const answerKeyLines: string[] = [];

    questions.forEach((q, idx) => {
      const scorePart =
        !isPractice && q.pointsEarned != null
          ? `${q.pointsEarned} / ${q.pointsPossible} pts`
          : `${q.pointsPossible} pts`;
      const statusPart = isPractice
        ? ""
        : q.correct === true
          ? " — Correct"
          : q.correct === false
            ? " — Incorrect"
            : q.correct === "partial"
              ? " — Partial"
              : "";
      lines.push(`### Question ${idx + 1} (${scorePart})${statusPart}`);
      lines.push("");

      const prompt = htmlToReadableMarkdown(q.questionText);
      if (prompt) {
        lines.push(prompt);
        lines.push("");
      }

      if (q.answers.length > 0) {
        const correctLabels: string[] = [];
        for (const ans of q.answers) {
          const isSelected = q.studentAnswerIds.has(ans.id);
          const isKeyCorrect =
            showCorrect && typeof ans.weight === "number" && ans.weight > 0;
          const label = ans.html
            ? htmlToReadableMarkdown(ans.html)
            : ans.left && ans.right
              ? `${ans.left} -> ${ans.right}`
              : ans.text;
          if (isKeyCorrect) correctLabels.push(label);

          if (isPractice) {
            lines.push(`- [ ] ${label}`);
          } else {
            const tags: string[] = [];
            if (isSelected) tags.push("*Your answer*");
            if (isKeyCorrect) tags.push("**Correct**");
            const suffix = tags.length > 0 ? ` (${tags.join(", ")})` : "";
            lines.push(`- [${isSelected ? "x" : " "}] ${label}${suffix}`);
          }
        }
        lines.push("");

        if (isPractice && correctLabels.length > 0) {
          answerKeyLines.push(
            `- **Q${idx + 1}:** ${correctLabels.join(" | ")}`
          );
        }
      }

      if (!isPractice && q.studentText) {
        lines.push("**Your Answer:**");
        lines.push("");
        for (const tLine of q.studentText.split(/\r?\n/)) {
          lines.push(`> ${tLine}`);
        }
        lines.push("");
      }

      const commentText = htmlToReadableMarkdown(q.comments);
      if (!isPractice && commentText) {
        lines.push("**Feedback:**");
        lines.push("");
        for (const cLine of commentText.split(/\r?\n/)) {
          lines.push(`> ${cLine}`);
        }
        lines.push("");
      }
    });

    if (isPractice && answerKeyLines.length > 0) {
      lines.push("<details>");
      lines.push("<summary>Answer Key</summary>");
      lines.push("");
      lines.push(...answerKeyLines);
      lines.push("");
      lines.push("</details>");
      lines.push("");
    }
  }

  return lines.join("\n").trimEnd() + "\n";
}

export function formatCombinedQuizStudyGuide(params: {
  courseName: string;
  mode: QuizExportMode;
  entries: Array<{
    quiz: CanvasQuiz;
    reviewSub: QuizSubmission | null;
    questions: MergedReviewQuestion[];
  }>;
}): string {
  const { courseName, mode, entries } = params;
  const header = [
    `# ${courseName} — Quiz Study Guide (${
      mode === "practice" ? "Practice Mode" : "Review Mode"
    })`,
    "",
    `- **Quizzes included:** ${entries.length}`,
    `- **Exported:** ${new Date().toISOString()}`,
    "",
    "---",
    "",
  ].join("\n");

  const body = entries
    .map((entry) =>
      formatQuizAsMarkdown({
        quiz: entry.quiz,
        courseName,
        reviewSub: entry.reviewSub,
        questions: entry.questions,
        mode,
      }).replace(/^# /m, "## ")
    )
    .join("\n---\n\n");

  return header + body;
}

export async function exportQuizToMarkdown(
  courseId: number,
  quizId: number,
  courseName?: string,
  mode: QuizExportMode = "review"
): Promise<{
  fileName: string;
  markdown: string;
  quiz: CanvasQuiz;
  reviewSub: QuizSubmission | null;
  questions: MergedReviewQuestion[];
}> {
  const [quiz, subsRes] = await Promise.all([
    canvasApi.getQuiz(courseId, quizId),
    canvasApi
      .getQuizSubmissions(courseId, quizId)
      .catch(() => ({ quiz_submissions: [] as QuizSubmission[] })),
  ]);

  const completed = (subsRes.quiz_submissions ?? [])
    .filter(
      (s) => s.workflow_state !== "untaken" && s.workflow_state !== "preview"
    )
    .sort((a, b) => (b.attempt ?? 0) - (a.attempt ?? 0));
  const latestSub = completed[0] ?? null;

  const questions = await fetchQuizReviewData(courseId, quiz, latestSub);
  const markdown = formatQuizAsMarkdown({
    quiz,
    courseName,
    reviewSub: latestSub,
    questions,
    mode,
  });

  const baseName =
    quiz.title.replace(/[<>:"/\\|?*]+/g, "_").trim() || `Quiz_${quiz.id}`;
  const suffix = mode === "practice" ? " (Practice)" : "";
  const fileName = `${baseName}${suffix}.md`;

  return { fileName, markdown, quiz, reviewSub: latestSub, questions };
}
