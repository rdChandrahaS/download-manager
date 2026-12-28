use crate::models::{DownloadStatus, DownloadTask, SegmentRecord};
use anyhow::{Context, Result};
use rusqlite::{params, Connection};
use std::collections::HashSet;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

#[derive(Clone)]
pub struct Database {
    conn: Arc<Mutex<Connection>>,
}

impl Database {
    pub fn data_dir() -> Result<PathBuf> {
        #[cfg(unix)]
        let dir = {
            let home = std::env::var("HOME").context("HOME env var not set")?;
            PathBuf::from(home).join(".local/share/idm-core")
        };

        #[cfg(windows)]
        let dir = {
            if let Ok(local) = std::env::var("LOCALAPPDATA") {
                PathBuf::from(local).join("idm-core")
            } else {
                let profile = std::env::var("USERPROFILE").context("USERPROFILE env var not set")?;
                PathBuf::from(profile).join("AppData/Local/idm-core")
            }
        };

        std::fs::create_dir_all(&dir)?;
        Ok(dir)
    }

    pub fn open_default() -> Result<Self> {
        Self::open(Self::data_dir()?.join("state.db"))
    }

    pub fn open<P: AsRef<Path>>(path: P) -> Result<Self> {
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;

             CREATE TABLE IF NOT EXISTS downloads (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 url TEXT NOT NULL,
                 filepath TEXT NOT NULL,
                 total_size INTEGER,
                 supports_range INTEGER NOT NULL,
                 etag TEXT,
                 referer TEXT,
                 headers_json TEXT,
                 status TEXT NOT NULL,
                 hidden INTEGER NOT NULL DEFAULT 0,
                 parent_id INTEGER
             );

             CREATE TABLE IF NOT EXISTS segments (
                 id INTEGER PRIMARY KEY AUTOINCREMENT,
                 download_id INTEGER NOT NULL,
                 start_byte INTEGER NOT NULL,
                 current_byte INTEGER NOT NULL,
                 end_byte INTEGER NOT NULL,
                 FOREIGN KEY(download_id) REFERENCES downloads(id) ON DELETE CASCADE
             );",
        )?;

        // Safe migrations for existing databases
        let _ = conn.execute("ALTER TABLE downloads ADD COLUMN referer TEXT", []);
        let _ = conn.execute("ALTER TABLE downloads ADD COLUMN headers_json TEXT", []);
        let _ = conn.execute(
            "ALTER TABLE downloads ADD COLUMN hidden INTEGER NOT NULL DEFAULT 0",
            [],
        );
        let _ = conn.execute("ALTER TABLE downloads ADD COLUMN parent_id INTEGER", []);

        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    pub fn reset_interrupted_downloads(&self) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE downloads SET status = 'PAUSED' WHERE status = 'DOWNLOADING'",
            [],
        )?;
        Ok(())
    }

    #[allow(clippy::too_many_arguments)]
    pub fn create_download(
        &self,
        url: &str,
        filepath: &str,
        total_size: Option<u64>,
        supports_range: bool,
        etag: Option<&str>,
        referer: Option<&str>,
        headers_json: Option<&str>,
        hidden: bool,
        parent_id: Option<i64>,
    ) -> Result<i64> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO downloads
             (url, filepath, total_size, supports_range, etag, referer, headers_json, status, hidden, parent_id)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
            params![
                url,
                filepath,
                total_size.map(|v| v as i64),
                supports_range as i32,
                etag,
                referer,
                headers_json,
                DownloadStatus::Downloading.as_str(),
                hidden as i32,
                parent_id
            ],
        )?;
        Ok(conn.last_insert_rowid())
    }

    pub fn update_total_size(&self, download_id: i64, total_size: Option<u64>) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE downloads SET total_size = ?1 WHERE id = ?2",
            params![total_size.map(|v| v as i64), download_id],
        )?;
        Ok(())
    }

    pub fn update_probed_metadata(
        &self,
        download_id: i64,
        final_url: &str,
        filepath: &str,
        total_size: Option<u64>,
        supports_range: bool,
        etag: Option<&str>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE downloads
             SET url = ?1, filepath = ?2, total_size = ?3, supports_range = ?4, etag = ?5
             WHERE id = ?6",
            params![
                final_url,
                filepath,
                total_size.map(|v| v as i64),
                supports_range as i32,
                etag,
                download_id
            ],
        )?;
        Ok(())
    }

    pub fn update_refresh_link(
        &self,
        download_id: i64,
        new_url: &str,
        headers_json: Option<&str>,
        referer: Option<&str>,
    ) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE downloads SET url = ?1, headers_json = ?2, referer = ?3 WHERE id = ?4",
            params![new_url, headers_json, referer, download_id],
        )?;
        Ok(())
    }

    pub fn count_queued(&self) -> Result<usize> {
        let conn = self.conn.lock().unwrap();
        let count: i64 = conn.query_row(
            "SELECT COUNT(*) FROM downloads WHERE hidden = 0 AND status = 'QUEUED'",
            [],
            |row| row.get(0),
        )?;
        Ok(count.max(0) as usize)
    }

    pub fn list_queued_ids(&self, limit: usize) -> Result<Vec<i64>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id FROM downloads
             WHERE hidden = 0 AND status = 'QUEUED'
             ORDER BY id ASC LIMIT ?1",
        )?;
        let rows = stmt.query_map(params![limit as i64], |row| row.get::<_, i64>(0))?;
        let mut ids = Vec::new();
        for r in rows {
            ids.push(r?);
        }
        Ok(ids)
    }

    pub fn get_download(&self, id: i64) -> Result<DownloadTask> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, url, filepath, total_size, supports_range, etag, referer, headers_json, status
             FROM downloads WHERE id = ?1",
        )?;
        let task = stmt.query_row(params![id], |row| {
            let total_size: Option<i64> = row.get(3)?;
            let supports_range: i32 = row.get(4)?;
            let status: String = row.get(8)?;
            Ok(DownloadTask {
                id: row.get(0)?,
                url: row.get(1)?,
                filepath: row.get(2)?,
                total_size: total_size.map(|v| v as u64),
                supports_range: supports_range != 0,
                etag: row.get(5)?,
                referer: row.get(6)?,
                headers_json: row.get(7)?,
                status: DownloadStatus::from_str(&status),
            })
        })?;
        Ok(task)
    }

    pub fn list_downloads(&self) -> Result<Vec<DownloadTask>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, url, filepath, total_size, supports_range, etag, referer, headers_json, status
             FROM downloads WHERE hidden = 0 ORDER BY id DESC",
        )?;
        let rows = stmt.query_map([], |row| {
            let total_size: Option<i64> = row.get(3)?;
            let supports_range: i32 = row.get(4)?;
            let status: String = row.get(8)?;
            Ok(DownloadTask {
                id: row.get(0)?,
                url: row.get(1)?,
                filepath: row.get(2)?,
                total_size: total_size.map(|v| v as u64),
                supports_range: supports_range != 0,
                etag: row.get(5)?,
                referer: row.get(6)?,
                headers_json: row.get(7)?,
                status: DownloadStatus::from_str(&status),
            })
        })?;
        let mut result = Vec::new();
        for r in rows {
            result.push(r?);
        }
        Ok(result)
    }

    pub fn get_children(&self, parent_id: i64) -> Result<Vec<DownloadTask>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, url, filepath, total_size, supports_range, etag, referer, headers_json, status
             FROM downloads WHERE parent_id = ?1 ORDER BY id ASC",
        )?;
        let rows = stmt.query_map(params![parent_id], |row| {
            let total_size: Option<i64> = row.get(3)?;
            let supports_range: i32 = row.get(4)?;
            let status: String = row.get(8)?;
            Ok(DownloadTask {
                id: row.get(0)?,
                url: row.get(1)?,
                filepath: row.get(2)?,
                total_size: total_size.map(|v| v as u64),
                supports_range: supports_range != 0,
                etag: row.get(5)?,
                referer: row.get(6)?,
                headers_json: row.get(7)?,
                status: DownloadStatus::from_str(&status),
            })
        })?;
        let mut result = Vec::new();
        for r in rows {
            result.push(r?);
        }
        Ok(result)
    }

    pub fn list_orphan_temp_rows(&self) -> Result<Vec<(i64, String)>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, filepath FROM downloads
             WHERE (filepath LIKE '%.dm_v_%.part' OR filepath LIKE '%.dm_a_%.part')
               AND (parent_id IS NULL OR parent_id NOT IN (
                    SELECT id FROM downloads WHERE status = 'PAUSED'
               ))",
        )?;
        let rows = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?)))?;
        let mut out = Vec::new();
        for r in rows {
            out.push(r?);
        }
        Ok(out)
    }

    pub fn tracked_filepaths(&self) -> Result<HashSet<String>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare("SELECT filepath FROM downloads")?;
        let rows = stmt.query_map([], |row| row.get::<_, String>(0))?;
        let mut set = HashSet::new();
        for r in rows {
            set.insert(r?);
        }
        Ok(set)
    }

    pub fn get_downloaded_bytes(&self, download_id: i64) -> Result<u64> {
        let conn = self.conn.lock().unwrap();
        let total: i64 = conn.query_row(
            "SELECT COALESCE(SUM(current_byte - start_byte), 0)
             FROM segments
             WHERE download_id = ?1
                OR download_id IN (SELECT id FROM downloads WHERE parent_id = ?1)",
            params![download_id],
            |row| row.get(0),
        )?;
        Ok(total.max(0) as u64)
    }

    pub fn delete_download(&self, download_id: i64) -> Result<(Option<String>, Vec<String>)> {
        let conn = self.conn.lock().unwrap();
        let main_path: Option<String> = conn
            .query_row(
                "SELECT filepath FROM downloads WHERE id = ?1",
                params![download_id],
                |row| row.get(0),
            )
            .ok();

        let mut child_paths = Vec::new();
        {
            let mut stmt = conn.prepare("SELECT filepath FROM downloads WHERE parent_id = ?1")?;
            let rows = stmt.query_map(params![download_id], |row| row.get::<_, String>(0))?;
            for r in rows {
                child_paths.push(r?);
            }
        }

        conn.execute(
            "DELETE FROM downloads WHERE parent_id = ?1",
            params![download_id],
        )?;
        conn.execute("DELETE FROM downloads WHERE id = ?1", params![download_id])?;

        // Reset IDs back to #1 when the download list becomes completely empty
        let remaining: i64 = conn
            .query_row("SELECT COUNT(*) FROM downloads", [], |row| row.get(0))
            .unwrap_or(1);
        if remaining == 0 {
            let _ = conn.execute(
                "DELETE FROM sqlite_sequence WHERE name IN ('downloads', 'segments')",
                [],
            );
        }
        
        Ok((main_path, child_paths))
    }

    pub fn set_status(&self, download_id: i64, status: DownloadStatus) -> Result<()> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "UPDATE downloads SET status = ?1 WHERE id = ?2",
            params![status.as_str(), download_id],
        )?;
        Ok(())
    }

    pub fn insert_segment(
        &self,
        download_id: i64,
        start: u64,
        current: u64,
        end: u64,
    ) -> Result<SegmentRecord> {
        let conn = self.conn.lock().unwrap();
        conn.execute(
            "INSERT INTO segments (download_id, start_byte, current_byte, end_byte)
             VALUES (?1, ?2, ?3, ?4)",
            params![download_id, start as i64, current as i64, end as i64],
        )?;
        Ok(SegmentRecord {
            id: conn.last_insert_rowid(),
            download_id,
            start_byte: start,
            current_byte: current,
            end_byte: end,
        })
    }

    pub fn get_segments(&self, download_id: i64) -> Result<Vec<SegmentRecord>> {
        let conn = self.conn.lock().unwrap();
        let mut stmt = conn.prepare(
            "SELECT id, download_id, start_byte, current_byte, end_byte
             FROM segments WHERE download_id = ?1 ORDER BY start_byte ASC",
        )?;
        let rows = stmt.query_map(params![download_id], |row| {
            Ok(SegmentRecord {
                id: row.get(0)?,
                download_id: row.get(1)?,
                start_byte: row.get::<_, i64>(2)? as u64,
                current_byte: row.get::<_, i64>(3)? as u64,
                end_byte: row.get::<_, i64>(4)? as u64,
            })
        })?;
        let mut result = Vec::new();
        for r in rows {
            result.push(r?);
        }
        Ok(result)
    }

    pub fn record_split(
        &self,
        download_id: i64,
        victim_id: i64,
        victim_current: u64,
        victim_new_end: u64,
        stolen_start: u64,
        stolen_end: u64,
    ) -> Result<SegmentRecord> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        tx.execute(
            "UPDATE segments SET current_byte = ?1, end_byte = ?2 WHERE id = ?3",
            params![victim_current as i64, victim_new_end as i64, victim_id],
        )?;
        tx.execute(
            "INSERT INTO segments (download_id, start_byte, current_byte, end_byte)
             VALUES (?1, ?2, ?3, ?4)",
            params![
                download_id,
                stolen_start as i64,
                stolen_start as i64,
                stolen_end as i64
            ],
        )?;
        let new_id = tx.last_insert_rowid();
        tx.commit()?;

        Ok(SegmentRecord {
            id: new_id,
            download_id,
            start_byte: stolen_start,
            current_byte: stolen_start,
            end_byte: stolen_end,
        })
    }

    pub fn checkpoint_segments(&self, updates: &[(i64, u64, u64)]) -> Result<()> {
        let mut conn = self.conn.lock().unwrap();
        let tx = conn.transaction()?;
        {
            let mut stmt = tx.prepare_cached(
                "UPDATE segments SET current_byte = ?1, end_byte = ?2 WHERE id = ?3",
            )?;
            for &(seg_id, current, end) in updates {
                stmt.execute(params![current as i64, end as i64, seg_id])?;
            }
        }
        tx.commit()?;
        Ok(())
    }
}
