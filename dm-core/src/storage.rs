use anyhow::{Context, Result};
use std::fs::{File, OpenOptions};
use std::os::unix::fs::FileExt;
use std::os::unix::io::AsRawFd;
use std::path::Path;
use std::sync::Arc;

#[derive(Clone)]
pub struct DiskWriter {
    file: Arc<File>,
}

impl DiskWriter {
    pub fn open_or_create<P: AsRef<Path>>(path: P, preallocate_size: Option<u64>) -> Result<Self> {
        let file = OpenOptions::new()
            .create(true)
            .read(true)
            .write(true)
            .open(path.as_ref())
            .with_context(|| format!("Failed to open output file {:?}", path.as_ref()))?;

        if let Some(size) = preallocate_size {
            let current_len = file.metadata()?.len();
            if current_len < size && size > 0 {
                // Fast Linux extent pre-allocation via posix_fallocate
                let ret = unsafe { libc::posix_fallocate(file.as_raw_fd(), 0, size as libc::off_t) };
                if ret != 0 {
                    // Fallback for filesystems that don't support fallocate
                    file.set_len(size)?;
                }
            }
        }

        Ok(Self {
            file: Arc::new(file),
        })
    }

    /// Thread-safe positional write directly mapped to Linux pwrite(2).
    pub fn write_at(&self, offset: u64, data: &[u8]) -> Result<()> {
        self.file.write_all_at(data, offset)?;
        Ok(())
    }

    pub fn sync(&self) -> Result<()> {
        self.file.sync_data()?;
        Ok(())
    }
}