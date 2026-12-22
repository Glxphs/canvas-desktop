export type MobilePlatform = "android" | "ios";

export interface MobileVerifyResponse {
  authorized: boolean;
  result?: number;
  client_id?: string;
  client_secret?: string;
  api_key?: string;
  base_url?: string;
}

export interface OAuthFlowState {
  status: "idle" | "waiting" | "exchanging" | "complete" | "error";
  message?: string | null;
  account?: AccountRecord | null;
}

export interface AccountRecord {
  id: string;
  base_url: string;
  user_id: number;
  user_name: string;
  user_email?: string | null;
  avatar_url?: string | null;
  auth_mode: "oauth_mobile" | "manual_token" | string;
  platform: string;
  is_active: boolean;
  created_at: string;
}

export interface NotificationCategories {
  grades: boolean;
  announcements: boolean;
  assignments: boolean;
  deadlines: boolean;
  inbox: boolean;
  discussions: boolean;
}

export interface NotificationSettings {
  enabled: boolean;
  paused: boolean;
  poll_interval_minutes: number;
  quiet_hours_enabled: boolean;
  quiet_hours_start: string;
  quiet_hours_end: string;
  minimize_to_tray: boolean;
  categories: NotificationCategories;
  muted_course_ids: number[];
}

export interface NotificationItem {
  id: string;
  account_id: string;
  category: string;
  course_id?: number | null;
  title: string;
  body: string;
  deep_link?: string | null;
  created_at: string;
  read: boolean;
}

export interface TransferProgress {
  id: string;
  bytes: number;
  total?: number | null;
  stage: string;
}

export interface SyncStatusEvent {
  syncing: boolean;
  last_sync_at?: string | null;
  error?: string | null;
}

// ---------------- Canvas LMS REST Types ----------------

export interface CanvasEnrollment {
  id: number;
  course_id: number;
  type: string;
  role?: string;
  enrollment_state: string;
  computed_current_score?: number | null;
  computed_final_score?: number | null;
  computed_current_grade?: string | null;
  computed_final_grade?: string | null;
  current_score?: number | null;
  current_grade?: string | null;
}

export interface CanvasCourse {
  id: number;
  name: string;
  course_code?: string;
  original_name?: string;
  workflow_state?: string;
  account_id?: number;
  start_at?: string | null;
  end_at?: string | null;
  default_view?: "feed" | "wiki" | "modules" | "syllabus" | "assignments" | string;
  syllabus_body?: string | null;
  is_favorite?: boolean;
  term?: { id: number; name: string };
  enrollments?: CanvasEnrollment[];
  apply_assignment_group_weights?: boolean;
  image_download_url?: string | null;
  time_zone?: string;
}

export interface CanvasTab {
  id: string;
  html_url: string;
  full_url?: string;
  position: number;
  visibility: string;
  label: string;
  type: "internal" | "external" | string;
  hidden?: boolean;
}

export interface CanvasModuleItem {
  id: number;
  module_id: number;
  position: number;
  title: string;
  indent: number;
  type: "File" | "Page" | "Discussion" | "Assignment" | "Quiz" | "SubHeader" | "ExternalUrl" | "ExternalTool" | string;
  content_id?: number;
  html_url?: string;
  url?: string;
  page_url?: string;
  external_url?: string;
  new_tab?: boolean;
  completion_requirement?: {
    type: string;
    min_score?: number;
    completed?: boolean;
  };
  content_details?: {
    due_at?: string | null;
    points_possible?: number | null;
    locked_for_user?: boolean;
  };
}

export interface CanvasModule {
  id: number;
  name: string;
  position: number;
  unlock_at?: string | null;
  require_sequential_progress?: boolean;
  state?: "locked" | "unlocked" | "started" | "completed" | string;
  items_count: number;
  items?: CanvasModuleItem[];
}

export interface RubricRating {
  id: string;
  points: number;
  description: string;
  long_description?: string;
}

export interface RubricCriterion {
  id: string;
  points: number;
  description: string;
  long_description?: string;
  ratings?: RubricRating[];
}

export interface RubricAssessmentEntry {
  rating_id?: string;
  points?: number;
  comments?: string;
}

export interface SubmissionComment {
  id: number;
  author_id: number;
  author_name: string;
  comment: string;
  created_at: string;
  avatar_path?: string;
  attachments?: CanvasFile[];
}

export interface CanvasSubmission {
  id: number;
  assignment_id: number;
  user_id: number;
  attempt?: number | null;
  body?: string | null;
  url?: string | null;
  grade?: string | null;
  score?: number | null;
  entered_grade?: string | null;
  entered_score?: number | null;
  submitted_at?: string | null;
  graded_at?: string | null;
  posted_at?: string | null;
  workflow_state: "submitted" | "unsubmitted" | "graded" | "pending_review" | string;
  late?: boolean;
  missing?: boolean;
  excused?: boolean;
  seconds_late?: number;
  submission_type?: string | null;
  preview_url?: string;
  attachments?: CanvasFile[];
  submission_comments?: SubmissionComment[];
  rubric_assessment?: Record<string, RubricAssessmentEntry>;
  submission_history?: Array<{
    id?: number;
    attempt?: number | null;
    score?: number | null;
    submitted_at?: string | null;
    submission_data?: QuizSubmissionDataItem[];
  }>;
  assignment?: CanvasAssignment;
}

export interface QuizSubmissionDataItem {
  question_id: number;
  answer_id?: number | string | null;
  text?: string | null;
  points?: number | null;
  correct?: boolean | "partial" | "defined" | string;
  more_comments?: string | null;
  [key: string]: unknown;
}

export interface ScoreStatistics {
  min?: number | null;
  max?: number | null;
  mean?: number | null;
  upper_q?: number | null;
  median?: number | null;
  lower_q?: number | null;
}

export interface CanvasAssignment {
  id: number;
  name: string;
  description?: string | null;
  due_at?: string | null;
  unlock_at?: string | null;
  lock_at?: string | null;
  points_possible?: number | null;
  grading_type?: string;
  assignment_group_id: number;
  course_id: number;
  html_url: string;
  submission_types: string[];
  allowed_extensions?: string[];
  allowed_attempts?: number;
  published?: boolean;
  locked_for_user?: boolean;
  lock_explanation?: string;
  omit_from_final_grade?: boolean;
  rubric?: RubricCriterion[];
  submission?: CanvasSubmission;
  score_statistics?: ScoreStatistics | null;
  quiz_id?: number;
  has_submitted_submissions?: boolean;
  is_quiz_assignment?: boolean;
  external_tool_tag_attributes?: { url?: string; new_tab?: boolean };
}

export interface AssignmentGroupRules {
  drop_lowest?: number;
  drop_highest?: number;
  never_drop?: number[];
}

export interface CanvasAssignmentGroup {
  id: number;
  name: string;
  position: number;
  group_weight: number;
  rules?: AssignmentGroupRules;
  assignments?: CanvasAssignment[];
}

export interface CanvasQuiz {
  id: number;
  title: string;
  html_url: string;
  description?: string | null;
  quiz_type: "practice_quiz" | "assignment" | "graded_survey" | "survey" | string;
  assignment_id?: number | null;
  published?: boolean;
  hide_results?: "always" | "until_after_last_attempt" | null;
  show_correct_answers?: boolean;
  show_correct_answers_at?: string | null;
  hide_correct_answers_at?: string | null;
  time_limit?: number | null;
  allowed_attempts: number;
  question_count: number;
  points_possible?: number | null;
  due_at?: string | null;
  unlock_at?: string | null;
  lock_at?: string | null;
  access_code?: string | null;
  has_access_code?: boolean;
  locked_for_user?: boolean;
  lock_explanation?: string;
  cant_go_back?: boolean;
  one_question_at_a_time?: boolean;
  ip_filter?: string | null;
  require_lockdown_browser?: boolean;
}

export interface QuizSubmission {
  id: number;
  quiz_id: number;
  user_id: number;
  submission_id?: number;
  attempt: number;
  started_at?: string;
  finished_at?: string;
  end_at?: string;
  time_spent?: number;
  attempts_left: number;
  score?: number | null;
  kept_score?: number | null;
  quiz_points_possible?: number | null;
  validation_token?: string;
  workflow_state: string;
  html_url?: string;
  result_url?: string;
}

export interface QuizQuestionAnswer {
  id: number;
  text: string;
  html?: string;
  weight?: number;
  comments?: string;
  comments_html?: string;
  right?: string;
  left?: string;
  blank_id?: string;
}

export interface QuizQuestion {
  id: number;
  quiz_id: number;
  position: number;
  question_name: string;
  question_type: string;
  question_text: string;
  points_possible: number;
  answers?: QuizQuestionAnswer[];
  answer?: unknown;
  correct?: boolean | "partial" | "defined" | string;
  points?: number | null;
  score?: number | null;
  correct_comments?: string;
  incorrect_comments?: string;
  neutral_comments?: string;
}

export interface CanvasDiscussionTopic {
  id: number;
  title: string;
  message?: string | null;
  html_url: string;
  posted_at?: string | null;
  last_reply_at?: string | null;
  author?: { id: number; display_name: string; avatar_image_url?: string };
  unread_count?: number;
  discussion_subentry_count?: number;
  read_state?: "read" | "unread" | string;
  pinned?: boolean;
  locked?: boolean;
  locked_for_user?: boolean;
  subscribed?: boolean;
  attachments?: CanvasFile[];
  is_announcement?: boolean;
  context_code?: string;
  assignment_id?: number | null;
}

export interface DiscussionEntry {
  id: number;
  user_id: number;
  parent_id?: number | null;
  created_at: string;
  updated_at?: string;
  message?: string;
  rating_sum?: number;
  replies?: DiscussionEntry[];
  read_state?: string;
}

export interface DiscussionParticipant {
  id: number;
  display_name: string;
  avatar_image_url?: string;
}

export interface DiscussionView {
  unread_entries: number[];
  participants: DiscussionParticipant[];
  view: DiscussionEntry[];
}

export interface CanvasFolder {
  id: number;
  name: string;
  full_name: string;
  parent_folder_id?: number | null;
  files_count: number;
  folders_count: number;
  locked?: boolean;
  locked_for_user?: boolean;
}

export interface CanvasFile {
  id: number;
  folder_id?: number;
  display_name: string;
  filename: string;
  "content-type"?: string;
  content_type?: string;
  url: string;
  size: number;
  created_at?: string;
  updated_at?: string;
  mime_class?: string;
  thumbnail_url?: string | null;
  locked_for_user?: boolean;
  /** True when this file comes from a linked external course website rather than Canvas. */
  is_external?: boolean;
}

export interface SiteCredentialSummary {
  host: string;
  username: string;
  updated_at: string;
}

export interface ExternalPageResponse {
  status: number;
  auth_required: boolean;
  realm: string | null;
  host: string;
  final_url: string;
  content_type: string;
  is_html: boolean;
  html: string;
}

export interface CanvasPage {
  page_id?: number;
  url: string;
  title: string;
  body?: string | null;
  created_at?: string;
  updated_at?: string;
  front_page?: boolean;
  published?: boolean;
  locked_for_user?: boolean;
  html_url?: string;
}

export interface CanvasUser {
  id: number;
  name: string;
  short_name?: string;
  sortable_name?: string;
  avatar_url?: string;
  email?: string;
  enrollments?: { type: string; role?: string }[];
}

export interface CanvasGroup {
  id: number;
  name: string;
  description?: string | null;
  members_count: number;
  course_id?: number;
}

export interface CanvasCalendarEvent {
  id: number | string;
  title: string;
  description?: string | null;
  start_at?: string | null;
  end_at?: string | null;
  location_name?: string | null;
  context_code?: string;
  context_name?: string;
  type?: "event" | "assignment" | string;
  html_url?: string;
  all_day?: boolean;
  assignment?: CanvasAssignment;
}

export interface ConversationParticipant {
  id: number;
  name: string;
  avatar_url?: string;
}

export interface ConversationMessage {
  id: number;
  created_at: string;
  body: string;
  author_id: number;
  attachments?: CanvasFile[];
}

export interface CanvasConversation {
  id: number;
  subject: string;
  workflow_state: "read" | "unread" | "archived" | string;
  last_message?: string;
  last_message_at?: string;
  message_count: number;
  starred: boolean;
  context_code?: string;
  context_name?: string;
  participants: ConversationParticipant[];
  messages?: ConversationMessage[];
}

export interface PlannerItem {
  context_type?: string;
  course_id?: number;
  plannable_id: number;
  plannable_type: string;
  plannable_date?: string;
  context_name?: string;
  html_url?: string;
  plannable: {
    id: number;
    title?: string;
    name?: string;
    due_at?: string;
    todo_date?: string;
    details?: string;
    points_possible?: number;
  };
  submissions?: {
    submitted?: boolean;
    excused?: boolean;
    graded?: boolean;
    late?: boolean;
    missing?: boolean;
  } | false;
  planner_override?: {
    id: number;
    marked_complete: boolean;
    dismissed: boolean;
  } | null;
}

export interface TodoItem {
  type: string;
  context_name?: string;
  course_id?: number;
  assignment?: CanvasAssignment;
  html_url?: string;
}

export interface RecipientOption {
  id: string;
  name: string;
  type: "user" | "context" | string;
  avatar_url?: string;
  common_courses?: Record<string, string[]>;
}
