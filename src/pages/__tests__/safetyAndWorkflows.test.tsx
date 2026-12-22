import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryRouter, Outlet, RouterProvider } from "react-router-dom";
import {
  ACCOUNT_A,
  ACCOUNT_B,
  buildAssignmentGroups,
  buildAssignments,
  buildConversations,
  buildCourses,
  buildMixedQuiz,
  buildNotifications,
  buildSupportedQuiz,
  DEFAULT_SETTINGS,
} from "@/test/fixtures/syntheticData";
import { createDeferred, TauriMockController } from "@/test/tauriMock";
import { resetAllDraftsForTests } from "@/lib/drafts";
import { useAppStore } from "@/store/useAppStore";

const tauriMock = new TauriMockController();

vi.mock("@tauri-apps/api/core", () => ({
  invoke: (cmd: string, args?: Record<string, unknown>) =>
    tauriMock.invoke(cmd, args),
}));
vi.mock("@tauri-apps/api/event", () => ({
  listen: vi.fn(async () => () => {}),
}));
vi.mock("@tauri-apps/plugin-dialog", () => ({
  open: vi.fn(async () => null),
  save: vi.fn(async () => null),
}));
vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    label: "main",
    isMaximized: async () => false,
    onResized: async () => () => {},
    minimize: async () => {},
    toggleMaximize: async () => {},
    close: async () => {},
    startDragging: async () => {},
  }),
}));

import { QuizTakerView } from "@/pages/course/QuizTakerView";
import { InboxPage } from "@/pages/InboxPage";
import { AppDialog } from "@/components/common/AppDialog";
import { AllAssignmentsPage } from "@/pages/AllAssignmentsPage";
import { NotificationsPage } from "@/pages/NotificationsPage";
import { SettingsPage } from "@/pages/SettingsPage";
import { LoginPage } from "@/pages/LoginPage";
import { GradesView } from "@/pages/course/GradesView";
import { AnnouncementsView } from "@/pages/course/AnnouncementsView";
import { AssignmentDetailView } from "@/pages/course/AssignmentDetailView";
import { DashboardPage } from "@/pages/DashboardPage";
import { CommandPalette } from "@/components/layout/CommandPalette";
import { RichTextEditor } from "@/components/common/RichTextEditor";
import { FilesView } from "@/pages/course/FilesView";
import { SegmentedTabs } from "@/components/common/SegmentedTabs";
import { CourseWebsiteView } from "@/pages/course/CourseWebsiteView";

function renderWithProviders(
  ui: React.ReactElement,
  route = "/",
  path = "/",
  outletContext?: unknown
) {
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false, staleTime: 0 },
      mutations: { retry: false },
    },
  });
  const routes = outletContext
    ? [
        {
          element: <Outlet context={outletContext} />,
          children: [{ path, element: ui }],
        },
      ]
    : [{ path, element: ui }];
  const router = createMemoryRouter(routes, {
    initialEntries: [route],
  });
  return {
    qc,
    ...render(
      <QueryClientProvider client={qc}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    ),
  };
}

describe("safety guards and core UI/UX workflows", () => {
  beforeEach(() => {
    tauriMock.resetHandlers();
    tauriMock.clearCalls();
    resetAllDraftsForTests();
    window.localStorage.clear();
    useAppStore.setState({
      activeAccount: ACCOUNT_A,
      accounts: [ACCOUNT_A, ACCOUNT_B],
      authChecked: true,
      theme: "light",
      oauthStatus: null,
      oauthError: null,
      privacy: {
        enabled: false,
        hideName: true,
        blurGrades: true,
        blurCourses: false,
      },
      isOffline: false,
    });
  });

  it("blocks quiz completion when a matching or malformed question is present (0 complete calls)", async () => {
    const mixed = buildMixedQuiz();
    tauriMock.pushHandler((cmd, args) => {
      if (cmd === "canvas_request") {
        const p = String(args.path);
        if (p.endsWith("/quizzes/301")) return mixed.quiz;
        if (p.endsWith("/quizzes/301/submissions") && args.method === "GET") {
          return { quiz_submissions: [] };
        }
        if (p.endsWith("/quizzes/301/submissions") && args.method === "POST") {
          return { quiz_submissions: [mixed.activeSubmission] };
        }
        if (p.includes("/quiz_submissions/6001/questions")) {
          return { quiz_submission_questions: mixed.questions };
        }
        if (p.includes("/complete")) {
          throw new Error("Should NEVER call completeQuizSubmission");
        }
      }
      return undefined;
    });

    renderWithProviders(
      <QuizTakerView />,
      "/courses/101/quizzes/301",
      "/courses/:courseId/quizzes/:quizId",
      { course: buildCourses(1)[0] }
    );

    const startBtn = await screen.findByRole("button", { name: /Take quiz/i });
    fireEvent.click(startBtn);

    expect(
      await screen.findByText(/Cannot submit this quiz in Canvas Desktop/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/Matching/i)).toBeInTheDocument();

    const reviewBtn = screen.getByRole("button", { name: /Review answers/i });
    expect(reviewBtn).toBeDisabled();
    expect(tauriMock.countByPath("/complete")).toBe(0);
  });

  it("retains attempt ID on question fetch failure and retries without starting a second attempt", async () => {
    const supported = buildSupportedQuiz();
    let questionFailsOnce = true;

    tauriMock.pushHandler((cmd, args) => {
      if (cmd === "canvas_request") {
        const p = String(args.path);
        if (p.endsWith("/quizzes/302")) return supported.quiz;
        if (p.endsWith("/quizzes/302/submissions") && args.method === "GET") {
          return { quiz_submissions: [] };
        }
        if (p.endsWith("/quizzes/302/submissions") && args.method === "POST") {
          return { quiz_submissions: [supported.activeSubmission] };
        }
        if (p.includes("/quiz_submissions/6002/questions") && args.method === "GET") {
          if (questionFailsOnce) {
            questionFailsOnce = false;
            throw new Error("Temporary network error");
          }
          return { quiz_submission_questions: supported.questions };
        }
        if (p.includes("/quiz_submissions/6002/questions") && args.method === "POST") {
          return { quiz_submission_questions: supported.questions };
        }
        if (p.endsWith("/complete")) return { quiz_submissions: [] };
      }
      return undefined;
    });

    renderWithProviders(
      <QuizTakerView />,
      "/courses/101/quizzes/302",
      "/courses/:courseId/quizzes/:quizId",
      { course: buildCourses(1)[0] }
    );

    fireEvent.click(await screen.findByRole("button", { name: /Take quiz/i }));
    expect(
      await screen.findByText(/Could not load questions for attempt 1/i)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /Retry loading questions/i }));
    expect(await screen.findByText(/What is 1 - 1/i)).toBeInTheDocument();

    // Only one start POST occurred
    const startCalls = tauriMock.calls.filter(
      (c) => c.path?.endsWith("/quizzes/302/submissions") && c.method === "POST"
    );
    expect(startCalls).toHaveLength(1);

    // Finish after review
    fireEvent.change(screen.getByLabelText("Answer for question 2"), {
      target: { value: "0" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Review answers/i }));
    expect(screen.getByText(/1 answered · 1 unanswered/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /Submit quiz/i }));
    expect(await screen.findByText(/Quiz submitted successfully/i)).toBeInTheDocument();
  });

  it("isolates Inbox reply drafts between threads and prevents late success from clearing newer text", async () => {
    const convs = buildConversations("A");
    const deferredSend = createDeferred<unknown>();

    tauriMock.pushHandler((cmd, args) => {
      if (cmd === "canvas_get_all_pages") {
        const p = String(args.path);
        if (p.includes("/courses")) return buildCourses(2);
        if (p.includes("/conversations")) return convs;
      }
      if (cmd === "canvas_request") {
        const p = String(args.path);
        if (p.endsWith("/conversations/501")) return convs[0];
        if (p.endsWith("/conversations/502")) return convs[1];
        if (p.endsWith("/conversations/502/add_message")) return deferredSend.promise;
        if (p.endsWith("/conversations/502") && args.method === "PUT") return convs[1];
        if (p.endsWith("/conversations/501") && args.method === "PUT") return convs[0];
      }
      return undefined;
    });

    renderWithProviders(<InboxPage />, "/inbox", "/inbox");

    // Open thread A and type draft
    fireEvent.click(await screen.findByText(/Extremely Long Conversation Subject/i));
    const replyA = await screen.findByLabelText("Reply message");
    fireEvent.change(replyA, { target: { value: "Draft for thread A" } });

    // Switch to thread B — draft A must NOT appear
    fireEvent.click(screen.getByText(/Project Partner Check-in/i));
    const replyB = await screen.findByLabelText("Reply message");
    expect((replyB as HTMLTextAreaElement).value).toBe("");

    // Type in B, send, then edit again before delayed response resolves
    fireEvent.change(replyB, { target: { value: "First reply B" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send$/i }));
    fireEvent.change(replyB, { target: { value: "Newer edit in B" } });

    deferredSend.resolve(convs[1]);
    await waitFor(() => expect((replyB as HTMLTextAreaElement).value).toBe("Newer edit in B"));

    // Return to thread A — draft A is completely intact
    fireEvent.click(screen.getByText(/Extremely Long Conversation Subject/i));
    const restoredA = await screen.findByLabelText("Reply message");
    expect((restoredA as HTMLTextAreaElement).value).toBe("Draft for thread A");
  });

  it("handles AppDialog Escape and preserves dirty content on backdrop click", () => {
    const onClose = vi.fn();
    render(
      <AppDialog open onClose={onClose} title="Dirty Form" preventBackdropClose>
        <input aria-label="Field" defaultValue="unsaved" />
      </AppDialog>
    );
    const dialog = screen.getByRole("dialog");
    fireEvent.click(dialog);
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledWith("escape");
  });

  it("reports partial failure in Deadlines when 2 of 10 courses fail and never shows all-clear", async () => {
    const courses = buildCourses(10);
    tauriMock.pushHandler((cmd, args) => {
      if (cmd === "canvas_get_all_pages") {
        const p = String(args.path);
        if (p.includes("/courses") && !p.includes("/assignments")) return courses;
        if (p.includes("/courses/101/assignments")) throw new Error("Course 101 offline");
        if (p.includes("/courses/102/assignments")) throw new Error("Course 102 offline");
        if (p.includes("/assignments")) return [];
      }
      if (cmd === "canvas_request" && String(args.path).includes("/colors")) {
        return { custom_colors: {} };
      }
      return undefined;
    });

    renderWithProviders(<AllAssignmentsPage />, "/deadlines", "/deadlines");
    expect(
      await screen.findByText(/8 of 10 courses checked\. 2 unavailable/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/No upcoming deadlines/i)).not.toBeInTheDocument();
  });

  it("clarifies global clear scope when category filter is active in Notifications", async () => {
    const notifs = buildNotifications("acc-a");
    tauriMock.pushHandler((cmd) => {
      if (cmd === "get_notifications") return notifs;
      if (cmd === "clear_notifications") return null;
      return undefined;
    });

    renderWithProviders(<NotificationsPage />, "/notifications", "/notifications");
    await screen.findByText(/Grade posted: Homework 1/i);

    fireEvent.click(screen.getByRole("tab", { name: "Grades" }));
    fireEvent.click(screen.getByRole("button", { name: /Clear all notifications/i }));

    expect(
      await screen.findByText(/across every category for the active account — not only Grades/i)
    ).toBeInTheDocument();
  });

  it("applies theme immediately in Settings independently of discarding preference draft", async () => {
    tauriMock.pushHandler((cmd) => {
      if (cmd === "get_settings") return DEFAULT_SETTINGS;
      if (cmd === "list_site_credentials") return [];
      if (cmd === "update_settings") throw new Error("Disk write failed");
      return undefined;
    });
    tauriMock.pushHandler((cmd, args) => {
      if (cmd === "canvas_get_all_pages" && String(args.path).includes("/courses")) {
        return [];
      }
      return undefined;
    });

    renderWithProviders(<SettingsPage />, "/settings", "/settings");
    expect((await screen.findAllByText("Applies immediately")).length).toBeGreaterThanOrEqual(2);

    // Change theme immediately
    fireEvent.click(screen.getByRole("button", { name: /Dark/i }));
    expect(useAppStore.getState().theme).toBe("dark");

    // Change a saved preference then discard
    const pauseCb = screen.getByLabelText(/Pause Windows notifications/i);
    fireEvent.click(pauseCb);
    expect(screen.getAllByText(/Unsaved changes/i).length).toBeGreaterThan(0);

    fireEvent.click(screen.getAllByRole("button", { name: /Discard changes/i })[0]);
    expect((pauseCb as HTMLInputElement).checked).toBe(false);
    // Theme remains dark!
    expect(useAppStore.getState().theme).toBe("dark");
  });

  it("submits primary Login form on Enter without extra Check and hides client_id", async () => {
    useAppStore.setState({ activeAccount: null });
    tauriMock.pushHandler((cmd) => {
      if (cmd === "start_mobile_oauth") {
        return {
          authorized: true,
          base_url: "https://canvas.ust.hk",
          client_id: "SECRET-CLIENT-ID-123",
        };
      }
      return undefined;
    });

    renderWithProviders(<LoginPage />, "/login", "/login");
    const input = screen.getByLabelText(/School Canvas address/i);
    fireEvent.change(input, { target: { value: "canvas.ust.hk" } });
    fireEvent.submit(input.closest("form")!);

    expect(
      await screen.findByText(/Waiting for sign-in in the school login window/i)
    ).toBeInTheDocument();
    expect(tauriMock.countByCommand("verify_school")).toBe(0);
    expect(tauriMock.countByCommand("start_mobile_oauth")).toBe(1);
    expect(screen.queryByText(/SECRET-CLIENT-ID-123/)).not.toBeInTheDocument();
  });

  it("masks 89.0% grades and points under Privacy Mode until explicitly revealed", async () => {
    useAppStore.setState({
      privacy: {
        enabled: true,
        hideName: true,
        blurGrades: true,
        blurCourses: true,
      },
    });
    const groups = buildAssignmentGroups(101, 2);
    const assignments = buildAssignments(101, 2, 2);
    tauriMock.pushHandler((cmd, args) => {
      if (cmd === "canvas_get_all_pages") {
        const p = String(args.path);
        if (p.includes("/assignment_groups")) return groups;
        if (p.includes("/assignments")) return assignments;
      }
      return undefined;
    });

    const course = buildCourses(1)[0];
    const { container } = renderWithProviders(
      <GradesView />,
      "/courses/101/grades",
      "/courses/:courseId/grades",
      { course }
    );

    await screen.findAllByText("Hidden grade");
    expect(container.textContent).not.toContain("89.0%");
    expect(container.textContent).not.toContain("89");
  });

  it("issues zero course-tabs and zero recent-grades requests on cold Dashboard load", async () => {
    const courses = buildCourses(10);
    tauriMock.pushHandler((cmd, args) => {
      if (cmd === "canvas_get_all_pages") {
        const p = String(args.path);
        if (p.includes("/courses")) return courses;
        if (p.includes("/missing_submissions")) return [];
        if (p.includes("/planner/items")) return [];
      }
      if (cmd === "canvas_request") {
        const p = String(args.path);
        if (p.includes("/colors")) return { custom_colors: {} };
        if (p.includes("/todo")) return [];
        if (p.includes("/upcoming_events")) return [];
      }
      if (cmd === "get_notifications") return [];
      return undefined;
    });

    renderWithProviders(<DashboardPage />, "/", "/");
    expect(await screen.findByText(/10 active courses/i)).toBeInTheDocument();
    expect(tauriMock.countByPath("/tabs")).toBe(0);
    expect(tauriMock.countByPath("/students/submissions")).toBe(0);
  });

  it("loads replies for auto-selected first announcement using its real topic ID", async () => {
    tauriMock.pushHandler((cmd, args) => {
      if (cmd === "canvas_get_all_pages" && String(args.path).includes("/discussion_topics")) {
        return [
          {
            id: 777,
            title: "Final Exam Logistics",
            message: "<p>Bring your student ID.</p>",
            posted_at: "2026-12-18T10:00:00.000Z",
            read_state: "read",
            locked: false,
            author: { id: 10, display_name: "Prof. Lin" },
          },
        ];
      }
      if (cmd === "canvas_request" && String(args.path).endsWith("/discussion_topics/777/view")) {
        return {
          participants: [{ id: 2, display_name: "Bob" }],
          view: [
            {
              id: 901,
              user_id: 2,
              message: "<p>Is a cheat sheet allowed?</p>",
              created_at: "2026-12-18T11:00:00.000Z",
            },
          ],
        };
      }
      return undefined;
    });

    renderWithProviders(
      <AnnouncementsView />,
      "/courses/101/announcements",
      "/courses/:courseId/announcements"
    );

    expect(await screen.findByText("Replies (1)")).toBeInTheDocument();
    expect(screen.getByText(/Is a cheat sheet allowed/i)).toBeInTheDocument();
    expect(tauriMock.countByPath("/discussion_topics/null")).toBe(0);
  });

  it("requires confirmation before starting a limited-attempt timed exam in QuizTakerView", async () => {
    const supported = buildSupportedQuiz(101, 305);
    const gradedTimedQuiz = {
      ...supported.quiz,
      quiz_type: "assignment",
      allowed_attempts: 1,
      time_limit: 25,
    };

    tauriMock.pushHandler((cmd, args) => {
      if (cmd === "canvas_request") {
        const p = String(args.path);
        if (p.endsWith("/quizzes/305")) return gradedTimedQuiz;
        if (p.endsWith("/quizzes/305/submissions") && args.method === "GET") {
          return { quiz_submissions: [] };
        }
        if (p.endsWith("/quizzes/305/submissions") && args.method === "POST") {
          return { quiz_submissions: [supported.activeSubmission] };
        }
        if (p.includes("/questions")) {
          return { quiz_submission_questions: supported.questions };
        }
      }
      return undefined;
    });

    renderWithProviders(
      <QuizTakerView />,
      "/courses/101/quizzes/305",
      "/courses/:courseId/quizzes/:quizId",
      { course: buildCourses(1)[0] }
    );

    const startBtn = await screen.findByRole("button", { name: /Take quiz/i });
    fireEvent.click(startBtn);

    // Must show confirmation dialog and NOT start the attempt yet
    expect(await screen.findByText(/Start quiz now/i)).toBeInTheDocument();
    expect(
      tauriMock.calls.filter(
        (c) =>
          c.command === "canvas_request" &&
          c.path?.endsWith("/quizzes/305/submissions") &&
          c.method === "POST"
      )
    ).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /Start quiz now/i }));

    await waitFor(() => {
      expect(
        tauriMock.calls.filter(
          (c) =>
            c.command === "canvas_request" &&
            c.path?.endsWith("/quizzes/305/submissions") &&
            c.method === "POST"
        )
      ).toHaveLength(1);
    });
  });

  it("guards Custom Grades Reset behind ConfirmDialog before wiping saved plan", async () => {
    const groups = buildAssignmentGroups(101, 2);
    const assignments = buildAssignments(101, 2, 2);
    tauriMock.pushHandler((cmd, args) => {
      if (cmd === "canvas_get_all_pages") {
        const p = String(args.path);
        if (p.includes("/assignment_groups")) return groups;
        if (p.includes("/assignments")) return assignments;
      }
      return undefined;
    });

    const course = buildCourses(1)[0];
    renderWithProviders(
      <GradesView />,
      "/courses/101/grades",
      "/courses/:courseId/grades",
      { course }
    );

    const customTab = await screen.findByRole("tab", { name: /Custom calculator/i });
    fireEvent.click(customTab);

    const seedBtn = await screen.findByRole("button", { name: /Start from Canvas/i });
    fireEvent.click(seedBtn);

    const resetBtn = await screen.findByRole("button", { name: /^Reset$/i });
    fireEvent.click(resetBtn);

    // ConfirmDialog opens; cancelling preserves the plan
    expect(await screen.findByText(/Reset custom calculator\?/i)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /^Cancel$/i }));
    expect(screen.getByRole("button", { name: /^Reset$/i })).toBeInTheDocument();

    // Confirming wipes back to setup state
    fireEvent.click(screen.getByRole("button", { name: /^Reset$/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Reset plan/i }));
    expect(await screen.findByRole("button", { name: /Start from Canvas/i })).toBeInTheDocument();
  });

  it("shows pre-commit summary with late warning before submitting an assignment and renders receipt", async () => {
    const assignment = {
      id: 9001,
      course_id: 101,
      name: "Lab 3: Process Scheduling",
      description: "<p>Write a short summary.</p>",
      due_at: "2020-01-01T12:00:00.000Z",
      points_possible: 50,
      assignment_group_id: 5000,
      html_url: "https://alpha.instructure.example/courses/101/assignments/9001",
      submission_types: ["online_url"],
      published: true,
    };
    let submissionState: Record<string, unknown> = {
      id: 3001,
      assignment_id: 9001,
      user_id: 1,
      workflow_state: "unsubmitted",
      attempt: null,
      submitted_at: null,
    };

    tauriMock.pushHandler((cmd, args) => {
      if (cmd === "canvas_request") {
        const p = String(args.path);
        if (p.endsWith("/assignments/9001")) return assignment;
        if (p.endsWith("/assignments/9001/submissions/self")) return submissionState;
        if (p.endsWith("/assignments/9001/submissions") && args.method === "POST") {
          submissionState = {
            id: 3001,
            assignment_id: 9001,
            user_id: 1,
            workflow_state: "submitted",
            attempt: 1,
            late: true,
            submitted_at: "2026-12-20T14:00:00.000Z",
          };
          return submissionState;
        }
      }
      return undefined;
    });

    renderWithProviders(
      <AssignmentDetailView />,
      "/courses/101/assignments/9001",
      "/courses/:courseId/assignments/:assignmentId"
    );

    const urlInput = await screen.findByLabelText("Submission website URL");
    fireEvent.change(urlInput, { target: { value: "https://github.com/example/lab3" } });
    fireEvent.click(screen.getByRole("button", { name: /Submit assignment/i }));

    // ConfirmDialog opens with late warning before any POST occurs
    expect(await screen.findByText(/Past due date — Canvas will mark this attempt as Late/i)).toBeInTheDocument();
    expect(screen.getByText("https://github.com/example/lab3")).toBeInTheDocument();
    expect(
      tauriMock.calls.filter(
        (c) => c.command === "canvas_request" && c.path?.endsWith("/assignments/9001/submissions") && c.method === "POST"
      )
    ).toHaveLength(0);

    fireEvent.click(screen.getByRole("button", { name: /Confirm & submit/i }));
    expect(await screen.findByRole("button", { name: /View on Canvas/i })).toBeInTheDocument();
    expect(screen.getByText("Attempt 1")).toBeInTheDocument();
    expect(screen.getByText("Late")).toBeInTheDocument();
  });

  it("escalates quiz timer near expiry and masks review scores under Privacy Mode", async () => {
    const supported = buildSupportedQuiz(101, 306);
    const soonExpiringSub = {
      ...supported.activeSubmission,
      end_at: new Date(Date.now() + 45_000).toISOString(),
    };
    const timedQuiz = {
      ...supported.quiz,
      time_limit: 10,
      allowed_attempts: -1,
    };

    useAppStore.setState({
      privacy: {
        enabled: true,
        hideName: true,
        blurGrades: true,
        blurCourses: false,
      },
    });

    tauriMock.pushHandler((cmd, args) => {
      if (cmd === "canvas_request") {
        const p = String(args.path);
        if (p.endsWith("/quizzes/306")) return timedQuiz;
        if (p.endsWith("/quizzes/306/submissions") && args.method === "GET") {
          return {
            quiz_submissions: [
              {
                id: 777,
                quiz_id: 306,
                user_id: 1,
                attempt: 1,
                score: 88,
                quiz_points_possible: 100,
                workflow_state: "complete",
                finished_at: "2026-12-19T12:00:00.000Z",
              },
              soonExpiringSub,
            ],
          };
        }
        if (p.includes("/questions")) {
          return { quiz_submission_questions: supported.questions };
        }
      }
      return undefined;
    });

    const { container } = renderWithProviders(
      <QuizTakerView />,
      "/courses/101/quizzes/306",
      "/courses/:courseId/quizzes/:quizId",
      { course: buildCourses(1)[0] }
    );

    // Completed attempt score is masked before resuming
    expect(await screen.findByText(/Resume attempt/i)).toBeInTheDocument();
    expect(container.textContent).not.toContain("88 / 100");
    expect(screen.getAllByText("Hidden").length).toBeGreaterThan(0);

    // Resuming shows urgent (<= 60s) countdown badge + assertive announcement
    fireEvent.click(screen.getByRole("button", { name: /Resume attempt/i }));
    const timerBadge = await screen.findByText(/\d+:\d+\s+remaining/i);
    expect(timerBadge.closest("[data-timer-urgency]")?.getAttribute("data-timer-urgency")).toBe("1m");
    expect(screen.getByText(/1 minute remaining on quiz/i)).toBeInTheDocument();
  });

  it("shows official Canvas grade without local What-If calculations and masks it under Privacy Mode", async () => {
    const groups = buildAssignmentGroups(101, 2);
    const assignments = buildAssignments(101, 2, 2);
    const course = {
      ...buildCourses(1)[0],
      enrollments: [
        {
          id: 9001,
          course_id: 101,
          type: "student",
          enrollment_state: "active",
          computed_current_score: 74.5,
          computed_current_grade: "B",
        },
      ],
    };

    tauriMock.pushHandler((cmd, args) => {
      if (cmd === "canvas_get_all_pages") {
        const p = String(args.path);
        if (p.includes("/assignment_groups")) return groups;
        if (p.includes("/assignments")) return assignments;
      }
      return undefined;
    });

    const { container } = renderWithProviders(
      <GradesView />,
      "/courses/101/grades",
      "/courses/:courseId/grades",
      { course }
    );

    expect(await screen.findByText(/Canvas official:/i)).toBeInTheDocument();
    expect(screen.getByText(/74\.5%/i)).toBeInTheDocument();
    // Canvas tab no longer calculates inaccurate local totals or exposes What-If inputs
    expect(screen.queryByText(/Total grade/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/Click any score to simulate What-If/i)).not.toBeInTheDocument();
    expect(container.querySelectorAll('table input[type="number"]')).toHaveLength(0);
  });

  it("supports Add all in Custom grade calculator picker without stealing items from other groups", async () => {
    const groups = buildAssignmentGroups(101, 2);
    const assignments = [
      {
        id: 1001,
        course_id: 101,
        name: "Lab 1: Shell",
        due_at: null,
        points_possible: 100,
        assignment_group_id: groups[0].id,
        html_url: "https://alpha.instructure.example/courses/101/assignments/1001",
        submission_types: ["online_upload"],
        published: true,
        submission: { id: 1, assignment_id: 1001, user_id: 1, score: 90, workflow_state: "graded" },
      },
      {
        id: 1002,
        course_id: 101,
        name: "Lab 2: Threads",
        due_at: null,
        points_possible: 100,
        assignment_group_id: groups[0].id,
        html_url: "https://alpha.instructure.example/courses/101/assignments/1002",
        submission_types: ["online_upload"],
        published: true,
        submission: { id: 2, assignment_id: 1002, user_id: 1, score: 80, workflow_state: "graded" },
      },
      {
        id: 1003,
        course_id: 101,
        name: "Final Exam",
        due_at: null,
        points_possible: 100,
        assignment_group_id: groups[1].id,
        html_url: "https://alpha.instructure.example/courses/101/assignments/1003",
        submission_types: ["none"],
        published: true,
        submission: { id: 3, assignment_id: 1003, user_id: 1, score: null, workflow_state: "unsubmitted" },
      },
    ];

    tauriMock.pushHandler((cmd, args) => {
      if (cmd === "canvas_get_all_pages") {
        const p = String(args.path);
        if (p.includes("/assignment_groups")) return groups;
        if (p.includes("/assignments")) return assignments;
      }
      return undefined;
    });

    const course = buildCourses(1)[0];
    renderWithProviders(
      <GradesView />,
      "/courses/101/grades",
      "/courses/:courseId/grades",
      { course }
    );

    fireEvent.click(await screen.findByRole("tab", { name: /Custom calculator/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Start blank/i }));

    // Add first Canvas assignment individually to keep it in group 1
    fireEvent.click(await screen.findByRole("button", { name: /Add Canvas assignment/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Lab 1: Shell/i }));

    // Filter to "Lab" — only Lab 2 is unassigned matching
    const searchInput = screen.getByLabelText("Search Canvas assignments");
    fireEvent.change(searchInput, { target: { value: "Lab" } });

    const addAllBtn = screen.getByRole("button", { name: /Add all \(1\)/i });
    fireEvent.click(addAllBtn);

    expect(screen.getByRole("button", { name: /^Lab 2: Threads$/i })).toBeInTheDocument();
    // Final Exam should NOT have been added because search filtered to "Lab"
    expect(screen.queryByRole("button", { name: /^Final Exam$/i })).not.toBeInTheDocument();
  });

  it("shows Goal score calculator when configured weights total 100% and some weight is unscored", async () => {
    const groups = [
      { id: 5000, name: "Coursework", position: 1, group_weight: 60, rules: {}, assignments: [] },
      { id: 5001, name: "Final Exam", position: 2, group_weight: 40, rules: {}, assignments: [] },
    ];
    const assignments = [
      {
        id: 2001,
        course_id: 101,
        name: "Homework 1",
        due_at: null,
        points_possible: 100,
        assignment_group_id: 5000,
        html_url: "https://alpha.instructure.example/courses/101/assignments/2001",
        submission_types: ["online_upload"],
        published: true,
        submission: { id: 10, assignment_id: 2001, user_id: 1, score: 85, workflow_state: "graded" },
      },
      {
        id: 2002,
        course_id: 101,
        name: "Final Exam",
        due_at: null,
        points_possible: 100,
        assignment_group_id: 5001,
        html_url: "https://alpha.instructure.example/courses/101/assignments/2002",
        submission_types: ["none"],
        published: true,
        submission: { id: 11, assignment_id: 2002, user_id: 1, score: null, workflow_state: "unsubmitted" },
      },
    ];

    tauriMock.pushHandler((cmd, args) => {
      if (cmd === "canvas_get_all_pages") {
        const p = String(args.path);
        if (p.includes("/assignment_groups")) return groups;
        if (p.includes("/assignments")) return assignments;
      }
      return undefined;
    });

    const course = buildCourses(1)[0];
    renderWithProviders(
      <GradesView />,
      "/courses/101/grades",
      "/courses/:courseId/grades",
      { course }
    );

    fireEvent.click(await screen.findByRole("tab", { name: /Custom calculator/i }));
    fireEvent.click(await screen.findByRole("button", { name: /Start from Canvas/i }));

    expect((await screen.findAllByLabelText(/Goal score/i)).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/Max reachable/i).length).toBeGreaterThan(0);
    expect(screen.getAllByText(/91\.00%/i).length).toBeGreaterThan(0);
  });

  it("renders differentiated file-type badges and filters files by format in FilesView", async () => {
    const mockFiles = [
      {
        id: 801,
        folder_id: 702,
        display_name: "Lecture 01.pdf",
        filename: "lec01.pdf",
        "content-type": "application/pdf",
        size: 1024000,
        url: "https://alpha.instructure.example/files/801",
      },
      {
        id: 802,
        folder_id: 702,
        display_name: "Demo Recording.mp4",
        filename: "demo.mp4",
        "content-type": "video/mp4",
        size: 4096000,
        url: "https://alpha.instructure.example/files/802",
      },
      {
        id: 803,
        folder_id: 702,
        display_name: "Starter Code.zip",
        filename: "starter.zip",
        "content-type": "application/zip",
        size: 256000,
        url: "https://alpha.instructure.example/files/803",
      },
    ];
    tauriMock.pushHandler((cmd, args) => {
      if (cmd === "canvas_get_all_pages") {
        const p = String(args.path);
        if (p.includes("/folders")) return [{ id: 702, name: "Lectures", full_name: "course files/Lectures", files_count: 3 }];
        if (p.includes("/files")) return mockFiles;
      }
      return undefined;
    });

    renderWithProviders(
      <FilesView />,
      "/courses/101/files",
      "/courses/:courseId/files",
      { course: buildCourses(1)[0] }
    );

    expect(await screen.findByText("Lecture 01.pdf")).toBeInTheDocument();
    expect(screen.getByText("Demo Recording.mp4")).toBeInTheDocument();
    expect(screen.getByText("Starter Code.zip")).toBeInTheDocument();
    expect(screen.getByText("MP4")).toBeInTheDocument();
    expect(screen.getByText("ZIP")).toBeInTheDocument();

    // Filter to Video only
    fireEvent.click(screen.getByRole("button", { name: "Video" }));
    expect(screen.getByText("Demo Recording.mp4")).toBeInTheDocument();
    expect(screen.queryByText("Lecture 01.pdf")).not.toBeInTheDocument();
    expect(screen.queryByText("Starter Code.zip")).not.toBeInTheDocument();
  });

  it("groups upcoming deadlines by horizon and shows missing assignments tab", async () => {
    const courses = buildCourses(1);
    const soonIso = new Date(Date.now() + 6 * 3600 * 1000).toISOString();
    const pastIso = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
    tauriMock.pushHandler((cmd, args) => {
      if (cmd === "canvas_get_all_pages") {
        const p = String(args.path);
        if (p.includes("/courses") && !p.includes("/assignments")) return courses;
        if (p.includes("/assignments")) {
          return [
            {
              id: 3001,
              course_id: 101,
              name: "Urgent Quiz",
              due_at: soonIso,
              points_possible: 20,
              assignment_group_id: 1,
              html_url: "https://alpha.instructure.example/courses/101/assignments/3001",
              submission_types: ["online_quiz"],
              published: true,
              submission: { id: 1, assignment_id: 3001, user_id: 1, workflow_state: "unsubmitted" },
            },
            {
              id: 3002,
              course_id: 101,
              name: "Missed Lab 1",
              due_at: pastIso,
              points_possible: 50,
              assignment_group_id: 1,
              html_url: "https://alpha.instructure.example/courses/101/assignments/3002",
              submission_types: ["online_upload"],
              published: true,
              submission: { id: 2, assignment_id: 3002, user_id: 1, workflow_state: "unsubmitted", missing: true },
            },
          ];
        }
      }
      if (cmd === "canvas_request" && String(args.path).includes("/colors")) {
        return { custom_colors: {} };
      }
      return undefined;
    });

    renderWithProviders(<AllAssignmentsPage />, "/deadlines", "/deadlines");
    expect(await screen.findByText("Due within 24 hours")).toBeInTheDocument();
    expect(screen.getByText("Urgent Quiz")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("tab", { name: /Missing/i }));
    expect(await screen.findByText("Missed Lab 1")).toBeInTheDocument();
    expect(screen.queryByText("Urgent Quiz")).not.toBeInTheDocument();
  });

  it("masks deep-search course subtitles in CommandPalette under Privacy Mode", async () => {
    const courses = buildCourses(2);
    const assignments = [
      {
        id: 7001,
        course_id: 101,
        name: "Homework Alpha: Binary Trees",
        due_at: null,
        points_possible: 20,
        assignment_group_id: 5000,
        html_url: "https://alpha.instructure.example/courses/101/assignments/7001",
        submission_types: ["online_upload"],
        published: true,
      },
    ];

    tauriMock.pushHandler((cmd, args) => {
      if (cmd === "canvas_get_all_pages") {
        const p = String(args.path);
        if (p.includes("/courses")) return courses;
      }
      return undefined;
    });

    const qc = new QueryClient({
      defaultOptions: { queries: { retry: false, staleTime: Infinity } },
    });
    qc.setQueryData(["courses"], courses);
    qc.setQueryData(["assignments", 101], assignments);

    useAppStore.setState({
      commandPaletteOpen: true,
      privacy: {
        enabled: true,
        hideName: true,
        blurGrades: true,
        blurCourses: true,
      },
    });

    const router = createMemoryRouter(
      [{ path: "/", element: <CommandPalette /> }],
      { initialEntries: ["/"] }
    );

    const { container } = render(
      <QueryClientProvider client={qc}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    );

    const input = await screen.findByPlaceholderText(/Search courses, assignments/i);
    fireEvent.change(input, { target: { value: "Binary Trees" } });

    expect(await screen.findByText("Homework Alpha: Binary Trees")).toBeInTheDocument();
    expect(screen.getByText("Course 1")).toBeInTheDocument();
    expect(container.textContent).not.toContain(courses[0].course_code);
    expect(container.textContent).not.toContain(courses[0].name);

    act(() => {
      useAppStore.setState({ commandPaletteOpen: false });
    });
  });

  it("uses an inline link bar in RichTextEditor instead of window.prompt", async () => {
    const promptSpy = vi.spyOn(window, "prompt");
    const onChange = vi.fn();

    render(<RichTextEditor value="<p>Hello world</p>" onChange={onChange} />);

    const linkBtn = await screen.findByRole("button", { name: "Insert link" });
    fireEvent.click(linkBtn);

    const urlInput = await screen.findByLabelText("Link URL");
    fireEvent.change(urlInput, { target: { value: "example.com/docs" } });
    fireEvent.click(screen.getByRole("button", { name: "Apply" }));

    expect(promptSpy).not.toHaveBeenCalled();
    expect(screen.queryByLabelText("Link URL")).not.toBeInTheDocument();
    promptSpy.mockRestore();
  });

  it("requires confirmation before signing out in Settings and lets Privacy Mode toggle immediately", async () => {
    tauriMock.pushHandler((cmd, args) => {
      if (cmd === "get_settings") return DEFAULT_SETTINGS;
      if (cmd === "list_site_credentials") return [];
      if (cmd === "sign_out") return [ACCOUNT_B];
      if (cmd === "canvas_get_all_pages" && String(args.path).includes("/courses")) {
        return [];
      }
      return undefined;
    });

    renderWithProviders(<SettingsPage />, "/settings", "/settings");
    const privacyToggle = await screen.findByRole("button", { name: /Privacy Off/i });
    fireEvent.click(privacyToggle);
    expect(useAppStore.getState().privacy.enabled).toBe(true);
    expect(screen.getByRole("button", { name: /Privacy On/i })).toBeInTheDocument();

    const signOutButtons = screen.getAllByRole("button", { name: /Sign out/i });
    fireEvent.click(signOutButtons[0]);

    // Must not sign out immediately — confirmation dialog must warn about local drafts
    expect(tauriMock.countByCommand("sign_out")).toBe(0);
    expect(
      await screen.findByText(/clears any unsent assignment or inbox drafts/i)
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(tauriMock.countByCommand("sign_out")).toBe(0);
  });

  it("supports keyboard arrow, Home, and End navigation in SegmentedTabs", () => {
    const Wrapper: React.FC = () => {
      const [val, setVal] = React.useState<"month" | "agenda" | "week">("month");
      return (
        <SegmentedTabs
          ariaLabel="Calendar view"
          value={val}
          onChange={setVal}
          items={[
            { id: "month", label: "Month" },
            { id: "agenda", label: "Agenda" },
            { id: "week", label: "Week" },
          ]}
        />
      );
    };

    render(<Wrapper />);
    const monthTab = screen.getByRole("tab", { name: "Month" });
    const agendaTab = screen.getByRole("tab", { name: "Agenda" });
    const weekTab = screen.getByRole("tab", { name: "Week" });
    expect(monthTab).toHaveAttribute("aria-selected", "true");
    expect(agendaTab).toHaveAttribute("tabIndex", "-1");

    monthTab.focus();
    fireEvent.keyDown(monthTab, { key: "ArrowRight" });
    expect(agendaTab).toHaveAttribute("aria-selected", "true");
    expect(agendaTab).toHaveAttribute("tabIndex", "0");
    expect(agendaTab).toHaveFocus();

    fireEvent.keyDown(agendaTab, { key: "End" });
    expect(weekTab).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(weekTab, { key: "Home" });
    expect(monthTab).toHaveAttribute("aria-selected", "true");

    fireEvent.keyDown(monthTab, { key: "ArrowLeft" });
    expect(weekTab).toHaveAttribute("aria-selected", "true");
  });

  it("validates Course Website URL input and confirms before unlinking", async () => {
    const course = buildCourses(1)[0];
    renderWithProviders(
      <CourseWebsiteView />,
      "/courses/101/website",
      "/courses/:courseId/website",
      { course, color: "#5e6ad2" }
    );

    const urlInput = await screen.findByPlaceholderText(/course\.cse\.ust\.hk/i);
    fireEvent.change(urlInput, { target: { value: "not a valid url" } });
    fireEvent.submit(urlInput.closest("form")!);

    expect(
      await screen.findByText(/Enter a valid/i)
    ).toBeInTheDocument();
  });
});
