//! Full-text index of the pages inside course files (PDF pages, PowerPoint slides).
//!
//! The webview extracts the text; this stores it and answers searches.

use super::Database;
use crate::error::AppError;
use chrono::Utc;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::Value;

const MAX_HITS: usize = 300;

/// Marks around matched words in a snippet; the UI turns them into highlights.
const MARK_START: &str = "\u{1}";
const MARK_END: &str = "\u{2}";

pub(super) const SCHEMA: &str = "
    CREATE TABLE IF NOT EXISTS indexed_files (
        id INTEGER PRIMARY KEY,
        account_id TEXT NOT NULL,
        course_id INTEGER NOT NULL,
        file_key TEXT NOT NULL,
        version TEXT NOT NULL,
        page_count INTEGER NOT NULL,
        text_pages INTEGER NOT NULL,
        file_json TEXT NOT NULL,
        indexed_at TEXT NOT NULL,
        UNIQUE (account_id, course_id, file_key)
    );
    CREATE VIRTUAL TABLE IF NOT EXISTS file_pages USING fts5(
        text, file_id UNINDEXED, page UNINDEXED,
        tokenize = 'porter unicode61 remove_diacritics 2'
    );
";

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileToIndex {
    pub key: String,
    /// Changes when the file does, so unchanged files are not read again.
    pub version: String,
    /// The Canvas or course website file, given back with each hit so it can be opened.
    pub file: Value,
    /// Text of each page, in order.
    pub pages: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IndexedFile {
    pub key: String,
    pub version: String,
    pub page_count: i64,
    /// Pages that contain any text; 0 for scans and image-only decks.
    pub text_pages: i64,
    pub file: Value,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FilePageHit {
    pub key: String,
    pub file: Value,
    /// 0-based.
    pub page: i64,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileSearchResult {
    /// False when the phrase appears nowhere and these pages only contain all of its words.
    pub exact: bool,
    /// More pages match than were returned.
    pub truncated: bool,
    pub hits: Vec<FilePageHit>,
}

/// Splits a query into words, so nothing the user types is read as FTS5 syntax.
fn query_words(query: &str) -> Vec<String> {
    query
        .split(|c: char| !c.is_alphanumeric())
        .filter(|w| !w.is_empty())
        .map(str::to_string)
        .collect()
}

fn delete_file(conn: &Connection, account_id: &str, course_id: i64, key: &str) -> Result<(), AppError> {
    let id: Option<i64> = conn
        .query_row(
            "SELECT id FROM indexed_files WHERE account_id = ?1 AND course_id = ?2 AND file_key = ?3",
            params![account_id, course_id, key],
            |r| r.get(0),
        )
        .optional()?;
    if let Some(id) = id {
        conn.execute("DELETE FROM file_pages WHERE file_id = ?1", params![id])?;
        conn.execute("DELETE FROM indexed_files WHERE id = ?1", params![id])?;
    }
    Ok(())
}

pub(super) fn delete_account_files(conn: &Connection, account_id: &str) -> Result<(), AppError> {
    conn.execute(
        "DELETE FROM file_pages WHERE file_id IN (SELECT id FROM indexed_files WHERE account_id = ?1)",
        params![account_id],
    )?;
    conn.execute("DELETE FROM indexed_files WHERE account_id = ?1", params![account_id])?;
    Ok(())
}

fn run_match(
    conn: &Connection,
    account_id: &str,
    course_id: i64,
    expr: &str,
) -> Result<Vec<FilePageHit>, AppError> {
    let mut stmt = conn.prepare(
        "SELECT indexed_files.file_key, indexed_files.file_json, file_pages.page,
                snippet(file_pages, 0, ?4, ?5, '…', 20)
         FROM file_pages
         JOIN indexed_files ON indexed_files.id = file_pages.file_id
         WHERE file_pages MATCH ?1
           AND indexed_files.account_id = ?2 AND indexed_files.course_id = ?3
         ORDER BY rank
         LIMIT ?6",
    )?;
    let rows = stmt.query_map(
        params![expr, account_id, course_id, MARK_START, MARK_END, (MAX_HITS + 1) as i64],
        |r| {
            Ok(FilePageHit {
                key: r.get(0)?,
                file: serde_json::from_str(&r.get::<_, String>(1)?).unwrap_or(Value::Null),
                page: r.get(2)?,
                snippet: r.get(3)?,
            })
        },
    )?;
    Ok(rows.collect::<Result<_, _>>()?)
}

impl Database {
    /// Replaces a file's indexed pages.
    pub fn index_file(&self, account_id: &str, course_id: i64, file: &FileToIndex) -> Result<(), AppError> {
        let mut conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        let tx = conn.transaction()?;
        let account_exists: bool = tx.query_row(
            "SELECT EXISTS (SELECT 1 FROM accounts WHERE id = ?1)",
            params![account_id],
            |r| r.get(0),
        )?;
        if !account_exists {
            // Signed out while its files were being read
            return Err(AppError::Other("This account is signed out.".into()));
        }
        delete_file(&tx, account_id, course_id, &file.key)?;
        let text_pages = file.pages.iter().filter(|t| !t.trim().is_empty()).count();
        tx.execute(
            "INSERT INTO indexed_files
                (account_id, course_id, file_key, version, page_count, text_pages, file_json, indexed_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                account_id,
                course_id,
                file.key,
                file.version,
                file.pages.len() as i64,
                text_pages as i64,
                file.file.to_string(),
                Utc::now().to_rfc3339()
            ],
        )?;
        let id = tx.last_insert_rowid();
        {
            let mut stmt = tx.prepare("INSERT INTO file_pages (text, file_id, page) VALUES (?1, ?2, ?3)")?;
            for (page, text) in file.pages.iter().enumerate() {
                if !text.trim().is_empty() {
                    stmt.execute(params![text, id, page as i64])?;
                }
            }
        }
        tx.commit()?;
        Ok(())
    }

    pub fn list_indexed_files(&self, account_id: &str, course_id: i64) -> Result<Vec<IndexedFile>, AppError> {
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        let mut stmt = conn.prepare(
            "SELECT file_key, version, page_count, text_pages, file_json FROM indexed_files
             WHERE account_id = ?1 AND course_id = ?2",
        )?;
        let rows = stmt.query_map(params![account_id, course_id], |r| {
            Ok(IndexedFile {
                key: r.get(0)?,
                version: r.get(1)?,
                page_count: r.get(2)?,
                text_pages: r.get(3)?,
                file: serde_json::from_str(&r.get::<_, String>(4)?).unwrap_or(Value::Null),
            })
        })?;
        Ok(rows.collect::<Result<_, _>>()?)
    }

    pub fn remove_indexed_files(&self, account_id: &str, course_id: i64, keys: &[String]) -> Result<(), AppError> {
        let mut conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        let tx = conn.transaction()?;
        for key in keys {
            delete_file(&tx, account_id, course_id, key)?;
        }
        tx.commit()?;
        Ok(())
    }

    /// Pages containing the query as a phrase, or failing that, all of its words.
    /// A last word still being typed also matches as a prefix.
    pub fn search_files(&self, account_id: &str, course_id: i64, query: &str) -> Result<FileSearchResult, AppError> {
        let words = query_words(query);
        if words.is_empty() {
            return Ok(FileSearchResult { exact: true, truncated: false, hits: Vec::new() });
        }
        let conn = self.conn.lock().map_err(|_| AppError::Other("DB mutex poisoned".into()))?;
        // "C++" is a finished word, not the start of "cache"
        let prefix = if query.ends_with(char::is_alphanumeric) { " *" } else { "" };
        let phrase = format!("\"{}\"{prefix}", words.join(" "));
        let mut exact = true;
        let mut hits = run_match(&conn, account_id, course_id, &phrase)?;
        if hits.is_empty() && words.len() > 1 {
            let all_words = words.iter().map(|w| format!("\"{w}\"")).collect::<Vec<_>>().join(" AND ");
            hits = run_match(&conn, account_id, course_id, &format!("{all_words}{prefix}"))?;
            exact = hits.is_empty();
        }
        let truncated = hits.len() > MAX_HITS;
        hits.truncate(MAX_HITS);
        Ok(FileSearchResult { exact, truncated, hits })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::AccountRecord;
    use serde_json::json;

    fn db_with(accounts: &[&str]) -> Database {
        let db = Database::open_in_memory().unwrap();
        for id in accounts {
            let account = AccountRecord {
                id: id.to_string(),
                base_url: "https://canvas.example".into(),
                user_id: 1,
                user_name: "Test".into(),
                user_email: None,
                avatar_url: None,
                auth_mode: "manual_token".into(),
                platform: "manual".into(),
                is_active: true,
                created_at: "2026-01-01T00:00:00Z".into(),
            };
            db.upsert_account(&account, true).unwrap();
        }
        db
    }

    fn deck(key: &str, pages: &[&str]) -> FileToIndex {
        FileToIndex {
            key: key.into(),
            version: "v1".into(),
            file: json!({ "display_name": key }),
            pages: pages.iter().map(|p| p.to_string()).collect(),
        }
    }

    fn pages(r: &FileSearchResult) -> Vec<i64> {
        let mut p: Vec<i64> = r.hits.iter().map(|h| h.page).collect();
        p.sort();
        p
    }

    #[test]
    fn finds_the_slides_that_contain_a_phrase() {
        let db = db_with(&["a"]);
        db.index_file(
            "a",
            1,
            &deck(
                "lec09",
                &["Paging", "Each process has its own page\ntable.", "", "Multi-level page tables", "See page 4 for the hash table"],
            ),
        )
        .unwrap();

        let r = db.search_files("a", 1, "page table").unwrap();
        assert!(r.exact);
        assert_eq!(pages(&r), vec![1, 3]);
        assert!(r.hits.iter().any(|h| h.snippet.contains('\u{1}')));
        assert_eq!(r.hits[0].file["display_name"], "lec09");
        // While still typing the last word
        assert_eq!(pages(&db.search_files("a", 1, "Page Tab").unwrap()), vec![1, 3]);

        let listed = db.list_indexed_files("a", 1).unwrap();
        assert_eq!((listed[0].page_count, listed[0].text_pages), (5, 4));
    }

    #[test]
    fn falls_back_to_pages_with_all_the_words() {
        let db = db_with(&["a"]);
        db.index_file("a", 1, &deck("lec", &["table of each page", "page only"])).unwrap();
        let r = db.search_files("a", 1, "page table").unwrap();
        assert!(!r.exact);
        assert_eq!(pages(&r), vec![0]);
    }

    #[test]
    fn typed_punctuation_is_never_query_syntax() {
        let db = db_with(&["a"]);
        db.index_file("a", 1, &deck("lec", &["C++ and page-table (TLB) NOT cached"])).unwrap();
        for q in ["C++", "page-table", "\"page", "(TLB)", "NOT", "NOT cached", "text:page*"] {
            assert!(db.search_files("a", 1, q).is_ok(), "{q}");
        }
        assert_eq!(db.search_files("a", 1, "page-table").unwrap().hits.len(), 1);
        assert_eq!(db.search_files("a", 1, "NOT cached").unwrap().hits.len(), 1);
        assert!(db.search_files("a", 1, " ++ ").unwrap().hits.is_empty());

        db.index_file("a", 1, &deck("cache", &["cache lines"])).unwrap();
        let r = db.search_files("a", 1, "C++").unwrap();
        assert_eq!(r.hits.iter().map(|h| h.key.as_str()).collect::<Vec<_>>(), vec!["lec"]);
    }

    #[test]
    fn reindexing_replaces_and_results_stay_in_their_course_and_account() {
        let db = db_with(&["a", "b"]);
        db.index_file("a", 1, &deck("lec", &["old segment"])).unwrap();
        db.index_file("a", 1, &deck("lec", &["new paging"])).unwrap();
        db.index_file("a", 2, &deck("lec", &["other paging"])).unwrap();
        db.index_file("b", 1, &deck("lec", &["b paging"])).unwrap();

        assert!(db.search_files("a", 1, "segment").unwrap().hits.is_empty());
        assert_eq!(db.search_files("a", 1, "paging").unwrap().hits.len(), 1);

        db.remove_indexed_files("a", 1, &["lec".into()]).unwrap();
        assert!(db.search_files("a", 1, "paging").unwrap().hits.is_empty());
        assert_eq!(db.search_files("a", 2, "paging").unwrap().hits.len(), 1);

        db.delete_account("a").unwrap();
        assert!(db.search_files("a", 2, "paging").unwrap().hits.is_empty());
        assert_eq!(db.search_files("b", 1, "paging").unwrap().hits.len(), 1);
        // A run still going after sign-out cannot write the account's files back
        assert!(db.index_file("a", 1, &deck("lec", &["late"])).is_err());
    }
}
