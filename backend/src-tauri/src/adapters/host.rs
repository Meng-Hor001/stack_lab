// Only aggregate host counters leave Rust. No process names or interface names.
#[derive(Default, serde::Serialize)]
pub struct Metrics {
    cpu: Option<f64>,
    cores: Option<usize>,
    memory: Option<(u64, u64)>,
    disk: Option<(u64, u64)>,
    rx: Option<f64>,
    tx: Option<f64>,
}

#[cfg(not(target_os = "linux"))]
pub fn sample() -> Metrics {
    Metrics::default()
}

#[cfg(target_os = "linux")]
pub use linux::sample;

#[cfg(target_os = "linux")]
mod linux {
    use super::Metrics;
    use std::{fs, sync::Mutex, time::Instant};
    type Pair = (u64, u64);
    struct Counters {
        at: Instant,
        cpu: Option<Pair>,
        traffic: Option<Pair>,
    }
    static LAST: Mutex<Option<Counters>> = Mutex::new(None);

    fn cpu(input: &str) -> Option<Pair> {
        let fields = input
            .lines()
            .next()?
            .strip_prefix("cpu ")?
            .split_whitespace()
            .take(8)
            .map(str::parse::<u64>)
            .collect::<Result<Vec<_>, _>>()
            .ok()?;
        let idle = fields.get(3)?.checked_add(*fields.get(4).unwrap_or(&0))?;
        let total = fields.iter().try_fold(0u64, |sum, v| sum.checked_add(*v))?;
        Some((total.checked_sub(idle)?, total))
    }
    fn ram(input: &str) -> Option<Pair> {
        let field = |name: &str| {
            input
                .lines()
                .find_map(|l| l.strip_prefix(name))?
                .split_whitespace()
                .next()?
                .parse::<u64>()
                .ok()?
                .checked_mul(1024)
        };
        let total = field("MemTotal:")?;
        Some((total.checked_sub(field("MemAvailable:")?)?, total))
    }
    fn disk() -> Option<Pair> {
        let mut buf = std::mem::MaybeUninit::<libc::statvfs>::uninit();
        // The literal is NUL terminated and statvfs initializes buf on success.
        let v = unsafe {
            if libc::statvfs(c"/".as_ptr(), buf.as_mut_ptr()) != 0 {
                return None;
            }
            buf.assume_init()
        };
        let bytes = |blocks: u64| blocks.checked_mul(v.f_frsize as u64);
        Some((
            bytes((v.f_blocks.checked_sub(v.f_bfree)?) as u64)?,
            bytes(v.f_blocks as u64)?,
        ))
    }
    fn traffic(input: &str) -> Option<Pair> {
        let mut sum = (0u64, 0u64);
        let mut found = false;
        for line in input.lines().skip(2) {
            let (name, rest) = line.split_once(':')?;
            if name.trim() == "lo" {
                continue;
            }
            let mut fields = rest.split_whitespace();
            sum.0 = sum.0.checked_add(fields.next()?.parse().ok()?)?;
            sum.1 = sum.1.checked_add(fields.nth(7)?.parse().ok()?)?;
            found = true;
        }
        found.then_some(sum)
    }
    fn delta(new: Option<Pair>, old: Option<Pair>) -> Option<Pair> {
        let (a, b) = new?;
        let (c, d) = old?;
        Some((a.checked_sub(c)?, b.checked_sub(d)?))
    }
    pub fn sample() -> Metrics {
        let Ok(mut last) = LAST.lock() else {
            return Metrics::default();
        };
        let stat = fs::read_to_string("/proc/stat").ok();
        let now = Counters {
            at: Instant::now(),
            cpu: stat.as_deref().and_then(cpu),
            traffic: fs::read_to_string("/proc/net/dev")
                .ok()
                .as_deref()
                .and_then(traffic),
        };
        let mut data = Metrics {
            cores: stat
                .map(|s| {
                    s.lines()
                        .filter(|l| {
                            l.strip_prefix("cpu")
                                .is_some_and(|n| n.starts_with(|c: char| c.is_ascii_digit()))
                        })
                        .count()
                })
                .filter(|n| *n > 0),
            memory: fs::read_to_string("/proc/meminfo")
                .ok()
                .as_deref()
                .and_then(ram),
            disk: disk(),
            ..Default::default()
        };
        if let Some(old) = last.as_ref() {
            let seconds = now.at.duration_since(old.at).as_secs_f64();
            if seconds < 0.25 {
                return data;
            }
            if seconds <= 15.0 {
                if let Some((busy, total)) =
                    delta(now.cpu, old.cpu).filter(|(a, b)| *b > 0 && a <= b)
                {
                    data.cpu = Some(100.0 * busy as f64 / total as f64);
                }
                if let Some((rx, tx)) = delta(now.traffic, old.traffic) {
                    data.rx = Some(rx as f64 / seconds);
                    data.tx = Some(tx as f64 / seconds);
                }
            }
        }
        *last = Some(now);
        data
    }
    #[test]
    fn counters_ignore_loopback_and_reject_resets() {
        assert_eq!(cpu("cpu  10 1 9 75 5 0 0 0 100"), Some((20, 100)));
        assert_eq!(
            ram("MemTotal: 100 kB\nMemAvailable: 60 kB"),
            Some((40960, 102400))
        );
        assert_eq!(
            traffic("a\nb\nlo: 900 0 0 0 0 0 0 0 200\neth0: 60 0 0 0 0 0 0 0 30"),
            Some((60, 30))
        );
        assert_eq!(delta(Some((0, 5)), Some((9, 3))), None);
    }
}
