import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import type { LiveTranscriptState, Transcript } from "./transcript";
import type { SlideAlignment, SlideDeckInput } from "./slideSync";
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
  CanvasModuleItem,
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
  SiteCredentialSummary,
  ExternalPageResponse,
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
  openAppWindow: (route: string, title?: string) =>
    invoke<void>("open_app_window", { route, title: title ?? null }),
};

// ---------------- HKUST lecture videos (rvcmedia) ----------------

let activeVideoSignIn: Promise<void> | null = null;
let lastVideoSignInOkAt = 0;

/**
 * Signs in to rvcmedia (hidden window, shown only if HKUST needs user login).
 * Deduplicated across concurrent players and awaits `listen()` before invoking
 * Rust so fast silent SSO completions never drop the ready event.
 */
function signInToVideos(forceInteractive = false): Promise<void> {
  if (activeVideoSignIn && !forceInteractive) {
    return activeVideoSignIn;
  }

  let run!: Promise<void>;
  run = (async () => {
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let unlistenFn: (() => void) | null = null;
    let resolveDone!: () => void;
    let rejectDone!: (err: Error) => void;

    const done = new Promise<void>((resolve, reject) => {
      resolveDone = resolve;
      rejectDone = reject;
    });

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      if (timer !== null) {
        clearTimeout(timer);
        timer = null;
      }
      if (unlistenFn) {
        const fn = unlistenFn;
        unlistenFn = null;
        fn();
      }
      if (err) {
        rejectDone(err);
      } else {
        lastVideoSignInOkAt = Date.now();
        resolveDone();
      }
    };

    try {
      timer = setTimeout(() => {
        finish(new Error("Sign-in to HKUST videos timed out."));
      }, 5 * 60_000);

      // Await listener registration BEFORE triggering the backend sign-in window.
      unlistenFn = await listen<boolean>("video-session-ready", (e) => {
        if (e.payload) finish();
        else finish(new Error("Sign-in to HKUST videos did not complete."));
      });

      await invoke<void>("sign_in_video_service", { forceInteractive });
      await done;
    } catch (err) {
      finish(err instanceof Error ? err : new Error(String(err)));
      throw err;
    } finally {
      if (timer !== null) clearTimeout(timer);
      if (unlistenFn) unlistenFn();
      if (activeVideoSignIn === run) activeVideoSignIn = null;
    }
  })();

  if (!forceInteractive) {
    activeVideoSignIn = run;
  }
  return run;
}

/** Runs `call`; if rvcmedia needs a login, signs in (deduplicated) and retries cleanly. */
async function withVideoSignIn<T>(call: () => Promise<T>): Promise<T> {
  try {
    return await call();
  } catch (e) {
    if (!String(e).includes("VIDEO_SIGNIN_REQUIRED")) throw e;
    // If another concurrent call just completed sign-in moments ago, try once before opening a window.
    if (Date.now() - lastVideoSignInOkAt < 4000 && !activeVideoSignIn) {
      try {
        return await call();
      } catch (e2) {
        if (!String(e2).includes("VIDEO_SIGNIN_REQUIRED")) throw e2;
      }
    }
    await signInToVideos(false);
    try {
      return await call();
    } catch (e3) {
      if (String(e3).includes("VIDEO_SIGNIN_REQUIRED")) {
        throw new Error(
          "RVC sign-in required. Click \"Sign in to RVC\" to refresh your HKUST video session."
        );
      }
      throw e3;
    }
  }
}

export const videoApi = {
  /** Current HLS URL for a recording (cached briefly; pass `forceRefresh` after expiry). */
  resolveStream: (path: string, forceRefresh = false) =>
    withVideoSignIn(() =>
      invoke<string>("resolve_video_stream", { path, forceRefresh })
    ),
  /** Opens the RVC sign-in window directly to refresh an expired/broken HKUST video session. */
  signIn: (forceInteractive = true) => signInToVideos(forceInteractive),
  /** Saves a recording as MP4 (or .ts if conversion is unavailable); returns the saved path. */
  download: (path: string, destPath: string, progressId: string) =>
    withVideoSignIn(() =>
      invoke<string>("download_lecture_video", { path, destPath, progressId })
    ),
  /** Speech models for transcription and whether each is downloaded. */
  transcriptionModels: () => invoke<TranscriptionModel[]>("list_transcription_models"),
  /** The saved transcript of a recording, if one was made. */
  getTranscript: (path: string) =>
    invoke<Transcript | null>("get_lecture_transcript", { path }),
  /** Transcribes a recording; progress arrives as `transcribe:progress` for `jobId`. */
  transcribe: (path: string, model: string, language: string, jobId: string) =>
    withVideoSignIn(() =>
      invoke<Transcript>("transcribe_lecture", { path, model, language, jobId })
    ),
  /** Snapshot of an active or cached live transcription session for `path`. */
  getLiveTranscriptState: (path: string) =>
    invoke<LiveTranscriptState | null>("get_live_transcribe_state", { path }),
  /** Starts real-time chunked transcription around `cursorSecs`, continuing in background. */
  startLiveTranscribe: (
    path: string,
    model: string,
    language: string,
    cursorSecs: number,
    forceRestart = false
  ) =>
    withVideoSignIn(() =>
      invoke<LiveTranscriptState>("start_live_transcribe", {
        path,
        model,
        language,
        cursorSecs,
        forceRestart,
      })
    ),
  /** Re-prioritizes live transcription when the user plays or seeks. */
  updateLiveCursor: (path: string, cursorSecs: number) =>
    invoke<void>("update_live_transcribe_cursor", { path, cursorSecs }),
  /** Stops or detaches a tab from live transcription. */
  stopLiveTranscribe: (path: string, force = true) =>
    invoke<void>("stop_live_transcribe", { path, force }),
};

export const slideSyncApi = {
  /** Sends low-res grayscale slide rasters + text to Rust for CV & BM25 indexing. */
  indexDeck: (deck: SlideDeckInput) => invoke<number>("index_slide_deck", { deck }),
  /** Loads an active or cached slide alignment for `(videoPath, deckId)`. */
  getCachedAlignment: (videoPath: string, deckId: string) =>
    invoke<SlideAlignment | null>("get_cached_slide_alignment", { videoPath, deckId }),
  /** Starts real-time lecture-to-slide matching prioritized around `cursorSecs`. */
  start: (
    videoPath: string,
    deckId: string,
    cursorSecs: number,
    forceRestart = false
  ) =>
    withVideoSignIn(() =>
      invoke<SlideAlignment>("start_slide_sync", {
        videoPath,
        deckId,
        cursorSecs,
        forceRestart,
      })
    ),
  /** Re-prioritizes slide matching when the user seeks. */
  updateCursor: (videoPath: string, deckId: string, cursorSecs: number) =>
    invoke<void>("update_slide_sync_cursor", { videoPath, deckId, cursorSecs }),
  /** Stops an active slide matching session. */
  stop: (videoPath: string, deckId: string) =>
    invoke<void>("stop_slide_sync", { videoPath, deckId }),
};

export interface TranscriptionModel {
  id: string;
  label: string;
  size: number;
  downloaded: boolean;
}

export interface TranscribeProgress {
  id: string;
  stage: "model" | "audio" | "converting" | "transcribing";
  percent: number | null;
}

// ---------------- Notifications & Settings ----------------

export const NOTIFICATIONS_LIMIT = 200;
export const NOTIFICATIONS_QUERY_KEY = ["notifications", NOTIFICATIONS_LIMIT] as const;

export const notifApi = {
  pollNow: () => invoke<NotificationItem[]>("poll_now"),
  sendTest: () => invoke<void>("send_test_notification"),
  sendCustom: (title: string, body: string) =>
    invoke<void>("send_custom_notification", { title, body }),
  list: (limit = NOTIFICATIONS_LIMIT) =>
    invoke<NotificationItem[]>("get_notifications", { limit }),
  markRead: (id: string) => invoke<void>("mark_notification_read", { id }),
  markAllRead: (expectedAccountId?: string) =>
    invoke<void>("mark_all_notifications_read", {
      expectedAccountId: expectedAccountId ?? null,
    }),
  clearAll: (expectedAccountId?: string) =>
    invoke<void>("clear_notifications", {
      expectedAccountId: expectedAccountId ?? null,
    }),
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
  getModuleItems: (courseId: number, moduleId: number) =>
    canvasGetAllPages<CanvasModuleItem>(
      `/api/v1/courses/${courseId}/modules/${moduleId}/items`,
      [["per_page", "100"]]
    ),

  // Assignments & Submissions
  getAssignmentGroups: (courseId: number) =>
    canvasGetAllPages<CanvasAssignmentGroup>(
      `/api/v1/courses/${courseId}/assignment_groups`,
      [
        ["include[]", "assignments"],
        ["include[]", "submission"],
        ["include[]", "score_statistics"],
        ["per_page", "50"],
      ]
    ),
  getAssignments: (courseId: number) =>
    canvasGetAllPages<CanvasAssignment>(`/api/v1/courses/${courseId}/assignments`, [
      ["include[]", "submission"],
      ["include[]", "rubric_assessment"],
      ["include[]", "score_statistics"],
      ["per_page", "100"],
    ]),
  getAssignment: (courseId: number, assignmentId: number) =>
    canvasRequest<CanvasAssignment>(
      "GET",
      `/api/v1/courses/${courseId}/assignments/${assignmentId}`,
      [
        ["include[]", "submission"],
        ["include[]", "rubric_assessment"],
        ["include[]", "score_statistics"],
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
  getRecentGradedSubmissions: (courseId: number, gradedSinceIso: string) =>
    canvasGetAllPages<CanvasSubmission>(
      `/api/v1/courses/${courseId}/students/submissions`,
      [
        ["student_ids[]", "self"],
        ["include[]", "assignment"],
        ["graded_since", gradedSinceIso],
        ["per_page", "50"],
      ],
      3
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
  getQuizQuestions: (
    courseId: number,
    quizId: number,
    quizSubmissionId?: number,
    quizSubmissionAttempt?: number
  ) => {
    const q: QueryParam[] = [["per_page", "100"]];
    if (quizSubmissionId != null) {
      q.push(["quiz_submission_id", String(quizSubmissionId)]);
    }
    if (quizSubmissionAttempt != null) {
      q.push(["quiz_submission_attempt", String(quizSubmissionAttempt)]);
    }
    return canvasGetAllPages<QuizQuestion>(
      `/api/v1/courses/${courseId}/quizzes/${quizId}/questions`,
      q,
      4
    );
  },
  getQuizSubmissionQuestions: (quizSubmissionId: number) =>
    canvasRequest<{ quiz_submission_questions: QuizQuestion[] }>(
      "GET",
      `/api/v1/quiz_submissions/${quizSubmissionId}/questions`,
      [
        ["include[]", "quiz_question"],
        ["per_page", "100"],
      ]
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
  getCourseFile: (courseId: number, fileId: number) =>
    canvasRequest<CanvasFile>("GET", `/api/v1/courses/${courseId}/files/${fileId}`),
  getFile: (fileId: number) =>
    canvasRequest<CanvasFile>("GET", `/api/v1/files/${fileId}`),
  getFileByUrl: (apiUrl: string) =>
    canvasRequest<CanvasFile>("GET", apiUrl),
  downloadFile: (fileUrl: string, destPath: string, progressId: string) =>
    invoke<string>("download_file", { fileUrl, destPath, progressId }),
  downloadToSubfolder: (params: {
    fileUrl: string;
    rootDir: string;
    subfolder: string;
    fileName: string;
    progressId: string;
    skipExisting: boolean;
  }) =>
    invoke<{ status: "downloaded" | "skipped"; path: string }>(
      "download_to_subfolder",
      params
    ),
  openFileWithSystemApp: (params: {
    fileUrl: string;
    fileId: number;
    fileName: string;
    progressId: string;
  }) => invoke<string>("open_file_with_system_app", params),
  revealInFolder: (path: string) => invoke<void>("reveal_in_folder", { path }),
  openFolder: (path: string) => invoke<void>("open_folder", { path }),
  /** Saves PDF bytes as the user's annotated copy; returns the file path. */
  saveAnnotatedPdf: (
    bytes: Uint8Array,
    meta: { accountId: string; courseId: string; itemKey: string; fileName: string }
  ) =>
    invoke<string>("save_annotated_pdf", bytes, {
      headers: {
        // Header values must be ASCII; JSON \u escapes keep non-Latin names intact
        "x-annotation-meta": JSON.stringify(meta).replace(
          /[\u007f-\uffff]/g,
          (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`
        ),
      },
    }),
  deleteAnnotatedPdf: (path: string) => invoke<void>("delete_annotated_pdf", { path }),
  checkFilesExist: (paths: string[]) =>
    invoke<Record<string, boolean>>("check_files_exist", { paths }),
  writeTextFile: (destPath: string, content: string) =>
    invoke<string>("write_text_file", { destPath, content }),
  writeTextToSubfolder: (params: {
    rootDir: string;
    subfolder: string;
    fileName: string;
    content: string;
    skipExisting: boolean;
  }) =>
    invoke<{ status: "downloaded" | "skipped"; path: string }>(
      "write_text_to_subfolder",
      params
    ),
  removeSyncedFiles: (rootDir: string, filePaths: string[]) =>
    invoke<{ removed: number; failed: number }>("remove_synced_files", {
      rootDir,
      filePaths,
    }),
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

// ---------------- External Course Website API ----------------

export const externalSiteApi = {
  saveCredential: (host: string, username: string, password: string) =>
    invoke<SiteCredentialSummary>("save_site_credential", {
      host,
      username,
      password,
    }),
  listCredentials: () => invoke<SiteCredentialSummary[]>("list_site_credentials"),
  deleteCredential: (host: string) =>
    invoke<void>("delete_site_credential", { host }),
  fetchPage: (url: string) =>
    invoke<ExternalPageResponse>("fetch_external_page", { url }),
  downloadFile: (fileUrl: string, destPath: string, progressId: string) =>
    invoke<string>("download_external_file", {
      fileUrl,
      destPath,
      progressId,
    }),
  downloadToSubfolder: (
    fileUrl: string,
    rootDir: string,
    subfolder: string,
    fileName: string,
    progressId: string,
    skipExisting = true,
    maxBytes: number | null = null
  ) =>
    invoke<{ status: "downloaded" | "skipped" | "too_large"; path: string }>(
      "download_external_to_subfolder",
      {
        fileUrl,
        rootDir,
        subfolder,
        fileName,
        progressId,
        skipExisting,
        maxBytes,
      }
    ),
  openFileWithSystemApp: (fileUrl: string, fileName: string, progressId: string) =>
    invoke<string>("open_external_file_with_system_app", {
      fileUrl,
      fileName,
      progressId,
    }),
};
