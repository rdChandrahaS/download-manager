use anyhow::{Context, Result};
use std::fs::{File, OpenOptions};
use std::path::Path;
use std::sync::{Arc, Mutex};

#[cfg(unix)]
use std::os::unix::fs::FileExt as UnixFileExt;

#[cfg(windows)]
use std::os::windows::fs::FileExt as WindowsFileExt;

#[derive(Clone)]
pub struct DiskWriter {
    file: Arc<Mutex<File>>,
}

impl DiskWriter {
    pub fn open_or_create<P: AsRef<Path>>(path: P, total_size: Option<u64>) -> Result<Self> {
        let p = path.as_ref();
        if let Some(parent) = p.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent)
                    .with_context(|| format!("Failed to create directory {}", parent.display()))?;
            }
        }

        let file = OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .open(p)
            .with_context(|| format!("Failed to open output file {}", p.display()))?;

        if let Some(size) = total_size {
            let current_len = file.metadata()?.len();
            if current_len < size {
                file.set_len(size)?;
            }
        }

        Ok(Self {
            file: Arc::new(Mutex::new(file)),
        })
    }

    pub fn write_at(&self, offset: u64, buf: &[u8]) -> Result<()> {
        if buf.is_empty() {
            return Ok(());
        }
        let file = self.file.lock().unwrap();
        let mut pos = offset;
        let mut remaining = buf;

        while !remaining.is_empty() {
            #[cfg(unix)]
            let written = file
                .write_at(remaining, pos)
                .context("Failed pwrite at segment offset")?;

            #[cfg(windows)]
            let written = file
                .seek_write(remaining, pos)
                .context("Failed seek_write at segment offset")?;

            if written == 0 {
                anyhow::bail!("Zero bytes written to disk at offset {}", pos);
            }
            pos += written as u64;
            remaining = &remaining[written..];
        }
        Ok(())
    }

    pub fn flush(&self) -> Result<()> {
        let file = self.file.lock().unwrap();
        file.sync_data().context("Failed to sync download file")?;
        Ok(())
    }

    pub fn sync(&self) -> Result<()> {
        self.flush()
    }
}
