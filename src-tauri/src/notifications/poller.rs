use crate::api::client::CanvasClient;
use crate::db::{
    AnnouncementSnapshot, AssignmentSnapshot, Database, InboxSnapshot, NotificationItem,
    NotificationSettings, SubmissionSnapshot,
};
use crate::error::AppError;
use chrono::{Local, NaiveTime, Utc};
use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter};
use tauri_plugin_notification::NotificationExt;

#[derive(Clone, Serialize)]
pub struct SyncStatusEvent {
    pub syncing: bool,
    pub last_sync_at: Option<String>,
    pub error: Option<String>,
}

pub fn is_within_quiet_hours(settings: &NotificationSettings, now_time: NaiveTime) -> bool {
    if !settings.quiet_hours_enabled {
        return false;
    }
    let Ok(start) = NaiveTime::parse_from_str(&settings.quiet_hours_start, "%H:%M") else {
        return false;
    };
    let Ok(end) = NaiveTime::parse_from_str(&settings.quiet_hours_end, "%H:%M") else {
        return false;
    };
    if start <= end {
        now_time >= start && now_time < end
    } else {
        // Overnight window (e.g., 23:00 -> 07:30)
        now_time >= start || now_time < end
    }
}

fn category_enabled(settings: &NotificationSettings, category: &str) -> bool {
    match category {
        "grades" => settings.categories.grades,
        "announcements" => settings.categories.announcements,
        "assignments" => settings.categories.assignments,
        "deadlines" => settings.categories.deadlines,
        "inbox" => settings.categories.inbox,
        "discussions" => settings.categories.discussions,
        _ => true,
    }
}

pub async fn run_poll_cycle(
    app: &AppHandle,
    db: &Arc<Database>,
    api: &Arc<CanvasClient>,
) -> Result<Vec<NotificationItem>, AppError> {
    let Some(account) = db.get_active_account()? else {
        return Ok(Vec::new());
    };
    let settings = db.get_settings()?;
    if !settings.enabled {
        return Ok(Vec::new());
    }

    let _ = app.emit(
        "sync:status",
        SyncStatusEvent {
            syncing: true,
            last_sync_at: db.get_last_sync_at(&account.id).unwrap_or(None),
            error: None,
        },
    );

    let result = execute_poll_for_account(app, db, api, &account.id, &settings).await;

    let last_sync = db.get_last_sync_at(&account.id).unwrap_or(None);
    match &result {
        Ok(_) => {
            let _ = app.emit(
                "sync:status",
                SyncStatusEvent {
                    syncing: false,
                    last_sync_at: last_sync,
                    error: None,
                },
            );
        }
        Err(e) => {
            let _ = app.emit(
                "sync:status",
                SyncStatusEvent {
                    syncing: false,
                    last_sync_at: last_sync,
                    error: Some(e.to_string()),
                },
            );
        }
    }

    result
}

async fn execute_poll_for_account(
    app: &AppHandle,
    db: &Arc<Database>,
    api: &Arc<CanvasClient>,
    account_id: &str,
    settings: &NotificationSettings,
) -> Result<Vec<NotificationItem>, AppError> {
    let seeded = db.is_seeded(account_id)?;

    // 1. Active courses
    let courses = api
        .get_all_pages_for_account(
            account_id,
            "/api/v1/courses",
            Some(vec![
                ("enrollment_state".into(), "active".into()),
                ("per_page".into(), "50".into()),
            ]),
            5,
        )
        .await?;

    let mut course_names: HashMap<i64, String> = HashMap::new();
    let mut active_course_ids: Vec<i64> = Vec::new();
    for c in &courses {
        if let Some(id) = c.get("id").and_then(|v| v.as_i64()) {
            let name = c
                .get("course_code")
                .or_else(|| c.get("name"))
                .and_then(|v| v.as_str())
                .unwrap_or("Course")
                .to_string();
            course_names.insert(id, name);
            active_course_ids.push(id);
        }
    }

    let mut all_new: Vec<NotificationItem> = Vec::new();

    // 2. Submissions / Grades / Assignments per course
    let mut submission_snaps = Vec::new();
    let mut assignment_snaps = Vec::new();
    for cid in &active_course_ids {
        let cname = course_names.get(cid).cloned().unwrap_or_else(|| format!("Course {cid}"));
        let sub_path = format!("/api/v1/courses/{cid}/students/submissions");
        if let Ok(subs) = api
            .get_all_pages_for_account(
                account_id,
                &sub_path,
                Some(vec![
                    ("student_ids[]".into(), "self".into()),
                    ("include[]".into(), "assignment".into()),
                    ("include[]".into(), "submission_comments".into()),
                    ("per_page".into(), "100".into()),
                ]),
                4,
            )
            .await
        {
            for s in subs {
                let Some(aid) = s.get("assignment_id").and_then(|v| v.as_i64()) else {
                    continue;
                };
                let assignment = s.get("assignment");
                let aname = assignment
                    .and_then(|a| a.get("name"))
                    .and_then(|v| v.as_str())
                    .unwrap_or("Assignment")
                    .to_string();
                let due_at = assignment
                    .and_then(|a| a.get("due_at"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string());
                let comment_count = s
                    .get("submission_comments")
                    .and_then(|v| v.as_array())
                    .map(|a| a.len() as i64)
                    .unwrap_or(0);

                submission_snaps.push(SubmissionSnapshot {
                    course_id: *cid,
                    assignment_id: aid,
                    assignment_name: aname.clone(),
                    course_name: cname.clone(),
                    score: s.get("score").and_then(|v| v.as_f64()),
                    grade: s.get("grade").and_then(|v| v.as_str()).map(|g| g.to_string()),
                    workflow_state: s
                        .get("workflow_state")
                        .and_then(|v| v.as_str())
                        .unwrap_or("unsubmitted")
                        .to_string(),
                    graded_at: s
                        .get("graded_at")
                        .and_then(|v| v.as_str())
                        .map(|g| g.to_string()),
                    comment_count,
                });

                assignment_snaps.push(AssignmentSnapshot {
                    course_id: *cid,
                    assignment_id: aid,
                    name: aname,
                    course_name: cname.clone(),
                    due_at,
                });
            }
        }
    }

    all_new.extend(db.diff_and_store_submissions(account_id, &submission_snaps, seeded)?);
    all_new.extend(db.diff_and_store_assignments(account_id, &assignment_snaps, seeded, Utc::now())?);

    // 3. Announcements across active courses
    if !active_course_ids.is_empty() {
        let mut ann_query: Vec<(String, String)> = active_course_ids
            .iter()
            .take(30)
            .map(|id| ("context_codes[]".into(), format!("course_{id}")))
            .collect();
        ann_query.push(("per_page".into(), "50".into()));
        ann_query.push(("active_only".into(), "true".into()));
        if let Ok(anns) = api
            .get_all_pages_for_account(account_id, "/api/v1/announcements", Some(ann_query), 2)
            .await
        {
            let ann_snaps: Vec<AnnouncementSnapshot> = anns
                .into_iter()
                .filter_map(|a| {
                    let topic_id = a.get("id")?.as_i64()?;
                    let ctx = a.get("context_code").and_then(|v| v.as_str()).unwrap_or("");
                    let course_id = ctx
                        .strip_prefix("course_")
                        .and_then(|s| s.parse::<i64>().ok())
                        .unwrap_or(0);
                    let cname = course_names
                        .get(&course_id)
                        .cloned()
                        .unwrap_or_else(|| "Course".into());
                    Some(AnnouncementSnapshot {
                        course_id,
                        topic_id,
                        title: a
                            .get("title")
                            .and_then(|v| v.as_str())
                            .unwrap_or("Announcement")
                            .to_string(),
                        course_name: cname,
                        posted_at: a
                            .get("posted_at")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string()),
                    })
                })
                .collect();
            all_new.extend(db.diff_and_store_announcements(account_id, &ann_snaps, seeded)?);
        }
    }

    // 4. Unread Inbox Conversations
    if let Ok(convs) = api
        .request_for_account(
            account_id,
            "GET",
            "/api/v1/conversations",
            Some(vec![("scope".into(), "unread".into()), ("per_page".into(), "30".into())]),
            None,
        )
        .await
    {
        if let Value::Array(arr) = convs {
            let inbox_snaps: Vec<InboxSnapshot> = arr
                .into_iter()
                .filter_map(|c| {
                    Some(InboxSnapshot {
                        conversation_id: c.get("id")?.as_i64()?,
                        subject: c
                            .get("subject")
                            .and_then(|v| v.as_str())
                            .unwrap_or("")
                            .to_string(),
                        last_message_at: c
                            .get("last_message_at")
                            .and_then(|v| v.as_str())
                            .map(|s| s.to_string()),
                        workflow_state: c
                            .get("workflow_state")
                            .and_then(|v| v.as_str())
                            .unwrap_or("read")
                            .to_string(),
                    })
                })
                .collect();
            all_new.extend(db.diff_and_store_inbox(account_id, &inbox_snaps, seeded)?);
        }
    }

    // Filter out disabled categories & muted courses
    let filtered: Vec<NotificationItem> = all_new
        .into_iter()
        .filter(|n| category_enabled(settings, &n.category))
        .filter(|n| {
            n.course_id
                .map(|cid| !settings.muted_course_ids.contains(&cid))
                .unwrap_or(true)
        })
        .collect();

    db.mark_seeded(account_id)?;

    if !filtered.is_empty() {
        db.insert_notifications(&filtered)?;
        let _ = app.emit("notif:new", &filtered);

        let quiet = is_within_quiet_hours(settings, Local::now().time());
        if !settings.paused && !quiet {
            for n in filtered.iter().take(5) {
                let _ = app
                    .notification()
                    .builder()
                    .title(&n.title)
                    .body(&n.body)
                    .show();
            }
            if filtered.len() > 5 {
                let _ = app
                    .notification()
                    .builder()
                    .title("Canvas Desktop")
                    .body(format!("{} more new Canvas updates", filtered.len() - 5))
                    .show();
            }
        }
    }

    Ok(filtered)
}

pub fn spawn_background_poller(app: AppHandle, db: Arc<Database>, api: Arc<CanvasClient>) {
    tauri::async_runtime::spawn(async move {
        // Initial short delay so UI renders first
        tokio::time::sleep(Duration::from_secs(6)).await;
        loop {
            let _ = run_poll_cycle(&app, &db, &api).await;
            let interval_mins = db
                .get_settings()
                .map(|s| s.poll_interval_minutes.clamp(1, 60))
                .unwrap_or(5);
            tokio::time::sleep(Duration::from_secs(interval_mins * 60)).await;
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn quiet_hours_handles_overnight_and_daytime_windows() {
        let mut s = NotificationSettings::default();
        s.quiet_hours_enabled = true;
        s.quiet_hours_start = "23:00".into();
        s.quiet_hours_end = "07:30".into();

        assert!(is_within_quiet_hours(&s, NaiveTime::from_hms_opt(23, 30, 0).unwrap()));
        assert!(is_within_quiet_hours(&s, NaiveTime::from_hms_opt(3, 0, 0).unwrap()));
        assert!(!is_within_quiet_hours(&s, NaiveTime::from_hms_opt(12, 0, 0).unwrap()));

        s.quiet_hours_start = "09:00".into();
        s.quiet_hours_end = "17:00".into();
        assert!(is_within_quiet_hours(&s, NaiveTime::from_hms_opt(10, 0, 0).unwrap()));
        assert!(!is_within_quiet_hours(&s, NaiveTime::from_hms_opt(18, 0, 0).unwrap()));
    }
}
