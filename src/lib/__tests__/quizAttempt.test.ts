import { describe, expect, it } from "vitest";
import {
  classifyQuizQuestion,
  evaluateQuizCompletionGuard,
  formatCountdownClock,
  getActiveAttemptCanvasUrl,
  getRemainingSeconds,
  inspectQuizPreStartRestrictions,
  isQuestionAnswered,
} from "@/lib/quizAttempt";
import { buildMixedQuiz, buildSupportedQuiz } from "@/test/fixtures/syntheticData";

describe("quizAttempt capability map and completion guard", () => {
  it("classifies supported, informational, unsupported, and malformed questions", () => {
    const { questions } = buildMixedQuiz();
    expect(classifyQuizQuestion(questions[0]).capability).toBe("informational");
    expect(classifyQuizQuestion(questions[1]).capability).toBe("supported");
    expect(classifyQuizQuestion(questions[2]).capability).toBe("unsupported");
    expect(classifyQuizQuestion(questions[3]).capability).toBe("malformed");
    expect(classifyQuizQuestion(questions[4]).capability).toBe("supported");
  });

  it("treats numeric 0 and boolean false as answered", () => {
    const { questions } = buildSupportedQuiz();
    expect(isQuestionAnswered(questions[1], 0)).toBe(true);
    expect(isQuestionAnswered(questions[1], "0")).toBe(true);
    expect(isQuestionAnswered(questions[2], false)).toBe(true);
    expect(isQuestionAnswered(questions[1], "")).toBe(false);
    expect(isQuestionAnswered(questions[1], "   ")).toBe(false);
    expect(isQuestionAnswered(questions[1], null)).toBe(false);
    expect(isQuestionAnswered(questions[1], undefined)).toBe(false);
  });

  it("blocks completion when unsupported or malformed questions exist", () => {
    const { quiz, activeSubmission, questions } = buildMixedQuiz();
    const res = evaluateQuizCompletionGuard({
      quiz,
      activeSub: activeSubmission,
      questions,
      answers: { 2: "0", 5: 51 },
      questionsLoaded: true,
    });
    expect(res.canSubmit).toBe(false);
    expect(res.unsupportedQuestions).toHaveLength(1);
    expect(res.malformedQuestions).toHaveLength(1);
    expect(res.informationalCount).toBe(1);
    expect(res.answeredCount).toBe(2);
    expect(res.blankCount).toBe(0);
  });

  it("allows supported quiz completion and excludes informational items from blank count", () => {
    const { quiz, activeSubmission, questions } = buildSupportedQuiz();
    const res = evaluateQuizCompletionGuard({
      quiz,
      activeSub: activeSubmission,
      questions,
      answers: { 11: 0 },
      questionsLoaded: true,
    });
    expect(res.canSubmit).toBe(true);
    expect(res.informationalCount).toBe(1);
    expect(res.answeredCount).toBe(1);
    expect(res.blankCount).toBe(1);
  });

  it("blocks completion if fewer questions loaded than quiz.question_count", () => {
    const { quiz, activeSubmission, questions } = buildSupportedQuiz();
    const res = evaluateQuizCompletionGuard({
      quiz,
      activeSub: activeSubmission,
      questions: questions.slice(0, 2),
      answers: { 11: 0 },
      questionsLoaded: true,
    });
    expect(res.canSubmit).toBe(false);
    expect(res.reasons.some((r) => r.includes("2 of 3"))).toBe(true);
  });

  it("detects pre-start restrictions before consuming an attempt", () => {
    const { quiz } = buildSupportedQuiz();
    expect(inspectQuizPreStartRestrictions(quiz).canStartInApp).toBe(true);
    expect(
      inspectQuizPreStartRestrictions({ ...quiz, cant_go_back: true }).canStartInApp
    ).toBe(false);
    expect(
      inspectQuizPreStartRestrictions({ ...quiz, one_question_at_a_time: true }).canStartInApp
    ).toBe(false);
    expect(
      inspectQuizPreStartRestrictions({ ...quiz, require_lockdown_browser: true }).canStartInApp
    ).toBe(false);
  });

  it("never returns a previous result_url for an active attempt", () => {
    const { quiz, activeSubmission } = buildSupportedQuiz();
    const url = getActiveAttemptCanvasUrl(quiz, {
      ...activeSubmission,
      html_url: undefined,
      result_url: "https://alpha.instructure.example/courses/101/quizzes/302/history?version=1",
    });
    expect(url).toBe(quiz.html_url);
    expect(url).not.toContain("history");
  });

  it("derives countdown clock from server end_at", () => {
    const { quiz, activeSubmission } = buildSupportedQuiz();
    const now = Date.parse(activeSubmission.started_at!) + 65_000;
    const rem = getRemainingSeconds(quiz, activeSubmission, now);
    expect(rem).toBe(1135);
    expect(formatCountdownClock(rem!)).toBe("18:55");
  });
});
