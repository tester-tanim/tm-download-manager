//! Keeping the database safe: integrity checks, verified backups, and restore.
//!
//! - At startup a damaged database is set aside and the newest healthy backup takes its place.
//! - Backups are made with `VACUUM INTO` (a consistent copy of a live database), checked, and
//!   only then given their final name. The newest `keep` are kept.
//! - A restore chosen in Settings is applied at the next start, before the database is opened.

use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

use anyhow::{Context, Result, anyhow};
use rusqlite::{Connection, OpenFlags};
use serde::{Deserialize, Serialize};

use crate::db::Db;

pub const DATABASE: &str = "tmdm.db";
const BACKUP_DIR: &str = "backups";
const PENDING: &str = "restore.pending";
/// A backup is made at startup and then this often.
pub const BACKUP_EVERY: Duration = Duration::from_secs(24 * 3600);

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct BackupInfo {
    pub name: String,
    /// Milliseconds since the Unix epoch.
    pub at: i64,
    pub size: u64,
}

/// What had to be done to open the database.
#[derive(Debug, Clone, PartialEq)]
pub enum Recovery {
    /// A restore the user asked for was applied.
    Restored(String),
    /// The database was damaged and this backup replaced it.
    ReplacedDamaged(String),
    /// The database was damaged and there was no usable backup: it starts empty. The damaged
    /// file is kept under this name.
    StartedEmpty(String),
}

pub fn backup_dir(data_dir: &Path) -> PathBuf {
    data_dir.join(BACKUP_DIR)
}

/// Whether `path` is a readable database that passes SQLite's integrity check.
pub fn is_healthy(path: &Path) -> bool {
    let check = || -> rusqlite::Result<String> {
        let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
        conn.query_row("PRAGMA quick_check", [], |r| r.get(0))
    };
    check().is_ok_and(|r| r == "ok")
}

/// Opens the database in `data_dir`, applying a pending restore or recovering a damaged file.
pub fn open(data_dir: &Path) -> Result<(Db, Option<Recovery>)> {
    let path = data_dir.join(DATABASE);
    let mut recovery = apply_pending(data_dir)?;
    if path.exists() && !is_healthy(&path) {
        let aside = format!(
            "{DATABASE}.damaged-{}",
            chrono::Utc::now().format("%Y%m%d-%H%M%S")
        );
        set_aside(data_dir, &aside)?;
        let replaced = list(data_dir)
            .into_iter()
            .find(|b| is_healthy(&backup_dir(data_dir).join(&b.name)));
        recovery = Some(match replaced {
            Some(b) => {
                std::fs::copy(backup_dir(data_dir).join(&b.name), &path)
                    .context("restore the backup")?;
                Recovery::ReplacedDamaged(b.name)
            }
            None => Recovery::StartedEmpty(aside),
        });
    }
    let db = Db::open(&path).context("open database")?;
    Ok((db, recovery))
}

/// Moves the database and its write-ahead log out of the way.
fn set_aside(data_dir: &Path, name: &str) -> Result<()> {
    std::fs::rename(data_dir.join(DATABASE), data_dir.join(name))
        .context("set the damaged database aside")?;
    for suffix in ["-wal", "-shm"] {
        let side = data_dir.join(format!("{DATABASE}{suffix}"));
        if side.exists() {
            std::fs::rename(&side, data_dir.join(format!("{name}{suffix}")))
                .context("set the write-ahead log aside")?;
        }
    }
    Ok(())
}

/// A file name of a backup: no folders, so it can't point outside the backup folder.
fn backup_path(data_dir: &Path, name: &str) -> Result<PathBuf> {
    let valid = name.starts_with("tmdm-")
        && name.ends_with(".db")
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '.')
        && !name.contains("..");
    if !valid {
        return Err(anyhow!("not a backup: {name}"));
    }
    Ok(backup_dir(data_dir).join(name))
}

/// Makes the next start restore `name`.
pub fn request_restore(data_dir: &Path, name: &str) -> Result<()> {
    let path = backup_path(data_dir, name)?;
    if !is_healthy(&path) {
        return Err(anyhow!("This backup is damaged or missing"));
    }
    std::fs::write(data_dir.join(PENDING), name)?;
    Ok(())
}

fn apply_pending(data_dir: &Path) -> Result<Option<Recovery>> {
    let marker = data_dir.join(PENDING);
    let Ok(name) = std::fs::read_to_string(&marker) else {
        return Ok(None);
    };
    std::fs::remove_file(&marker)?;
    let name = name.trim().to_string();
    let from = backup_path(data_dir, &name)?;
    if !is_healthy(&from) {
        tracing::error!("the backup to restore is damaged: {name}");
        return Ok(None);
    }
    if data_dir.join(DATABASE).exists() {
        // Kept, so a restore can be undone by hand.
        set_aside(data_dir, &format!("{DATABASE}.before-restore"))?;
    }
    std::fs::copy(from, data_dir.join(DATABASE)).context("restore the backup")?;
    Ok(Some(Recovery::Restored(name)))
}

/// The backups, newest first.
pub fn list(data_dir: &Path) -> Vec<BackupInfo> {
    let Ok(entries) = std::fs::read_dir(backup_dir(data_dir)) else {
        return Vec::new();
    };
    let mut out: Vec<BackupInfo> = entries
        .filter_map(|e| {
            let e = e.ok()?;
            let name = e.file_name().into_string().ok()?;
            backup_path(data_dir, &name).ok()?;
            let meta = e.metadata().ok()?;
            let at = meta
                .modified()
                .ok()?
                .duration_since(SystemTime::UNIX_EPOCH)
                .ok()?
                .as_millis() as i64;
            Some(BackupInfo {
                name,
                at,
                size: meta.len(),
            })
        })
        .collect();
    // Names carry the time they were made, so they order better than file times.
    out.sort_by(|a, b| b.name.cmp(&a.name));
    out
}

/// Whether the newest backup is missing or older than [`BACKUP_EVERY`].
pub fn is_due(data_dir: &Path) -> bool {
    let now = chrono::Utc::now().timestamp_millis();
    list(data_dir)
        .first()
        .is_none_or(|b| now - b.at >= BACKUP_EVERY.as_millis() as i64)
}

/// Makes a verified backup of `db` and removes all but the newest `keep`.
pub fn backup(db: &Db, data_dir: &Path, keep: usize) -> Result<BackupInfo> {
    let dir = backup_dir(data_dir);
    std::fs::create_dir_all(&dir)?;
    let name = format!("tmdm-{}.db", chrono::Utc::now().format("%Y%m%d-%H%M%S-%3f"));
    let tmp = dir.join(format!("{name}.tmp"));
    let _ = std::fs::remove_file(&tmp);
    db.vacuum_into(&tmp).context("write the backup")?;
    if !is_healthy(&tmp) {
        let _ = std::fs::remove_file(&tmp);
        return Err(anyhow!("the backup did not pass the integrity check"));
    }
    std::fs::rename(&tmp, dir.join(&name))?;
    let all = list(data_dir);
    for old in all.iter().skip(keep.max(1)) {
        let _ = std::fs::remove_file(dir.join(&old.name));
    }
    all.into_iter()
        .find(|b| b.name == name)
        .ok_or_else(|| anyhow!("the backup disappeared"))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn set(db: &Db, v: &str) {
        db.set_setting("k", v).unwrap();
    }
    fn get(db: &Db) -> Option<String> {
        db.get_setting("k").unwrap()
    }
    fn damage(dir: &Path) {
        for suffix in ["-wal", "-shm"] {
            let _ = std::fs::remove_file(dir.join(format!("{DATABASE}{suffix}")));
        }
        let path = dir.join(DATABASE);
        let mut data = std::fs::read(&path).unwrap();
        for b in &mut data[0..512] {
            *b = 0xA5;
        }
        std::fs::write(path, data).unwrap();
    }

    #[test]
    fn a_damaged_database_is_replaced_by_the_newest_backup() {
        let dir = tempfile::tempdir().unwrap();
        let (db, recovery) = open(dir.path()).unwrap();
        assert_eq!(recovery, None);
        set(&db, "old");
        backup(&db, dir.path(), 5).unwrap();
        std::thread::sleep(Duration::from_millis(5));
        set(&db, "new");
        let newest = backup(&db, dir.path(), 5).unwrap();
        db.checkpoint();
        drop(db);
        damage(dir.path());

        let (db, recovery) = open(dir.path()).unwrap();
        assert_eq!(recovery, Some(Recovery::ReplacedDamaged(newest.name)));
        assert_eq!(get(&db).as_deref(), Some("new"));
    }

    #[test]
    fn a_damaged_database_without_backups_starts_empty_and_is_kept() {
        let dir = tempfile::tempdir().unwrap();
        let (db, _) = open(dir.path()).unwrap();
        set(&db, "x");
        db.checkpoint();
        drop(db);
        damage(dir.path());

        let (db, recovery) = open(dir.path()).unwrap();
        let Some(Recovery::StartedEmpty(aside)) = recovery else {
            panic!("{recovery:?}");
        };
        assert!(dir.path().join(aside).exists());
        assert_eq!(get(&db), None);
    }

    #[test]
    fn a_requested_restore_is_applied_at_the_next_start() {
        let dir = tempfile::tempdir().unwrap();
        let (db, _) = open(dir.path()).unwrap();
        set(&db, "then");
        let saved = backup(&db, dir.path(), 5).unwrap();
        set(&db, "now");
        request_restore(dir.path(), &saved.name).unwrap();
        db.checkpoint();
        drop(db);

        let (db, recovery) = open(dir.path()).unwrap();
        assert_eq!(recovery, Some(Recovery::Restored(saved.name)));
        assert_eq!(get(&db).as_deref(), Some("then"));
    }

    #[test]
    fn only_backups_can_be_restored_and_old_ones_are_removed() {
        let dir = tempfile::tempdir().unwrap();
        let (db, _) = open(dir.path()).unwrap();
        for name in ["..\\tmdm.db", "tmdm-..-x.db", "other.db", "tmdm-/x.db"] {
            assert!(request_restore(dir.path(), name).is_err(), "{name}");
        }
        for _ in 0..4 {
            backup(&db, dir.path(), 2).unwrap();
            std::thread::sleep(Duration::from_millis(5));
        }
        assert_eq!(list(dir.path()).len(), 2);
        assert!(!is_due(dir.path()));
    }
}
