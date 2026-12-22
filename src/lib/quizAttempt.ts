import type { CanvasQuiz, QuizQuestion, QuizSubmission } from "@/types/canvas";

export type QuestionCapability =
  | "supported"
  | "informational"
  | "unsupported"
  | "malformed";

const SUPPORTED_QUESTION_TYPES = new Set([
  "multiple_choice_question",
  "true_false_question",
  "multiple_answers_question",
  "short_answer_question",
  "numerical_question",
  "essay_question",
]);

const CHOICE_QUESTION_TYPES = new Set([
  "multiple_choice_question",
  "true_false_question",
  "multiple_answers_question",
]);

const INFORMATIONAL_QUESTION_TYPES = new Set(["text_only_question"]);

const UNSUPPORTED_LABELS: Record<string, string> = {
  matching_question: "Matching",
  multiple_dropdowns_question: "Multiple dropdowns",
  fill_in_multiple_blanks_question: "Fill in multiple blanks",
  calculated_question: "Formula / calculated",
  file_upload_question: "File upload",
};

export function classifyQuizQuestion(q: QuizQuestion): {
  capability: QuestionCapability;
  reason?: string;
} {
  if (INFORMATIONAL_QUESTION_TYPES.has(q.question_type)) {
    return { capability: "informational" };
  }
  if (!SUPPORTED_QUESTION_TYPES.has(q.question_type)) {
    const label = UNSUPPORTED_LABELS[q.question_type] ?? q.question_type ?? "Unknown";
    return {
      capability: "unsupported",
      reason: `Question type "${label}" is not supported in Canvas Desktop.`,
    };
  }
  if (CHOICE_QUESTION_TYPES.has(q.question_type)) {
    if (!Array.isArray(q.answers) || q.answers.length === 0) {
      return {
        capability: "malformed",
        reason: "Choice question is missing answer options.",
      };
    }
  }
  return { capability: "supported" };
}

export function isQuestionAnswered(question: QuizQuestion, value: unknown): boolean {
  const { capability } = classifyQuizQuestion(question);
  if (capability !== "supported") return false;
  if (value === null || value === undefined) return false;
  // Numeric 0 and boolean false are valid answers
  if (typeof value === "number") return Number.isFinite(value);
  if (typeof value === "boolean") return true;
  if (Array.isArray(value)) return value.length > 0;
  if (typeof value === "string") return value.trim().length > 0;
  return false;
}

export function inspectQuizPreStartRestrictions(quiz: CanvasQuiz): {
  canStartInApp: boolean;
  reasons: string[];
} {
  const reasons: string[] = [];
  if (quiz.locked_for_user) {
    reasons.push(quiz.lock_explanation || "This quiz is currently locked.");
  }
  if (quiz.require_lockdown_browser) {
    reasons.push("This quiz requires LockDown Browser.");
  }
  if (quiz.ip_filter) {
    reasons.push("This quiz has an IP address restriction.");
  }
  if (quiz.one_question_at_a_time) {
    reasons.push("One-question-at-a-time quizzes must be taken in Canvas.");
  }
  if (quiz.cant_go_back) {
    reasons.push("Quizzes that lock previous questions must be taken in Canvas.");
  }
  return { canStartInApp: reasons.length === 0, reasons };
}

export interface QuizCompletionGuardInput {
  quiz: CanvasQuiz;
  activeSub: QuizSubmission | null;
  questions: QuizQuestion[];
  answers: Record<number, unknown>;
  questionsLoaded: boolean;
  loadError?: string | null;
  pendingSaveError?: string | null;
}

export interface QuizCompletionGuardResult {
  canSubmit: boolean;
  reasons: string[];
  answeredCount: number;
  blankCount: number;
  informationalCount: number;
  unsupportedQuestions: QuizQuestion[];
  malformedQuestions: QuizQuestion[];
  blankQuestions: QuizQuestion[];
}

export function evaluateQuizCompletionGuard(
  input: QuizCompletionGuardInput
): QuizCompletionGuardResult {
  const {
    quiz,
    activeSub,
    questions,
    answers,
    questionsLoaded,
    loadError,
    pendingSaveError,
  } = input;

  const reasons: string[] = [];
  const unsupportedQuestions: QuizQuestion[] = [];
  const malformedQuestions: QuizQuestion[] = [];
  const blankQuestions: QuizQuestion[] = [];
  let answeredCount = 0;
  let informationalCount = 0;

  if (!activeSub) {
    reasons.push("No active quiz attempt found.");
  } else if (!activeSub.validation_token) {
    reasons.push("Quiz session is missing its validation token.");
  }

  if (loadError) {
    reasons.push("Quiz questions failed to load completely.");
  } else if (!questionsLoaded) {
    reasons.push("Quiz questions have not finished loading.");
  }

  if (pendingSaveError) {
    reasons.push("One or more answers failed to save.");
  }

  if (questionsLoaded && !loadError && quiz.question_count > 0 && questions.length < quiz.question_count) {
    reasons.push(
      `Only ${questions.length} of ${quiz.question_count} questions loaded.`
    );
  }

  for (const q of questions) {
    const info = classifyQuizQuestion(q);
    if (info.capability === "informational") {
      informationalCount += 1;
      continue;
    }
    if (info.capability === "unsupported") {
      unsupportedQuestions.push(q);
      continue;
    }
    if (info.capability === "malformed") {
      malformedQuestions.push(q);
      continue;
    }
    if (isQuestionAnswered(q, answers[q.id])) {
      answeredCount += 1;
    } else {
      blankQuestions.push(q);
    }
  }

  if (unsupportedQuestions.length > 0) {
    reasons.push(
      `${unsupportedQuestions.length} question${unsupportedQuestions.length === 1 ? " uses" : "s use"} an unsupported format and cannot be answered in this app.`
    );
  }
  if (malformedQuestions.length > 0) {
    reasons.push(
      `${malformedQuestions.length} question${malformedQuestions.length === 1 ? " is" : "s are"} missing required answer controls.`
    );
  }

  return {
    canSubmit: reasons.length === 0,
    reasons,
    answeredCount,
    blankCount: blankQuestions.length,
    informationalCount,
    unsupportedQuestions,
    malformedQuestions,
    blankQuestions,
  };
}

export function getActiveAttemptCanvasUrl(
  quiz: CanvasQuiz,
  activeSub?: QuizSubmission | null
): string {
  // Never route an in-progress attempt to a previous result_url
  if (activeSub?.html_url) return activeSub.html_url;
  return quiz.html_url;
}

export function getRemainingSeconds(
  quiz: CanvasQuiz,
  activeSub: QuizSubmission,
  nowMs = Date.now()
): number | null {
  if (activeSub.end_at) {
    const endMs = Date.parse(activeSub.end_at);
    if (Number.isFinite(endMs)) {
      return Math.max(0, Math.floor((endMs - nowMs) / 1000));
    }
  }
  if (quiz.time_limit && quiz.time_limit > 0 && activeSub.started_at) {
    const startMs = Date.parse(activeSub.started_at);
    if (Number.isFinite(startMs)) {
      const endMs = startMs + quiz.time_limit * 60_000;
      return Math.max(0, Math.floor((endMs - nowMs) / 1000));
    }
  }
  return null;
}

export function formatCountdownClock(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const hrs = Math.floor(s / 3600);
  const mins = Math.floor((s % 3600) / 60);
  const secs = s % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${mins}:${String(secs).padStart(2, "0")}`;
}

export function findResumableSubmission(
  submissions: QuizSubmission[]
): QuizSubmission | null {
  const sorted = [...submissions].sort((a, b) => (b.attempt ?? 0) - (a.attempt ?? 0));
  return (
    sorted.find(
      (s) => s.workflow_state === "untaken" && !s.finished_at && Boolean(s.validation_token)
    ) ?? null
  );
}
