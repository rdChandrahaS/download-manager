use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::Arc;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

struct BucketState {
    tokens: f64,
    last_refill: Instant,
}

#[derive(Clone)]
pub struct RateLimiter {
    rate_bps: Arc<AtomicU64>,
    state: Arc<Mutex<BucketState>>,
}

impl RateLimiter {
    pub fn new(bytes_per_sec: u64) -> Self {
        Self {
            rate_bps: Arc::new(AtomicU64::new(bytes_per_sec)),
            state: Arc::new(Mutex::new(BucketState {
                tokens: bytes_per_sec as f64,
                last_refill: Instant::now(),
            })),
        }
    }

    pub fn set_rate(&self, bytes_per_sec: u64) {
        self.rate_bps.store(bytes_per_sec, Ordering::Relaxed);
    }

    pub async fn acquire(&self, bytes: usize) {
        let rate = self.rate_bps.load(Ordering::Relaxed);
        if rate == 0 || bytes == 0 {
            return;
        }

        let wait_duration = {
            let mut st = self.state.lock().await;
            let now = Instant::now();
            let elapsed = now.duration_since(st.last_refill).as_secs_f64();
            st.last_refill = now;

            let rate_f = rate as f64;
            let burst = (rate_f * 0.25).max(65_536.0);
            st.tokens = (st.tokens + elapsed * rate_f).min(burst);
            st.tokens -= bytes as f64;

            if st.tokens < 0.0 {
                Some(Duration::from_secs_f64(-st.tokens / rate_f))
            } else {
                None
            }
        };

        if let Some(dur) = wait_duration {
            tokio::time::sleep(dur).await;
        }
    }
}