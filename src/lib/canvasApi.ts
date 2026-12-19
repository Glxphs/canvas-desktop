import { invoke } from "@tauri-apps/api/core";
import type {
  AccountRecord,
  CanvasAssignment,
  CanvasAssignmentGroup,
  CanvasCalendarEvent,
  CanvasConversation,
  CanvasCourse,
  CanvasDiscussionTopic,
  CanvasFile,
  CanvasFolder,
  CanvasGroup,
  CanvasModule,
  CanvasPage,
  CanvasQuiz,
  CanvasSubmission,
  CanvasTab,
  CanvasUser,
  DiscussionView,
  MobilePlatform,
  MobileVerifyResponse,
  NotificationItem,
  NotificationSettings,
  OAuthFlowState,
  PlannerItem,
  QuizQuestion,
  QuizSubmission,
  RecipientOption,
  TodoItem,
} from "@/types/canvas";

type QueryParam = [string, string];

export async function canvasRequest<T>(
  method: string,
  path: string,
  query?: QueryParam[],
  body?: unknown
): Promise<T> {
  return invoke<T>("canvas_request", {
    method,
    path,
    query: query ?? null,
    body: body ?? null,
  });
}

export async function canvasGetAllPages<T>(
  path: string,
  query?: QueryParam[],
  maxPages = 15
): Promise<T[]> {
  return invoke<T[]>("canvas_get_all_pages", {
    path,
    query: query ?? null,
    maxPages,
  });
}

// ---------------- Auth ----------------

export const authApi = {
  verifySchool: (domain: string, platform: MobilePlatform) =>
    invoke<MobileVerifyResponse>("verify_school", { domain, platform }),
  startMobileOAuth: (domain: string, platform: MobilePlatform) =>
    invoke<MobileVerifyResponse>("start_mobile_oauth", { domain, platform }),
  getOAuthState: () => invoke<OAuthFlowState>("get_oauth_state"),
  loginManualToken: (baseUrl: string, token: string) =>
    invoke<AccountRecord>("login_with_manual_token", { baseUrl, token }),
  listAccounts: () => invoke<AccountRecord[]>("list_accounts"),
  getActiveAccount: () => invoke<AccountRecord | null>("get_active_account"),
  switchAccount: (accountId: string) =>
    invoke<AccountRecord[]>("switch_account", { accountId }),
  signOut: (accountId: string) =>
    invoke<AccountRecord[]>("sign_out", { accountId }),
  openAuthenticatedWindow: (url: string, title?: string) =>
    invoke<void>("open_authenticated_window", { url, title: title ?? null }),
};

// ---------------- Notifications & Settings ----------------

export const notifApi = {
  pollNow: () => invoke<NotificationItem[]>("poll_now"),
  sendTest: () => invoke<void>("send_test_notification"),
  list: (limit = 100) => invoke<NotificationItem[]>("get_notifications", { limit }),
  markRead: (id: string) => invoke<void>("mark_notification_read", { id }),
  markAllRead: () => invoke<void>("mark_all_notifications_read"),
  clearAll: () => invoke<void>("clear_notifications"),
  getSettings: () => invoke<NotificationSettings>("get_settings"),
  updateSettings: (settings: NotificationSettings) =>
    invoke<NotificationSettings>("update_settings", { settings }),
  getLastSyncAt: () => invoke<string | null>("get_last_sync_at"),
};

// ---------------- Canvas LMS REST API ----------------

export const canvasApi = {
  // User / Colors / Dashboard
  getSelf: () => canvasRequest<CanvasUser>("GET", "/api/v1/users/self"),
  getColors: () =>
    canvasRequest<{ custom_colors: Record<string, string> }>(
      "GET",
      "/api/v1/users/self/colors"
    ),
  setCourseColor: (courseId: number, hexcode: string) =>
    canvasRequest("PUT", `/api/v1/users/self/colors/course_${courseId}`, undefined, {
      hexcode,
    }),
  getCourseNicknames: () =>
    canvasRequest<Array<{ course_id: number; name: string; nickname: string }>>(
      "GET",
      "/api/v1/users/self/course_nicknames"
    ),
  setCourseNickname: (courseId: number, nickname: string) =>
    canvasRequest("PUT", `/api/v1/users/self/course_nicknames/${courseId}`, undefined, {
      nickname,
    }),
  getTodo: () => canvasRequest<TodoItem[]>("GET", "/api/v1/users/self/todo"),
  getMissingSubmissions: () =>
    canvasGetAllPages<CanvasAssignment>("/api/v1/users/self/missing_submissions", [
      ["include[]", "course"],
      ["per_page", "50"],
    ]),
  getUpcomingEvents: () =>
    canvasRequest<CanvasCalendarEvent[]>(
      "GET",
      "/api/v1/users/self/upcoming_events"
    ),
  getPlannerItems: (startDate?: string, endDate?: string) => {
    const q: QueryParam[] = [["per_page", "50"]];
    if (startDate) q.push(["start_date", startDate]);
    if (endDate) q.push(["end_date", endDate]);
    return canvasGetAllPages<PlannerItem>("/api/v1/planner/items", q, 4);
  },
  createPlannerNote: (title: string, details: string, todoDate: string, courseId?: number) =>
    canvasRequest("POST", "/api/v1/planner_notes", undefined, {
      title,
      details,
      todo_date: todoDate,
      course_id: courseId ?? null,
    }),
  setPlannerOverride: (plannableType: string, plannableId: number, markedComplete: boolean) =>
    canvasRequest("POST", "/api/v1/planner/overrides", undefined, {
      plannable_type: plannableType,
      plannable_id: plannableId,
      marked_complete: markedComplete,
    }),

  // Courses
  getCourses: (enrollmentState = "active") =>
    canvasGetAllPages<CanvasCourse>("/api/v1/courses", [
      ["enrollment_state", enrollmentState],
      ["include[]", "total_scores"],
      ["include[]", "term"],
      ["include[]", "favorites"],
      ["include[]", "course_image"],
      ["include[]", "syllabus_body"],
      ["per_page", "50"],
    ]),
  getCourse: (courseId: number) =>
    canvasRequest<CanvasCourse>("GET", `/api/v1/courses/${courseId}`, [
      ["include[]", "total_scores"],
      ["include[]", "term"],
      ["include[]", "syllabus_body"],
      ["include[]", "course_image"],
    ]),
  getCourseTabs: (courseId: number) =>
    canvasRequest<CanvasTab[]>("GET", `/api/v1/courses/${courseId}/tabs`),
  getSessionlessLaunch: (courseId: number, url?: string, assignmentId?: number) => {
    const q: QueryParam[] = [];
    if (url) q.push(["url", url]);
    if (assignmentId) q.push(["assignment_id", String(assignmentId)]);
    return canvasRequest<{ id: number; name: string; url: string }>(
      "GET",
      `/api/v1/courses/${courseId}/external_tools/sessionless_launch`,
      q
    );
  },

  // Modules
  getModules: (courseId: number) =>
    canvasGetAllPages<CanvasModule>(`/api/v1/courses/${courseId}/modules`, [
      ["include[]", "items"],
      ["include[]", "content_details"],
      ["per_page", "50"],
    ]),

  // Assignments & Submissions
  getAssignmentGroups: (courseId: number) =>
    canvasGetAllPages<CanvasAssignmentGroup>(
      `/api/v1/courses/${courseId}/assignment_groups`,
      [
        ["include[]", "assignments"],
        ["include[]", "submission"],
        ["per_page", "50"],
      ]
    ),
  getAssignments: (courseId: number) =>
    canvasGetAllPages<CanvasAssignment>(`/api/v1/courses/${courseId}/assignments`, [
      ["include[]", "submission"],
      ["include[]", "rubric_assessment"],
      ["per_page", "100"],
    ]),
  getAssignment: (courseId: number, assignmentId: number) =>
    canvasRequest<CanvasAssignment>(
      "GET",
      `/api/v1/courses/${courseId}/assignments/${assignmentId}`,
      [
        ["include[]", "submission"],
        ["include[]", "rubric_assessment"],
      ]
    ),
  getSubmission: (courseId: number, assignmentId: number) =>
    canvasRequest<CanvasSubmission>(
      "GET",
      `/api/v1/courses/${courseId}/assignments/${assignmentId}/submissions/self`,
      [
        ["include[]", "submission_comments"],
        ["include[]", "rubric_assessment"],
        ["include[]", "submission_history"],
      ]
    ),
  submitAssignment: (
    courseId: number,
    assignmentId: number,
    payload: {
      submission_type: "online_text_entry" | "online_url" | "online_upload";
      body?: string;
      url?: string;
      file_ids?: number[];
    }
  ) =>
    canvasRequest<CanvasSubmission>(
      "POST",
      `/api/v1/courses/${courseId}/assignments/${assignmentId}/submissions`,
      undefined,
      { submission: payload }
    ),
  postSubmissionComment: (courseId: number, assignmentId: number, text: string) =>
    canvasRequest<CanvasSubmission>(
      "PUT",
      `/api/v1/courses/${courseId}/assignments/${assignmentId}/submissions/self`,
      undefined,
      { comment: { text_comment: text } }
    ),
  uploadSubmissionFile: (
    courseId: number,
    assignmentId: number,
    filePath: string,
    progressId: string
  ) =>
    invoke<CanvasFile>("upload_submission_file", {
      courseId,
      assignmentId,
      filePath,
      progressId,
    }),

  // Quizzes (Classic)
  getQuizzes: (courseId: number) =>
    canvasGetAllPages<CanvasQuiz>(`/api/v1/courses/${courseId}/quizzes`, [
      ["per_page", "50"],
    ]),
  getQuiz: (courseId: number, quizId: number) =>
    canvasRequest<CanvasQuiz>("GET", `/api/v1/courses/${courseId}/quizzes/${quizId}`),
  getQuizSubmissions: (courseId: number, quizId: number) =>
    canvasRequest<{ quiz_submissions: QuizSubmission[] }>(
      "GET",
      `/api/v1/courses/${courseId}/quizzes/${quizId}/submissions`
    ),
  startQuizSubmission: (courseId: number, quizId: number, accessCode?: string) =>
    canvasRequest<{ quiz_submissions: QuizSubmission[] }>(
      "POST",
      `/api/v1/courses/${courseId}/quizzes/${quizId}/submissions`,
      undefined,
      accessCode ? { access_code: accessCode } : {}
    ),
  getQuizSubmissionQuestions: (quizSubmissionId: number) =>
    canvasRequest<{ quiz_submission_questions: QuizQuestion[] }>(
      "GET",
      `/api/v1/quiz_submissions/${quizSubmissionId}/questions`
    ),
  answerQuizQuestions: (
    quizSubmissionId: number,
    attempt: number,
    validationToken: string,
    questions: Array<{ id: number; answer: unknown }>
  ) =>
    canvasRequest(
      "POST",
      `/api/v1/quiz_submissions/${quizSubmissionId}/questions`,
      undefined,
      {
        attempt,
        validation_token: validationToken,
        quiz_questions: questions,
      }
    ),
  completeQuizSubmission: (
    courseId: number,
    quizId: number,
    submissionId: number,
    attempt: number,
    validationToken: string
  ) =>
    canvasRequest(
      "POST",
      `/api/v1/courses/${courseId}/quizzes/${quizId}/submissions/${submissionId}/complete`,
      undefined,
      {
        attempt,
        validation_token: validationToken,
      }
    ),

  // Discussions & Announcements
  getAnnouncements: (courseId: number) =>
    canvasGetAllPages<CanvasDiscussionTopic>(
      `/api/v1/courses/${courseId}/discussion_topics`,
      [
        ["only_announcements", "true"],
        ["per_page", "50"],
      ]
    ),
  getDiscussions: (courseId: number) =>
    canvasGetAllPages<CanvasDiscussionTopic>(
      `/api/v1/courses/${courseId}/discussion_topics`,
      [["per_page", "50"]]
    ),
  getDiscussionTopic: (courseId: number, topicId: number) =>
    canvasRequest<CanvasDiscussionTopic>(
      "GET",
      `/api/v1/courses/${courseId}/discussion_topics/${topicId}`
    ),
  getDiscussionView: (courseId: number, topicId: number) =>
    canvasRequest<DiscussionView>(
      "GET",
      `/api/v1/courses/${courseId}/discussion_topics/${topicId}/view`
    ),
  markTopicRead: (courseId: number, topicId: number) =>
    canvasRequest("PUT", `/api/v1/courses/${courseId}/discussion_topics/${topicId}/read`),
  postDiscussionEntry: (courseId: number, topicId: number, message: string) =>
    canvasRequest(
      "POST",
      `/api/v1/courses/${courseId}/discussion_topics/${topicId}/entries`,
      undefined,
      { message }
    ),
  postDiscussionReply: (
    courseId: number,
    topicId: number,
    entryId: number,
    message: string
  ) =>
    canvasRequest(
      "POST",
      `/api/v1/courses/${courseId}/discussion_topics/${topicId}/entries/${entryId}/replies`,
      undefined,
      { message }
    ),
  createDiscussionTopic: (courseId: number, title: string, message: string) =>
    canvasRequest<CanvasDiscussionTopic>(
      "POST",
      `/api/v1/courses/${courseId}/discussion_topics`,
      undefined,
      { title, message, discussion_type: "threaded" }
    ),

  // Files & Folders
  getFolders: (courseId: number) =>
    canvasGetAllPages<CanvasFolder>(`/api/v1/courses/${courseId}/folders`, [
      ["per_page", "100"],
    ]),
  getFolderFiles: (folderId: number, searchTerm?: string) => {
    const q: QueryParam[] = [["per_page", "100"]];
    if (searchTerm) q.push(["search_term", searchTerm]);
    return canvasGetAllPages<CanvasFile>(`/api/v1/folders/${folderId}/files`, q);
  },
  getCourseFiles: (courseId: number, searchTerm?: string) => {
    const q: QueryParam[] = [["per_page", "100"]];
    if (searchTerm) q.push(["search_term", searchTerm]);
    return canvasGetAllPages<CanvasFile>(`/api/v1/courses/${courseId}/files`, q);
  },
  downloadFile: (fileUrl: string, destPath: string, progressId: string) =>
    invoke<string>("download_file", { fileUrl, destPath, progressId }),
  uploadUserFile: (filePath: string, progressId: string, parentFolderPath?: string) =>
    invoke<CanvasFile>("upload_user_file", {
      filePath,
      progressId,
      parentFolderPath: parentFolderPath ?? null,
    }),

  // Pages
  getPages: (courseId: number) =>
    canvasGetAllPages<CanvasPage>(`/api/v1/courses/${courseId}/pages`, [
      ["per_page", "100"],
      ["sort", "title"],
    ]),
  getPage: (courseId: number, urlOrSlug: string) =>
    canvasRequest<CanvasPage>(
      "GET",
      `/api/v1/courses/${courseId}/pages/${encodeURIComponent(urlOrSlug)}`
    ),
  getFrontPage: (courseId: number) =>
    canvasRequest<CanvasPage>("GET", `/api/v1/courses/${courseId}/front_page`),

  // People & Groups
  getPeople: (courseId: number) =>
    canvasGetAllPages<CanvasUser>(`/api/v1/courses/${courseId}/users`, [
      ["include[]", "enrollments"],
      ["include[]", "avatar_url"],
      ["include[]", "email"],
      ["per_page", "100"],
    ]),
  getGroups: (courseId: number) =>
    canvasGetAllPages<CanvasGroup>(`/api/v1/courses/${courseId}/groups`, [
      ["per_page", "50"],
    ]),

  // Calendar Events
  getCalendarEvents: (
    contextCodes: string[],
    startDate: string,
    endDate: string,
    type: "event" | "assignment"
  ) => {
    const q: QueryParam[] = [
      ["type", type],
      ["start_date", startDate],
      ["end_date", endDate],
      ["per_page", "100"],
    ];
    for (const c of contextCodes) {
      q.push(["context_codes[]", c]);
    }
    return canvasGetAllPages<CanvasCalendarEvent>("/api/v1/calendar_events", q, 6);
  },
  createCalendarEvent: (payload: {
    context_code: string;
    title: string;
    start_at: string;
    end_at?: string;
    location_name?: string;
    description?: string;
  }) =>
    canvasRequest<CanvasCalendarEvent>("POST", "/api/v1/calendar_events", undefined, {
      calendar_event: payload,
    }),
  deleteCalendarEvent: (id: number | string) =>
    canvasRequest("DELETE", `/api/v1/calendar_events/${id}`),

  // Inbox / Conversations
  getConversations: (scope = "inbox", courseId?: number) => {
    const q: QueryParam[] = [
      ["scope", scope],
      ["per_page", "40"],
    ];
    if (courseId) q.push(["filter[]", `course_${courseId}`]);
    return canvasGetAllPages<CanvasConversation>("/api/v1/conversations", q, 3);
  },
  getUnreadCount: () =>
    canvasRequest<{ unread_count: string }>(
      "GET",
      "/api/v1/conversations/unread_count"
    ),
  getConversation: (id: number) =>
    canvasRequest<CanvasConversation>("GET", `/api/v1/conversations/${id}`),
  createConversation: (payload: {
    recipients: string[];
    subject: string;
    body: string;
    context_code?: string;
    attachment_ids?: number[];
  }) =>
    canvasRequest<CanvasConversation[]>("POST", "/api/v1/conversations", undefined, {
      ...payload,
      group_conversation: payload.recipients.length > 1,
    }),
  replyConversation: (id: number, body: string, attachmentIds?: number[]) =>
    canvasRequest<CanvasConversation>(
      "POST",
      `/api/v1/conversations/${id}/add_message`,
      undefined,
      { body, attachment_ids: attachmentIds ?? [] }
    ),
  updateConversation: (
    id: number,
    payload: { workflow_state?: "read" | "unread" | "archived"; starred?: boolean }
  ) =>
    canvasRequest<CanvasConversation>("PUT", `/api/v1/conversations/${id}`, undefined, {
      conversation: payload,
    }),
  deleteConversation: (id: number) =>
    canvasRequest("DELETE", `/api/v1/conversations/${id}`),
  searchRecipients: (search: string, context?: string) => {
    const q: QueryParam[] = [
      ["search", search],
      ["per_page", "20"],
    ];
    if (context) q.push(["context", context]);
    return canvasRequest<RecipientOption[]>("GET", "/api/v1/search/recipients", q);
  },
};
