pub mod file_index;

use crate::error::AppError;
use chrono::{DateTime, Utc};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AccountRecord {
    pub id: String,
    pub base_url: String,
    pub user_id: i64,
    pub user_name: String,
    pub user_email: Option<String>,
    pub avatar_url: Option<String>,
    pub auth_mode: String, // "oauth_mobile" | "manual_token"
    pub platform: String,  // "android" | "ios" | "manual"
    pub is_active: bool,
    pub created_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotificationCategories {
    pub grades: bool,
    pub announcements: bool,
    pub assignments: bool,
    pub deadlines: bool,
    pub inbox: bool,
    pub discussions: bool,
}

impl Default for NotificationCategories {
    fn default() -> Self {
        Self {
            grades: true,
            announcements: true,
            assignments: true,
            deadlines: true,
            inbox: true,
            discussions: true,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotificationSettings {
    pub enabled: bool,
    pub paused: bool,
    pub poll_interval_minutes: u64,
    pub quiet_hours_enabled: bool,
    pub quiet_hours_start: String, // "22:00"
    pub quiet_hours_end: String,   // "08:00"
    pub minimize_to_tray: bool,
    pub categories: NotificationCategories,
    pub muted_course_ids: Vec<i64>,
}

impl Default for NotificationSettings {
    fn default() -> Self {
        Self {
            enabled: true,
            paused: false,
            poll_interval_minutes: 5,
            quiet_hours_enabled: false,
            quiet_hours_start: "23:00".to_string(),
            quiet_hours_end: "07:30".to_string(),
            minimize_to_tray: true,
            categories: NotificationCategories::default(),
            muted_course_ids: Vec::new(),
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NotificationItem {
    pub id: String,
    pub account_id: String,
    pub category: String,
    pub course_id: Option<i64>,
    pub title: String,
    pub body: String,
    pub deep_link: Option<String>,
    pub created_at: String,
    pub read: bool,
}

#[derive(Debug, Clone)]
pub struct SubmissionSnapshot {
    pub course_id: i64,
    pub assignment_id: i64,
    pub assignment_name: String,
    pub course_name: String,
    pub score: Option<f64>,
    pub grade: Option<String>,
    pub workflow_state: String,
    pub graded_at: Option<String>,
    pub comment_count: i64,
}

#[derive(Debug, Clone)]
pub struct AnnouncementSnapshot {
    pub course_id: i64,
    pub topic_id: i64,
    pub title: String,
    pub course_name: String,
    pub posted_at: Option<String>,
}

#[derive(Debug, Clone)]
pub struct AssignmentSnapshot {
    pub course_id: i64,
    pub assignment_id: i64,
    pub name: String,
    pub course_name: String,
    pub due_at: Option<String>,
}

#[derive(Debug, Clone)]
pub struct InboxSnapshot {
    pub conversation_id: i64,
    pub subject: String,
    pub last_message_at: Option<String>,
    pub workflow_state: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SiteCredentialSummary {
    pub host: String,
    pub username: String,
    pub updated_at: String,
}

#[derive(Debug, Clone)]
pub struct SiteCredential {
    pub host: String,
    pub username: String,
    pub password: String,
    pub updated_at: String,
}

pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    pub fn open(path: &Path) -> Result<Self, AppError> {
        let conn = Connection::open(path)?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.init_schema()?;
        Ok(db)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> Result<Self, AppError> {
        let conn = Connection::open_in_memory()?;
        let db = Self {
            conn: Mutex::new(conn),
        };
        db.init_schema()?;
        Ok(db)
    }

    fn init_schema(&self) -> Result<(), AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA busy_timeout = 5000;
            CREATE TABLE IF NOT EXISTS accounts (
                id TEXT PRIMARY KEY,
                base_url TEXT NOT NULL,
                user_id INTEGER NOT NULL,
                user_name TEXT NOT NULL,
                user_email TEXT,
                avatar_url TEXT,
                auth_mode TEXT NOT NULL,
                platform TEXT NOT NULL,
                is_active INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS submission_snapshots (
                account_id TEXT NOT NULL,
                course_id INTEGER NOT NULL,
                assignment_id INTEGER NOT NULL,
                assignment_name TEXT NOT NULL,
                course_name TEXT NOT NULL,
                score REAL,
                grade TEXT,
                workflow_state TEXT NOT NULL,
                graded_at TEXT,
                comment_count INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (account_id, course_id, assignment_id)
            );
            CREATE TABLE IF NOT EXISTS announcement_snapshots (
                account_id TEXT NOT NULL,
                course_id INTEGER NOT NULL,
                topic_id INTEGER NOT NULL,
                title TEXT NOT NULL,
                posted_at TEXT,
                PRIMARY KEY (account_id, topic_id)
            );
            CREATE TABLE IF NOT EXISTS assignment_snapshots (
                account_id TEXT NOT NULL,
                course_id INTEGER NOT NULL,
                assignment_id INTEGER NOT NULL,
                name TEXT NOT NULL,
                due_at TEXT,
                notified_24h INTEGER NOT NULL DEFAULT 0,
                notified_1h INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (account_id, course_id, assignment_id)
            );
            CREATE TABLE IF NOT EXISTS inbox_snapshots (
                account_id TEXT NOT NULL,
                conversation_id INTEGER NOT NULL,
                last_message_at TEXT,
                workflow_state TEXT NOT NULL,
                PRIMARY KEY (account_id, conversation_id)
            );
            CREATE TABLE IF NOT EXISTS sync_meta (
                account_id TEXT PRIMARY KEY,
                seeded INTEGER NOT NULL DEFAULT 0,
                last_sync_at TEXT
            );
            CREATE TABLE IF NOT EXISTS notifications (
                id TEXT PRIMARY KEY,
                account_id TEXT NOT NULL,
                category TEXT NOT NULL,
                course_id INTEGER,
                title TEXT NOT NULL,
                body TEXT NOT NULL,
                deep_link TEXT,
                created_at TEXT NOT NULL,
                read INTEGER NOT NULL DEFAULT 0
            );
            CREATE INDEX IF NOT EXISTS idx_notif_account_created ON notifications (account_id, created_at DESC);
            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );
            CREATE TABLE IF NOT EXISTS site_credentials (
                host TEXT PRIMARY KEY,
                username TEXT NOT NULL,
                password TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            ",
        )?;
        conn.execute_batch(file_index::SCHEMA)?;
        Ok(())
    }

    // ---------------- Accounts ----------------

    pub fn upsert_account(&self, account: &AccountRecord, set_active: bool) -> Result<(), AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        if set_active {
            conn.execute("UPDATE accounts SET is_active = 0", [])?;
        }
        conn.execute(
            "INSERT INTO accounts (id, base_url, user_id, user_name, user_email, avatar_url, auth_mode, platform, is_active, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(id) DO UPDATE SET
               base_url = excluded.base_url,
               user_id = excluded.user_id,
               user_name = excluded.user_name,
               user_email = excluded.user_email,
               avatar_url = excluded.avatar_url,
               auth_mode = excluded.auth_mode,
               platform = excluded.platform,
               is_active = excluded.is_active",
            params![
                account.id,
                account.base_url,
                account.user_id,
                account.user_name,
                account.user_email,
                account.avatar_url,
                account.auth_mode,
                account.platform,
                if set_active || account.is_active { 1 } else { 0 },
                account.created_at,
            ],
        )?;
        Ok(())
    }

    pub fn list_accounts(&self) -> Result<Vec<AccountRecord>, AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        let mut stmt = conn.prepare(
            "SELECT id, base_url, user_id, user_name, user_email, avatar_url, auth_mode, platform, is_active, created_at
             FROM accounts ORDER BY is_active DESC, created_at DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(AccountRecord {
                id: row.get(0)?,
                base_url: row.get(1)?,
                user_id: row.get(2)?,
                user_name: row.get(3)?,
                user_email: row.get(4)?,
                avatar_url: row.get(5)?,
                auth_mode: row.get(6)?,
                platform: row.get(7)?,
                is_active: row.get::<_, i64>(8)? != 0,
                created_at: row.get(9)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn get_active_account(&self) -> Result<Option<AccountRecord>, AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        let acc = conn
            .query_row(
                "SELECT id, base_url, user_id, user_name, user_email, avatar_url, auth_mode, platform, is_active, created_at
                 FROM accounts WHERE is_active = 1 LIMIT 1",
                [],
                |row| {
                    Ok(AccountRecord {
                        id: row.get(0)?,
                        base_url: row.get(1)?,
                        user_id: row.get(2)?,
                        user_name: row.get(3)?,
                        user_email: row.get(4)?,
                        avatar_url: row.get(5)?,
                        auth_mode: row.get(6)?,
                        platform: row.get(7)?,
                        is_active: true,
                        created_at: row.get(9)?,
                    })
                },
            )
            .optional()?;
        Ok(acc)
    }

    pub fn set_active_account(&self, account_id: &str) -> Result<(), AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        conn.execute("UPDATE accounts SET is_active = 0", [])?;
        conn.execute(
            "UPDATE accounts SET is_active = 1 WHERE id = ?1",
            params![account_id],
        )?;
        Ok(())
    }

    pub fn delete_account(&self, account_id: &str) -> Result<(), AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        conn.execute("DELETE FROM accounts WHERE id = ?1", params![account_id])?;
        conn.execute("DELETE FROM submission_snapshots WHERE account_id = ?1", params![account_id])?;
        conn.execute("DELETE FROM announcement_snapshots WHERE account_id = ?1", params![account_id])?;
        conn.execute("DELETE FROM assignment_snapshots WHERE account_id = ?1", params![account_id])?;
        conn.execute("DELETE FROM inbox_snapshots WHERE account_id = ?1", params![account_id])?;
        conn.execute("DELETE FROM sync_meta WHERE account_id = ?1", params![account_id])?;
        file_index::delete_account_files(&conn, account_id)?;
        // Promote another account if none active
        let has_active: i64 = conn.query_row(
            "SELECT COUNT(*) FROM accounts WHERE is_active = 1",
            [],
            |r| r.get(0),
        )?;
        if has_active == 0 {
            conn.execute(
                "UPDATE accounts SET is_active = 1 WHERE id = (SELECT id FROM accounts LIMIT 1)",
                [],
            )?;
        }
        Ok(())
    }

    // ---------------- Settings ----------------

    pub fn get_settings(&self) -> Result<NotificationSettings, AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        let raw: Option<String> = conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'notification_settings'",
                [],
                |r| r.get(0),
            )
            .optional()?;
        match raw {
            Some(s) => Ok(serde_json::from_str(&s).unwrap_or_default()),
            None => Ok(NotificationSettings::default()),
        }
    }

    pub fn save_settings(&self, settings: &NotificationSettings) -> Result<(), AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        let json = serde_json::to_string(settings)?;
        conn.execute(
            "INSERT INTO settings (key, value) VALUES ('notification_settings', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![json],
        )?;
        Ok(())
    }

    // ---------------- Sync Metadata ----------------

    pub fn is_seeded(&self, account_id: &str) -> Result<bool, AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        let val: Option<i64> = conn
            .query_row(
                "SELECT seeded FROM sync_meta WHERE account_id = ?1",
                params![account_id],
                |r| r.get(0),
            )
            .optional()?;
        Ok(val.unwrap_or(0) != 0)
    }

    pub fn mark_seeded(&self, account_id: &str) -> Result<(), AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "INSERT INTO sync_meta (account_id, seeded, last_sync_at) VALUES (?1, 1, ?2)
             ON CONFLICT(account_id) DO UPDATE SET seeded = 1, last_sync_at = excluded.last_sync_at",
            params![account_id, now],
        )?;
        Ok(())
    }

    pub fn get_last_sync_at(&self, account_id: &str) -> Result<Option<String>, AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        let val: Option<Option<String>> = conn
            .query_row(
                "SELECT last_sync_at FROM sync_meta WHERE account_id = ?1",
                params![account_id],
                |r| r.get(0),
            )
            .optional()?;
        Ok(val.flatten())
    }

    // ---------------- Snapshot Diffing ----------------

    pub fn diff_and_store_submissions(
        &self,
        account_id: &str,
        items: &[SubmissionSnapshot],
        seeded: bool,
    ) -> Result<Vec<NotificationItem>, AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        let mut notifications = Vec::new();
        let now = Utc::now().to_rfc3339();

        for item in items {
            let prev: Option<(Option<f64>, Option<String>, String, Option<String>, i64)> = conn
                .query_row(
                    "SELECT score, grade, workflow_state, graded_at, comment_count
                     FROM submission_snapshots
                     WHERE account_id = ?1 AND course_id = ?2 AND assignment_id = ?3",
                    params![account_id, item.course_id, item.assignment_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
                )
                .optional()?;

            if seeded {
                if let Some((old_score, old_grade, _old_state, old_graded_at, old_comments)) = prev {
                    let score_changed = old_score != item.score && item.score.is_some();
                    let grade_changed = old_grade != item.grade && item.grade.is_some();
                    let newly_graded = old_graded_at != item.graded_at && item.graded_at.is_some();
                    let comment_added = item.comment_count > old_comments;

                    if score_changed || grade_changed || newly_graded {
                        let grade_display = item
                            .grade
                            .clone()
                            .or_else(|| item.score.map(|s| format!("{s}")))
                            .unwrap_or_else(|| "Updated".into());
                        let body = match item.score {
                            // "85 (score: 85)" says the same thing twice
                            Some(s) if grade_display.parse() != Ok(s) => {
                                format!("{} — {} (score: {})", item.assignment_name, grade_display, s)
                            }
                            _ => format!("{} — {}", item.assignment_name, grade_display),
                        };
                        notifications.push(NotificationItem {
                            id: Uuid::new_v4().to_string(),
                            account_id: account_id.to_string(),
                            category: "grades".to_string(),
                            course_id: Some(item.course_id),
                            title: format!("Grade Updated: {}", item.course_name),
                            body,
                            deep_link: Some(format!("/courses/{}/assignments/{}", item.course_id, item.assignment_id)),
                            created_at: now.clone(),
                            read: false,
                        });
                    } else if comment_added {
                        notifications.push(NotificationItem {
                            id: Uuid::new_v4().to_string(),
                            account_id: account_id.to_string(),
                            category: "grades".to_string(),
                            course_id: Some(item.course_id),
                            title: format!("New Feedback: {}", item.course_name),
                            body: format!("New submission comment on {}", item.assignment_name),
                            deep_link: Some(format!("/courses/{}/assignments/{}", item.course_id, item.assignment_id)),
                            created_at: now.clone(),
                            read: false,
                        });
                    }
                } else if item.workflow_state == "graded" || item.graded_at.is_some() {
                    let grade_display = item
                        .grade
                        .clone()
                        .or_else(|| item.score.map(|s| format!("{s}")))
                        .unwrap_or_else(|| "Graded".into());
                    notifications.push(NotificationItem {
                        id: Uuid::new_v4().to_string(),
                        account_id: account_id.to_string(),
                        category: "grades".to_string(),
                        course_id: Some(item.course_id),
                        title: format!("New Grade: {}", item.course_name),
                        body: format!("{} — {}", item.assignment_name, grade_display),
                        deep_link: Some(format!("/courses/{}/assignments/{}", item.course_id, item.assignment_id)),
                        created_at: now.clone(),
                        read: false,
                    });
                }
            }

            conn.execute(
                "INSERT INTO submission_snapshots (account_id, course_id, assignment_id, assignment_name, course_name, score, grade, workflow_state, graded_at, comment_count)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
                 ON CONFLICT(account_id, course_id, assignment_id) DO UPDATE SET
                   assignment_name = excluded.assignment_name,
                   course_name = excluded.course_name,
                   score = excluded.score,
                   grade = excluded.grade,
                   workflow_state = excluded.workflow_state,
                   graded_at = excluded.graded_at,
                   comment_count = excluded.comment_count",
                params![
                    account_id,
                    item.course_id,
                    item.assignment_id,
                    item.assignment_name,
                    item.course_name,
                    item.score,
                    item.grade,
                    item.workflow_state,
                    item.graded_at,
                    item.comment_count,
                ],
            )?;
        }

        Ok(notifications)
    }

    pub fn diff_and_store_announcements(
        &self,
        account_id: &str,
        items: &[AnnouncementSnapshot],
        seeded: bool,
    ) -> Result<Vec<NotificationItem>, AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        let mut notifications = Vec::new();
        let now = Utc::now().to_rfc3339();

        for item in items {
            let exists: Option<i64> = conn
                .query_row(
                    "SELECT 1 FROM announcement_snapshots WHERE account_id = ?1 AND topic_id = ?2",
                    params![account_id, item.topic_id],
                    |r| r.get(0),
                )
                .optional()?;

            if seeded && exists.is_none() {
                notifications.push(NotificationItem {
                    id: Uuid::new_v4().to_string(),
                    account_id: account_id.to_string(),
                    category: "announcements".to_string(),
                    course_id: Some(item.course_id),
                    title: format!("Announcement: {}", item.course_name),
                    body: item.title.clone(),
                    deep_link: Some(format!("/courses/{}/announcements", item.course_id)),
                    created_at: now.clone(),
                    read: false,
                });
            }

            conn.execute(
                "INSERT INTO announcement_snapshots (account_id, course_id, topic_id, title, posted_at)
                 VALUES (?1, ?2, ?3, ?4, ?5)
                 ON CONFLICT(account_id, topic_id) DO UPDATE SET
                   title = excluded.title,
                   posted_at = excluded.posted_at",
                params![account_id, item.course_id, item.topic_id, item.title, item.posted_at],
            )?;
        }

        Ok(notifications)
    }

    pub fn diff_and_store_assignments(
        &self,
        account_id: &str,
        items: &[AssignmentSnapshot],
        seeded: bool,
        now_utc: DateTime<Utc>,
    ) -> Result<Vec<NotificationItem>, AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        let mut notifications = Vec::new();
        let now_str = now_utc.to_rfc3339();

        for item in items {
            let prev: Option<(Option<String>, i64, i64)> = conn
                .query_row(
                    "SELECT due_at, notified_24h, notified_1h
                     FROM assignment_snapshots
                     WHERE account_id = ?1 AND course_id = ?2 AND assignment_id = ?3",
                    params![account_id, item.course_id, item.assignment_id],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()?;

            let (mut n24, mut n1) = match &prev {
                Some((old_due, old_24, old_1)) => {
                    if *old_due != item.due_at {
                        (0, 0)
                    } else {
                        (*old_24, *old_1)
                    }
                }
                None => {
                    if seeded {
                        notifications.push(NotificationItem {
                            id: Uuid::new_v4().to_string(),
                            account_id: account_id.to_string(),
                            category: "assignments".to_string(),
                            course_id: Some(item.course_id),
                            title: format!("New Assignment: {}", item.course_name),
                            body: item.name.clone(),
                            deep_link: Some(format!("/courses/{}/assignments/{}", item.course_id, item.assignment_id)),
                            created_at: now_str.clone(),
                            read: false,
                        });
                    }
                    (0, 0)
                }
            };

            if let Some(due_str) = &item.due_at {
                if let Ok(due_dt) = DateTime::parse_from_rfc3339(due_str) {
                    let due_utc = due_dt.with_timezone(&Utc);
                    let secs_left = (due_utc - now_utc).num_seconds();
                    if secs_left > 0 && secs_left <= 3600 && n1 == 0 {
                        if seeded {
                            notifications.push(NotificationItem {
                                id: Uuid::new_v4().to_string(),
                                account_id: account_id.to_string(),
                                category: "deadlines".to_string(),
                                course_id: Some(item.course_id),
                                title: format!("Due in < 1 hour: {}", item.course_name),
                                body: item.name.clone(),
                                deep_link: Some(format!("/courses/{}/assignments/{}", item.course_id, item.assignment_id)),
                                created_at: now_str.clone(),
                                read: false,
                            });
                        }
                        n1 = 1;
                        n24 = 1;
                    } else if secs_left > 3600 && secs_left <= 86400 && n24 == 0 {
                        if seeded {
                            notifications.push(NotificationItem {
                                id: Uuid::new_v4().to_string(),
                                account_id: account_id.to_string(),
                                category: "deadlines".to_string(),
                                course_id: Some(item.course_id),
                                title: format!("Due in 24 hours: {}", item.course_name),
                                body: item.name.clone(),
                                deep_link: Some(format!("/courses/{}/assignments/{}", item.course_id, item.assignment_id)),
                                created_at: now_str.clone(),
                                read: false,
                            });
                        }
                        n24 = 1;
                    }
                }
            }

            conn.execute(
                "INSERT INTO assignment_snapshots (account_id, course_id, assignment_id, name, due_at, notified_24h, notified_1h)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
                 ON CONFLICT(account_id, course_id, assignment_id) DO UPDATE SET
                   name = excluded.name,
                   due_at = excluded.due_at,
                   notified_24h = excluded.notified_24h,
                   notified_1h = excluded.notified_1h",
                params![account_id, item.course_id, item.assignment_id, item.name, item.due_at, n24, n1],
            )?;
        }

        Ok(notifications)
    }

    pub fn diff_and_store_inbox(
        &self,
        account_id: &str,
        items: &[InboxSnapshot],
        seeded: bool,
    ) -> Result<Vec<NotificationItem>, AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        let mut notifications = Vec::new();
        let now = Utc::now().to_rfc3339();

        for item in items {
            let prev: Option<(Option<String>, String)> = conn
                .query_row(
                    "SELECT last_message_at, workflow_state
                     FROM inbox_snapshots WHERE account_id = ?1 AND conversation_id = ?2",
                    params![account_id, item.conversation_id],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .optional()?;

            if seeded && item.workflow_state == "unread" {
                let is_new = match prev {
                    None => true,
                    Some((old_ts, _)) => old_ts != item.last_message_at,
                };
                if is_new {
                    notifications.push(NotificationItem {
                        id: Uuid::new_v4().to_string(),
                        account_id: account_id.to_string(),
                        category: "inbox".to_string(),
                        course_id: None,
                        title: "New Canvas Message".to_string(),
                        body: if item.subject.is_empty() {
                            "You have a new unread message".into()
                        } else {
                            item.subject.clone()
                        },
                        deep_link: Some("/inbox".to_string()),
                        created_at: now.clone(),
                        read: false,
                    });
                }
            }

            conn.execute(
                "INSERT INTO inbox_snapshots (account_id, conversation_id, last_message_at, workflow_state)
                 VALUES (?1, ?2, ?3, ?4)
                 ON CONFLICT(account_id, conversation_id) DO UPDATE SET
                   last_message_at = excluded.last_message_at,
                   workflow_state = excluded.workflow_state",
                params![account_id, item.conversation_id, item.last_message_at, item.workflow_state],
            )?;
        }

        Ok(notifications)
    }

    // ---------------- Notifications CRUD ----------------

    pub fn insert_notifications(&self, items: &[NotificationItem]) -> Result<(), AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        for n in items {
            conn.execute(
                "INSERT OR IGNORE INTO notifications (id, account_id, category, course_id, title, body, deep_link, created_at, read)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    n.id,
                    n.account_id,
                    n.category,
                    n.course_id,
                    n.title,
                    n.body,
                    n.deep_link,
                    n.created_at,
                    if n.read { 1 } else { 0 },
                ],
            )?;
        }
        Ok(())
    }

    pub fn get_notifications(&self, account_id: &str, limit: usize) -> Result<Vec<NotificationItem>, AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        let mut stmt = conn.prepare(
            "SELECT id, account_id, category, course_id, title, body, deep_link, created_at, read
             FROM notifications WHERE account_id = ?1 ORDER BY created_at DESC LIMIT ?2",
        )?;
        let rows = stmt.query_map(params![account_id, limit as i64], |r| {
            Ok(NotificationItem {
                id: r.get(0)?,
                account_id: r.get(1)?,
                category: r.get(2)?,
                course_id: r.get(3)?,
                title: r.get(4)?,
                body: r.get(5)?,
                deep_link: r.get(6)?,
                created_at: r.get(7)?,
                read: r.get::<_, i64>(8)? != 0,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn mark_notification_read(&self, id: &str) -> Result<(), AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        conn.execute("UPDATE notifications SET read = 1 WHERE id = ?1", params![id])?;
        Ok(())
    }

    pub fn mark_all_notifications_read(&self, account_id: &str) -> Result<(), AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        conn.execute(
            "UPDATE notifications SET read = 1 WHERE account_id = ?1",
            params![account_id],
        )?;
        Ok(())
    }

    pub fn clear_notifications(&self, account_id: &str) -> Result<(), AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        conn.execute("DELETE FROM notifications WHERE account_id = ?1", params![account_id])?;
        Ok(())
    }

    // ---------------- External Site Credentials ----------------

    pub fn upsert_site_credential(
        &self,
        host: &str,
        username: &str,
        password: &str,
    ) -> Result<SiteCredentialSummary, AppError> {
        let normalized_host = host.trim().to_ascii_lowercase();
        let updated_at = Utc::now().to_rfc3339();
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        conn.execute(
            "INSERT INTO site_credentials (host, username, password, updated_at)
             VALUES (?1, ?2, ?3, ?4)
             ON CONFLICT(host) DO UPDATE SET
               username = excluded.username,
               password = excluded.password,
               updated_at = excluded.updated_at",
            params![normalized_host, username.trim(), password, updated_at],
        )?;
        Ok(SiteCredentialSummary {
            host: normalized_host,
            username: username.trim().to_string(),
            updated_at,
        })
    }

    pub fn get_site_credential(&self, host: &str) -> Result<Option<SiteCredential>, AppError> {
        let normalized_host = host.trim().to_ascii_lowercase();
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        let mut stmt = conn.prepare(
            "SELECT host, username, password, updated_at FROM site_credentials WHERE host = ?1",
        )?;
        let row = stmt
            .query_row(params![normalized_host], |r| {
                Ok(SiteCredential {
                    host: r.get(0)?,
                    username: r.get(1)?,
                    password: r.get(2)?,
                    updated_at: r.get(3)?,
                })
            })
            .optional()?;
        Ok(row)
    }

    pub fn list_site_credentials(&self) -> Result<Vec<SiteCredentialSummary>, AppError> {
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        let mut stmt = conn.prepare(
            "SELECT host, username, updated_at FROM site_credentials ORDER BY host ASC",
        )?;
        let rows = stmt.query_map([], |r| {
            Ok(SiteCredentialSummary {
                host: r.get(0)?,
                username: r.get(1)?,
                updated_at: r.get(2)?,
            })
        })?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn delete_site_credential(&self, host: &str) -> Result<(), AppError> {
        let normalized_host = host.trim().to_ascii_lowercase();
        let conn = self
            .conn
            .lock()
            .map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        conn.execute(
            "DELETE FROM site_credentials WHERE host = ?1",
            params![normalized_host],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::Duration;

    #[test]
    fn seed_run_suppresses_notifications_then_diffs_grade_changes() {
        let db = Database::open_in_memory().unwrap();
        let initial = vec![SubmissionSnapshot {
            course_id: 101,
            assignment_id: 201,
            assignment_name: "Lab 1".into(),
            course_name: "CS 101".into(),
            score: Some(80.0),
            grade: Some("B".into()),
            workflow_state: "graded".into(),
            graded_at: Some("2026-01-01T00:00:00Z".into()),
            comment_count: 1,
        }];

        // First sync (seeded = false) should produce zero notifications
        let n1 = db.diff_and_store_submissions("acc1", &initial, false).unwrap();
        assert!(n1.is_empty());

        // Same state after seeded = true -> zero notifications
        let n2 = db.diff_and_store_submissions("acc1", &initial, true).unwrap();
        assert!(n2.is_empty());

        // Score change -> emits grade notification
        let updated = vec![SubmissionSnapshot {
            score: Some(95.0),
            grade: Some("A".into()),
            graded_at: Some("2026-01-02T00:00:00Z".into()),
            ..initial[0].clone()
        }];
        let n3 = db.diff_and_store_submissions("acc1", &updated, true).unwrap();
        assert_eq!(n3.len(), 1);
        assert_eq!(n3[0].category, "grades");
        assert_eq!(n3[0].body, "Lab 1 — A (score: 95)");

        // New comment only -> emits feedback notification
        let commented = vec![SubmissionSnapshot {
            comment_count: 2,
            ..updated[0].clone()
        }];
        let n4 = db.diff_and_store_submissions("acc1", &commented, true).unwrap();
        assert_eq!(n4.len(), 1);
        assert!(n4[0].title.contains("Feedback"));
    }

    #[test]
    fn announcement_diff_only_notifies_once() {
        let db = Database::open_in_memory().unwrap();
        let ann = vec![AnnouncementSnapshot {
            course_id: 1,
            topic_id: 99,
            title: "Exam Room Changed".into(),
            course_name: "MATH 201".into(),
            posted_at: Some("2026-02-01T10:00:00Z".into()),
        }];
        assert!(db.diff_and_store_announcements("acc1", &ann, false).unwrap().is_empty());
        assert!(db.diff_and_store_announcements("acc1", &ann, true).unwrap().is_empty());

        let ann2 = vec![AnnouncementSnapshot {
            course_id: 1,
            topic_id: 100,
            title: "Practice Set Posted".into(),
            course_name: "MATH 201".into(),
            posted_at: Some("2026-02-02T10:00:00Z".into()),
        }];
        let res = db.diff_and_store_announcements("acc1", &ann2, true).unwrap();
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].category, "announcements");
        assert_eq!(res[0].body, "Practice Set Posted");
        assert!(db.diff_and_store_announcements("acc1", &ann2, true).unwrap().is_empty());
    }

    #[test]
    fn deadline_reminders_fire_once_per_threshold() {
        let db = Database::open_in_memory().unwrap();
        let now = Utc::now();
        let due_20h = (now + Duration::hours(20)).to_rfc3339();
        let due_40m = (now + Duration::minutes(40)).to_rfc3339();

        // Seed existing assignment due in 20h silently
        let a_seed = vec![AssignmentSnapshot {
            course_id: 5,
            assignment_id: 55,
            name: "HW 3".into(),
            course_name: "PHYS 101".into(),
            due_at: Some(due_20h.clone()),
        }];
        assert!(db.diff_and_store_assignments("acc1", &a_seed, false, now).unwrap().is_empty());

        // New assignment due in 20h when seeded -> new assignment + 24h reminder
        let a_new = vec![AssignmentSnapshot {
            course_id: 5,
            assignment_id: 56,
            name: "HW 4".into(),
            course_name: "PHYS 101".into(),
            due_at: Some(due_20h.clone()),
        }];
        let r1 = db.diff_and_store_assignments("acc1", &a_new, true, now).unwrap();
        assert_eq!(r1.len(), 2);
        assert!(r1.iter().any(|n| n.category == "assignments"));
        assert!(r1.iter().any(|n| n.category == "deadlines" && n.title.contains("24 hours")));

        // Repeating check does not duplicate
        let r2 = db.diff_and_store_assignments("acc1", &a_new, true, now).unwrap();
        assert!(r2.is_empty());

        // Advance time near deadline (40m left) -> fires <1h reminder once
        let a_soon = vec![AssignmentSnapshot {
            course_id: 5,
            assignment_id: 56,
            name: "HW 4".into(),
            course_name: "PHYS 101".into(),
            due_at: Some(due_40m),
        }];
        let r3 = db.diff_and_store_assignments("acc1", &a_soon, true, now).unwrap();
        assert_eq!(r3.len(), 1);
        assert!(r3[0].title.contains("< 1 hour"));
    }

    #[test]
    fn inbox_diff_detects_new_unread_messages() {
        let db = Database::open_in_memory().unwrap();
        let msgs = vec![InboxSnapshot {
            conversation_id: 7,
            subject: "Office Hours".into(),
            last_message_at: Some("2026-03-01T12:00:00Z".into()),
            workflow_state: "unread".into(),
        }];
        assert!(db.diff_and_store_inbox("acc1", &msgs, false).unwrap().is_empty());
        assert!(db.diff_and_store_inbox("acc1", &msgs, true).unwrap().is_empty());

        let updated = vec![InboxSnapshot {
            last_message_at: Some("2026-03-02T12:00:00Z".into()),
            ..msgs[0].clone()
        }];
        let res = db.diff_and_store_inbox("acc1", &updated, true).unwrap();
        assert_eq!(res.len(), 1);
        assert_eq!(res[0].category, "inbox");
    }

    #[test]
    fn site_credentials_crud_normalizes_host() {
        let db = Database::open_in_memory().unwrap();
        let saved = db
            .upsert_site_credential("Course.CSE.UST.HK", "alice", "secret123")
            .unwrap();
        assert_eq!(saved.host, "course.cse.ust.hk");
        assert_eq!(saved.username, "alice");

        let fetched = db.get_site_credential("course.cse.ust.hk").unwrap().unwrap();
        assert_eq!(fetched.username, "alice");
        assert_eq!(fetched.password, "secret123");

        let list = db.list_site_credentials().unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].host, "course.cse.ust.hk");

        db.delete_site_credential("COURSE.CSE.UST.HK").unwrap();
        assert!(db.get_site_credential("course.cse.ust.hk").unwrap().is_none());
    }

    #[test]
    fn clear_notifications_only_affects_target_account() {
        let db = Database::open_in_memory().unwrap();
        let a1 = vec![AnnouncementSnapshot {
            course_id: 1,
            topic_id: 10,
            title: "Acc1 Notice".into(),
            course_name: "CS 101".into(),
            posted_at: Some("2026-04-01T10:00:00Z".into()),
        }];
        let a2 = vec![AnnouncementSnapshot {
            course_id: 1,
            topic_id: 10,
            title: "Acc2 Notice".into(),
            course_name: "CS 101".into(),
            posted_at: Some("2026-04-01T10:00:00Z".into()),
        }];
        let n1 = db.diff_and_store_announcements("acc1", &a1, true).unwrap();
        let n2 = db.diff_and_store_announcements("acc2", &a2, true).unwrap();
        db.insert_notifications(&n1).unwrap();
        db.insert_notifications(&n2).unwrap();
        assert_eq!(db.get_notifications("acc1", 50).unwrap().len(), 1);
        assert_eq!(db.get_notifications("acc2", 50).unwrap().len(), 1);

        db.clear_notifications("acc1").unwrap();
        assert!(db.get_notifications("acc1", 50).unwrap().is_empty());
        assert_eq!(db.get_notifications("acc2", 50).unwrap().len(), 1);
    }
}
