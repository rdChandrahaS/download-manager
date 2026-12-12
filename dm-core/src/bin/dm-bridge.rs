use std::io::{self, BufRead, BufReader, Read, Write};
use std::os::unix::net::UnixStream;
use std::path::PathBuf;

fn main() {
    if let Err(e) = run() {
        let err_json = format!(
            "{{\"type\":\"error\",\"message\":{}}}",
            serde_json::to_string(&e).unwrap_or_else(|_| "\"Bridge error\"".into())
        );
        let _ = write_native_msg(err_json.as_bytes());
    }
}

fn run() -> Result<(), String> {
    let mut len_buf = [0u8; 4];
    io::stdin()
        .read_exact(&mut len_buf)
        .map_err(|e| format!("stdin length read failed: {}", e))?;
    let msg_len = u32::from_le_bytes(len_buf) as usize;

    let mut payload = vec![0u8; msg_len];
    io::stdin()
        .read_exact(&mut payload)
        .map_err(|e| format!("stdin body read failed: {}", e))?;

    let home = std::env::var("HOME").map_err(|_| "HOME not set".to_string())?;
    let sock = PathBuf::from(home).join(".local/share/idm-core/daemon.sock");

    let mut stream = UnixStream::connect(&sock)
        .map_err(|e| format!("dm-core daemon not running ({}): {}", sock.display(), e))?;

    stream
        .write_all(&payload)
        .and_then(|_| stream.write_all(b"\n"))
        .and_then(|_| stream.flush())
        .map_err(|e| format!("daemon write failed: {}", e))?;

    let mut reader = BufReader::new(stream);
    let mut response = String::new();
    reader
        .read_line(&mut response)
        .map_err(|e| format!("daemon read failed: {}", e))?;

    write_native_msg(response.trim().as_bytes())
}

fn write_native_msg(bytes: &[u8]) -> Result<(), String> {
    let len = (bytes.len() as u32).to_le_bytes();
    let mut out = io::stdout().lock();
    out.write_all(&len)
        .and_then(|_| out.write_all(bytes))
        .and_then(|_| out.flush())
        .map_err(|e| format!("stdout write failed: {}", e))
}
