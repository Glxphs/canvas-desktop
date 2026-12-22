import { describe, expect, it } from "vitest";
import {
  formatCombinedQuizStudyGuide,
  formatQuizAsMarkdown,
  htmlToReadableMarkdown,
  mergeQuizReviewQuestions,
} from "../quizExport";
import { shouldSyncQuizzes } from "../localData";
import type { CanvasQuiz, QuizSubmission } from "@/types/canvas";

describe("quizExport", () => {
  it("converts basic HTML to clean readable Markdown", () => {
    expect(
      htmlToReadableMarkdown("<p>What is <strong>2 + 2</strong>?</p><p>Pick <em>one</em>.</p>")
    ).toBe("What is **2 + 2**?\nPick *one*.");
  });

  it("merges question details, student answers, and correct answer weights into Markdown", () => {
    const quiz: CanvasQuiz = {
      id: 10,
      title: "Week 2 Quiz",
      html_url: "https://canvas.test/courses/1/quizzes/10",
      description: "<p>Answer all questions.</p>",
      quiz_type: "assignment",
      allowed_attempts: 1,
      question_count: 1,
      points_possible: 5,
      show_correct_answers: true,
    };

    const sub: QuizSubmission = {
      id: 50,
      quiz_id: 10,
      user_id: 1,
      attempt: 1,
      attempts_left: 0,
      score: 5,
      quiz_points_possible: 5,
      workflow_state: "complete",
    };

    const merged = mergeQuizReviewQuestions(
      [
        {
          id: 100,
          quiz_id: 10,
          position: 1,
          question_name: "Q1",
          question_type: "multiple_choice_question",
          question_text: "<p>Capital of France?</p>",
          points_possible: 5,
          answers: [
            { id: 1, text: "London" },
            { id: 2, text: "Paris" },
          ],
          answer: 2,
        },
      ],
      [
        {
          id: 100,
          quiz_id: 10,
          position: 1,
          question_name: "Q1",
          question_type: "multiple_choice_question",
          question_text: "<p>Capital of France?</p>",
          points_possible: 5,
          answers: [
            { id: 1, text: "London", weight: 0 },
            { id: 2, text: "Paris", weight: 100 },
          ],
        },
      ],
      [
        {
          question_id: 100,
          answer_id: 2,
          points: 5,
          correct: true,
        },
      ]
    );

    const md = formatQuizAsMarkdown({
      quiz,
      courseName: "GEO 101",
      reviewSub: sub,
      questions: merged,
    });

    expect(md).toContain("# Week 2 Quiz");
    expect(md).toContain("- **Course:** GEO 101");
    expect(md).toContain("- **Score:** 5 / 5");
    expect(md).toContain("### Question 1 (5 / 5 pts) — Correct");
    expect(md).toContain("Capital of France?");
    expect(md).toContain("- [ ] London");
    expect(md).toContain("- [x] Paris (*Your answer*, **Correct**)");

    const practiceMd = formatQuizAsMarkdown({
      quiz,
      courseName: "GEO 101",
      reviewSub: sub,
      questions: merged,
      mode: "practice",
    });
    expect(practiceMd).toContain("# Week 2 Quiz (Practice)");
    expect(practiceMd).toContain("- [ ] Paris");
    expect(practiceMd).not.toContain("*Your answer*");
    expect(practiceMd).toContain("<summary>Answer Key</summary>");
    expect(practiceMd).toContain("- **Q1:** Paris");

    const combined = formatCombinedQuizStudyGuide({
      courseName: "GEO 101",
      mode: "practice",
      entries: [{ quiz, reviewSub: sub, questions: merged }],
    });
    expect(combined).toContain("# GEO 101 — Quiz Study Guide (Practice Mode)");
    expect(combined).toContain("## Week 2 Quiz (Practice)");
  });

  it("respects sync filter for quizzes", () => {
    expect(shouldSyncQuizzes({ categories: [], customExtensions: "" })).toBe(true);
    expect(shouldSyncQuizzes({ categories: ["pdf"], customExtensions: "" })).toBe(false);
    expect(shouldSyncQuizzes({ categories: ["pdf", "quiz"], customExtensions: "" })).toBe(true);
    expect(shouldSyncQuizzes({ categories: ["pdf"], customExtensions: "md" })).toBe(true);
  });
});
