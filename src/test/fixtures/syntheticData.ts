import type {
  AccountRecord,
  CanvasAssignment,
  CanvasAssignmentGroup,
  CanvasCalendarEvent,
  CanvasConversation,
  CanvasCourse,
  CanvasFile,
  CanvasFolder,
  CanvasQuiz,
  CanvasTab,
  NotificationItem,
  NotificationSettings,
  QuizQuestion,
  QuizSubmission,
} from "@/types/canvas";

export const SYNTHETIC_BASE_TIME = "2026-12-15T12:00:00.000Z";

export const ACCOUNT_A: AccountRecord = {
  id: "acc-a",
  base_url: "https://alpha.instructure.example",
  user_id: 1,
  user_name: "Alice Example",
  user_email: "alice@alpha.example",
  avatar_url: null,
  auth_mode: "oauth_mobile",
  platform: "android",
  is_active: true,
  created_at: "2026-09-01T00:00:00.000Z",
};

export const ACCOUNT_B: AccountRecord = {
  id: "acc-b",
  base_url: "https://beta.instructure.example",
  user_id: 2,
  user_name: "Bob Example",
  user_email: "bob@beta.example",
  avatar_url: null,
  auth_mode: "oauth_mobile",
  platform: "android",
  is_active: false,
  created_at: "2026-09-02T00:00:00.000Z",
};

export const DEFAULT_SETTINGS: NotificationSettings = {
  enabled: true,
  paused: false,
  poll_interval_minutes: 5,
  quiet_hours_enabled: false,
  quiet_hours_start: "22:00",
  quiet_hours_end: "08:00",
  minimize_to_tray: true,
  categories: {
    grades: true,
    announcements: true,
    assignments: true,
    deadlines: true,
    inbox: true,
    discussions: true,
  },
  muted_course_ids: [],
};

const LONG_COURSE_NAMES = [
  "Introduction to Artificial Intelligence and Machine Learning Foundations",
  "Distributed Systems Engineering and Fault-Tolerant Consensus Protocols",
  "Computer Architecture, Pipelining, and Memory Hierarchy Optimization",
  "Software Engineering Capstone: Large-Scale Interactive Applications",
];

export function buildCourses(count: 0 | 1 | 10 | 20 | number, accountTag = "A"): CanvasCourse[] {
  return Array.from({ length: count }, (_, idx) => {
    const id = 101 + idx;
    const code = `COMP ${2000 + idx * 11}`;
    const name =
      idx < LONG_COURSE_NAMES.length
        ? `${accountTag === "B" ? "Section B — " : ""}${LONG_COURSE_NAMES[idx]}`
        : `${code} Course ${idx + 1}${accountTag === "B" ? " (Beta)" : ""}`;
    return {
      id,
      name,
      course_code: code,
      workflow_state: "available",
      term: { id: 1, name: "Fall 2026" },
      apply_assignment_group_weights: true,
      enrollments: [
        {
          id: 9000 + idx,
          course_id: id,
          type: "student",
          enrollment_state: "active",
          computed_current_score: 89.0,
          computed_current_grade: "B+",
        },
      ],
    };
  });
}

export function buildCourseTabs(courseId: number): CanvasTab[] {
  const internalIds = [
    ["home", "Home"],
    ["announcements", "Announcements"],
    ["modules", "Modules"],
    ["assignments", "Assignments"],
    ["grades", "Grades"],
    ["quizzes", "Quizzes"],
    ["discussions", "Discussions"],
    ["files", "Files"],
    ["pages", "Pages"],
    ["syllabus", "Syllabus"],
    ["people", "People"],
  ] as const;

  const visibleInternal: CanvasTab[] = internalIds.map(([id, label], idx) => ({
    id,
    label,
    html_url: `/courses/${courseId}/${id === "home" ? "" : id}`,
    position: idx + 1,
    visibility: "public",
    type: "internal",
    hidden: false,
  }));

  const hiddenTab: CanvasTab = {
    id: "outcomes",
    label: "Hidden Outcomes",
    html_url: `/courses/${courseId}/outcomes`,
    position: 12,
    visibility: "admins",
    type: "internal",
    hidden: true,
  };

  const hiddenFilesTab: CanvasTab = {
    id: "collaborations",
    label: "Collaborations",
    html_url: `/courses/${courseId}/collaborations`,
    position: 13,
    visibility: "admins",
    type: "internal",
    hidden: true,
  };

  const externalTool: CanvasTab = {
    id: "context_external_tool_99",
    label: "Piazza Q&A",
    html_url: `/courses/${courseId}/external_tools/99`,
    full_url: `https://piazza.example/launch?course=${courseId}`,
    position: 14,
    visibility: "public",
    type: "external",
    hidden: false,
  };

  return [...visibleInternal, hiddenTab, hiddenFilesTab, externalTool];
}

export function buildAssignmentGroups(
  courseId: number,
  groupCount: 0 | 2 | 8 | 12 | number
): CanvasAssignmentGroup[] {
  if (groupCount === 0) return [];
  const baseWeight = Math.floor(100 / groupCount);
  return Array.from({ length: groupCount }, (_, idx) => {
    const id = 5000 + idx;
    const isHomework = idx === 0;
    return {
      id,
      name: isHomework ? "Homework" : `Grading Group ${idx + 1}`,
      position: idx + 1,
      group_weight: idx === groupCount - 1 ? 100 - baseWeight * (groupCount - 1) : baseWeight,
      rules: isHomework ? { drop_lowest: 1 } : {},
      assignments: [],
    };
  });
}

export function buildAssignments(
  courseId: number,
  assignmentCount = 50,
  groupCount = 12,
  baseTimeIso = SYNTHETIC_BASE_TIME
): CanvasAssignment[] {
  const baseMs = Date.parse(baseTimeIso);
  const groups = groupCount > 0 ? buildAssignmentGroups(courseId, groupCount) : [{ id: 5000 }];

  return Array.from({ length: assignmentCount }, (_, idx) => {
    const id = 1001 + idx;
    const groupId = groups[idx % groups.length].id;
    let dueMs: number;
    if (idx === 0) {
      // Strictly under 24h (12h)
      dueMs = baseMs + 12 * 3600_000;
    } else if (idx === 1) {
      // Exact 24h boundary
      dueMs = baseMs + 24 * 3600_000;
    } else if (idx === 2) {
      // Strictly between 24h and 72h (48h)
      dueMs = baseMs + 48 * 3600_000;
    } else if (idx === 3) {
      // Exact 72h boundary
      dueMs = baseMs + 72 * 3600_000;
    } else {
      dueMs = baseMs + (idx + 1) * 24 * 3600_000;
    }

    const graded = idx < 15;
    const score = idx === 0 ? 89 : graded ? 75 + (idx % 25) : null;

    return {
      id,
      name: idx === 0 ? "Homework 1: Search Algorithms" : `Assignment ${idx + 1}`,
      description: `<p>Synthetic instructions for assignment ${idx + 1}.</p>`,
      due_at: new Date(dueMs).toISOString(),
      points_possible: 100,
      grading_type: "points",
      assignment_group_id: groupId,
      course_id: courseId,
      html_url: `https://alpha.instructure.example/courses/${courseId}/assignments/${id}`,
      submission_types: ["online_text_entry", "online_url", "online_upload"],
      allowed_extensions: ["pdf", "zip"],
      published: true,
      locked_for_user: false,
      score_statistics: graded
        ? { min: 52, lower_q: 74, median: 84, mean: 82.5, upper_q: 92, max: 100 }
        : null,
      submission: {
        id: 20000 + id,
        assignment_id: id,
        user_id: 1,
        attempt: graded ? 1 : null,
        submitted_at: graded ? new Date(baseMs - 86400_000).toISOString() : null,
        graded_at: graded ? new Date(baseMs - 3600_000).toISOString() : null,
        score,
        grade: score != null ? `${score}%` : null,
        workflow_state: graded ? "graded" : "unsubmitted",
        missing: idx === 16,
        late: false,
        excused: false,
      },
    };
  });
}

export function buildCalendarEvents(
  courses: CanvasCourse[],
  userId = 1,
  baseTimeIso = SYNTHETIC_BASE_TIME
): CanvasCalendarEvent[] {
  const baseDate = baseTimeIso.slice(0, 10);
  const firstCourse = courses[0];

  const sameDay: CanvasCalendarEvent[] = [
    {
      id: "ev-1",
      title: "Lecture: Neural Networks",
      description: "<p>Room 2407 discussion of backpropagation.</p>",
      start_at: `${baseDate}T09:00:00.000Z`,
      end_at: `${baseDate}T10:20:00.000Z`,
      location_name: "LT-A",
      context_code: firstCourse ? `course_${firstCourse.id}` : `user_${userId}`,
      context_name: firstCourse?.course_code ?? "Personal",
      type: "event",
    },
    {
      id: "ev-2",
      title: "Study Group Meeting",
      description: "<p>Review midterm practice problems.</p>",
      start_at: `${baseDate}T11:00:00.000Z`,
      end_at: `${baseDate}T12:00:00.000Z`,
      location_name: "Library 3F",
      context_code: `user_${userId}`,
      context_name: "Personal",
      type: "event",
    },
    {
      id: "ev-3",
      title: "Lab 3 Demo Checkoff",
      description: "<p>Bring laptop with running demo.</p>",
      start_at: `${baseDate}T13:30:00.000Z`,
      end_at: `${baseDate}T14:30:00.000Z`,
      location_name: "CS Lab 4210",
      context_code: firstCourse ? `course_${firstCourse.id}` : `user_${userId}`,
      context_name: firstCourse?.course_code ?? "Personal",
      type: "event",
    },
    {
      id: "ev-4",
      title: "Office Hours (TA)",
      description: "<p>Drop-in help for Homework 1.</p>",
      start_at: `${baseDate}T15:00:00.000Z`,
      end_at: `${baseDate}T16:00:00.000Z`,
      location_name: "Room 3512",
      context_code: firstCourse ? `course_${firstCourse.id}` : `user_${userId}`,
      context_name: firstCourse?.course_code ?? "Personal",
      type: "event",
    },
    {
      id: "ev-5",
      title: "Assignment Due: HW1",
      start_at: `${baseDate}T23:59:00.000Z`,
      context_code: firstCourse ? `course_${firstCourse.id}` : `user_${userId}`,
      context_name: firstCourse?.course_code ?? "Personal",
      type: "assignment",
      assignment: firstCourse
        ? buildAssignments(firstCourse.id, 1, 2, baseTimeIso)[0]
        : undefined,
    },
  ];

  return sameDay;
}

export function buildConversations(accountTag = "A"): CanvasConversation[] {
  return [
    {
      id: 501,
      subject: `${accountTag}: Extremely Long Conversation Subject About Midterm Grading Policies and Office Hour Scheduling Adjustments`,
      workflow_state: "unread",
      last_message: "Could you confirm whether Friday's lab is graded?",
      last_message_at: "2026-12-15T10:30:00.000Z",
      message_count: 2,
      starred: true,
      context_code: "course_101",
      context_name: "COMP 2000",
      participants: [
        { id: 1, name: "Alice Example" },
        { id: 90, name: "Prof. Lin" },
      ],
      messages: [
        {
          id: 9001,
          created_at: "2026-12-15T09:00:00.000Z",
          body: `Thread A (${accountTag}) initial message.`,
          author_id: 90,
        },
        {
          id: 9002,
          created_at: "2026-12-15T10:30:00.000Z",
          body: "Could you confirm whether Friday's lab is graded?",
          author_id: 1,
        },
      ],
    },
    {
      id: 502,
      subject: `${accountTag}: Project Partner Check-in`,
      workflow_state: "read",
      last_message: "I pushed the latest benchmark script.",
      last_message_at: "2026-12-15T11:15:00.000Z",
      message_count: 1,
      starred: false,
      context_code: "course_102",
      context_name: "COMP 2011",
      participants: [
        { id: 1, name: "Alice Example" },
        { id: 91, name: "Jordan Lee" },
      ],
      messages: [
        {
          id: 9003,
          created_at: "2026-12-15T11:15:00.000Z",
          body: `Thread B (${accountTag}) — I pushed the latest benchmark script.`,
          author_id: 91,
        },
      ],
    },
  ];
}

export function buildNotifications(accountId = "acc-a"): NotificationItem[] {
  return [
    {
      id: `${accountId}-n1`,
      account_id: accountId,
      category: "grades",
      course_id: 101,
      title: "Grade posted: Homework 1",
      body: "You received 89.0 / 100 in COMP 2000",
      deep_link: "/courses/101/grades",
      created_at: "2026-12-15T11:00:00.000Z",
      read: false,
    },
    {
      id: `${accountId}-n2`,
      account_id: accountId,
      category: "inbox",
      course_id: 101,
      title: "New message from Prof. Lin",
      body: "Could you confirm whether Friday's lab is graded?",
      deep_link: "/inbox",
      created_at: "2026-12-15T10:30:00.000Z",
      read: false,
    },
    {
      id: `${accountId}-n3`,
      account_id: accountId,
      category: "announcements",
      course_id: 102,
      title: "Midterm venue updated",
      body: "Please report to LT-B 15 minutes early.",
      deep_link: "/courses/102/announcements",
      created_at: "2026-12-14T16:00:00.000Z",
      read: true,
    },
  ];
}

export function buildFolders(courseId: number): CanvasFolder[] {
  return [
    {
      id: 701,
      name: "Lectures",
      full_name: `course ${courseId}/Lectures`,
      files_count: 2,
      folders_count: 0,
    },
    {
      id: 702,
      name: "Labs",
      full_name: `course ${courseId}/Labs`,
      files_count: 2,
      folders_count: 0,
    },
  ];
}

export function buildFiles(courseId: number): CanvasFile[] {
  return [
    {
      id: 801,
      folder_id: 701,
      display_name: "notes.pdf",
      filename: "notes.pdf",
      content_type: "application/pdf",
      url: `https://alpha.instructure.example/courses/${courseId}/files/801/download`,
      size: 102400,
      updated_at: "2026-12-10T10:00:00.000Z",
    },
    {
      id: 802,
      folder_id: 701,
      display_name: "slides-week1.pdf",
      filename: "slides-week1.pdf",
      content_type: "application/pdf",
      url: `https://alpha.instructure.example/courses/${courseId}/files/802/download`,
      size: 512000,
      updated_at: "2026-12-11T10:00:00.000Z",
    },
    {
      id: 803,
      folder_id: 702,
      display_name: "notes.pdf",
      filename: "notes.pdf",
      content_type: "application/pdf",
      url: `https://alpha.instructure.example/courses/${courseId}/files/803/download`,
      size: 84000,
      updated_at: "2026-12-12T10:00:00.000Z",
    },
    {
      id: 804,
      folder_id: 702,
      display_name: "restricted-solution.pdf",
      filename: "restricted-solution.pdf",
      content_type: "application/pdf",
      url: `https://alpha.instructure.example/courses/${courseId}/files/804/download`,
      size: 20480,
      updated_at: "2026-12-12T12:00:00.000Z",
      locked_for_user: true,
    },
  ];
}

export function buildMixedQuiz(courseId = 101, quizId = 301): {
  quiz: CanvasQuiz;
  activeSubmission: QuizSubmission;
  questions: QuizQuestion[];
} {
  return {
    quiz: {
      id: quizId,
      title: "Mixed Format Practice Quiz",
      html_url: `https://alpha.instructure.example/courses/${courseId}/quizzes/${quizId}`,
      description: "<p>Practice quiz with mixed question types.</p>",
      quiz_type: "practice_quiz",
      published: true,
      time_limit: 30,
      allowed_attempts: -1,
      question_count: 5,
      points_possible: 20,
      due_at: "2026-12-20T23:59:00.000Z",
      cant_go_back: false,
    },
    activeSubmission: {
      id: 6001,
      quiz_id: quizId,
      user_id: 1,
      attempt: 1,
      started_at: SYNTHETIC_BASE_TIME,
      end_at: "2026-12-15T12:30:00.000Z",
      attempts_left: -1,
      validation_token: "tok-synthetic-6001",
      workflow_state: "untaken",
      html_url: `https://alpha.instructure.example/courses/${courseId}/quizzes/${quizId}/take?user_id=1`,
    },
    questions: [
      {
        id: 1,
        quiz_id: quizId,
        position: 1,
        question_name: "Directions",
        question_type: "text_only_question",
        question_text: "<p>Read each question carefully.</p>",
        points_possible: 0,
      },
      {
        id: 2,
        quiz_id: quizId,
        position: 2,
        question_name: "Short Answer",
        question_type: "short_answer_question",
        question_text: "<p>Enter the smallest non-negative integer.</p>",
        points_possible: 5,
      },
      {
        id: 3,
        quiz_id: quizId,
        position: 3,
        question_name: "Matching",
        question_type: "matching_question",
        question_text: "<p>Match each algorithm to its complexity.</p>",
        points_possible: 5,
        answers: [
          { id: 31, text: "BFS", left: "BFS", right: "O(V+E)" },
          { id: 32, text: "Binary Search", left: "Binary Search", right: "O(log n)" },
        ],
      },
      {
        id: 4,
        quiz_id: quizId,
        position: 4,
        question_name: "Malformed Choice",
        question_type: "multiple_choice_question",
        question_text: "<p>Missing choices should be flagged as malformed.</p>",
        points_possible: 5,
        answers: [],
      },
      {
        id: 5,
        quiz_id: quizId,
        position: 5,
        question_name: "True/False",
        question_type: "true_false_question",
        question_text: "<p>Is BFS guaranteed to find the shortest path in unweighted graphs?</p>",
        points_possible: 5,
        answers: [
          { id: 51, text: "True" },
          { id: 52, text: "False" },
        ],
      },
    ],
  };
}

export function buildSupportedQuiz(courseId = 101, quizId = 302): {
  quiz: CanvasQuiz;
  activeSubmission: QuizSubmission;
  questions: QuizQuestion[];
} {
  return {
    quiz: {
      id: quizId,
      title: "Supported Practice Quiz",
      html_url: `https://alpha.instructure.example/courses/${courseId}/quizzes/${quizId}`,
      description: "<p>All questions are supported.</p>",
      quiz_type: "practice_quiz",
      published: true,
      time_limit: 20,
      allowed_attempts: -1,
      question_count: 3,
      points_possible: 10,
      cant_go_back: false,
    },
    activeSubmission: {
      id: 6002,
      quiz_id: quizId,
      user_id: 1,
      attempt: 1,
      started_at: SYNTHETIC_BASE_TIME,
      end_at: "2026-12-15T12:20:00.000Z",
      attempts_left: -1,
      validation_token: "tok-synthetic-6002",
      workflow_state: "untaken",
      html_url: `https://alpha.instructure.example/courses/${courseId}/quizzes/${quizId}/take?user_id=1`,
    },
    questions: [
      {
        id: 10,
        quiz_id: quizId,
        position: 1,
        question_name: "Note",
        question_type: "text_only_question",
        question_text: "<p>Informational block only.</p>",
        points_possible: 0,
      },
      {
        id: 11,
        quiz_id: quizId,
        position: 2,
        question_name: "Numeric Zero Test",
        question_type: "numerical_question",
        question_text: "<p>What is 1 - 1?</p>",
        points_possible: 5,
      },
      {
        id: 12,
        quiz_id: quizId,
        position: 3,
        question_name: "Boolean False Test",
        question_type: "true_false_question",
        question_text: "<p>2 + 2 = 5</p>",
        points_possible: 5,
        answers: [
          { id: 121, text: "True" },
          { id: 122, text: "False" },
        ],
      },
    ],
  };
}
