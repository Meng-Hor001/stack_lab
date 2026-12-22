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

#[cfg(any(test, not(target_os = "linux")))]
pub use desktop::memory;
/// Memory of this computer in bytes, from the kernel's `MemTotal` in kB.
#[cfg(all(not(test), target_os = "linux"))]
pub fn memory() -> Option<u64> {
    total_memory(&std::fs::read_to_string("/proc/meminfo").ok()?)
}
#[cfg(target_os = "linux")]
fn total_memory(meminfo: &str) -> Option<u64> {
    let line = meminfo
        .lines()
        .find_map(|line| line.strip_prefix("MemTotal:"))?;
    let kib = line.trim().strip_suffix("kB")?.trim().parse::<u64>().ok()?;
    Some(kib * 1024).filter(|bytes| *bytes > 0)
}
#[cfg(all(test, target_os = "linux"))]
#[test]
fn total_memory_reads_meminfo() {
    assert_eq!(
        total_memory("MemTotal:       16178656 kB\nMemFree: 1 kB"),
        Some(16178656 * 1024)
    );
    assert_eq!(total_memory("MemFree: 1 kB"), None);
    assert_eq!(total_memory("MemTotal: 0 kB"), None);
}
#[cfg(not(target_os = "linux"))]
pub use desktop::sample;

// Compiled in Linux tests too, because the library has one interface everywhere.
#[cfg(any(test, not(target_os = "linux")))]
mod desktop {
    use super::Metrics;
    use std::{path::Path, sync::Mutex, time::Instant};
    use sysinfo::{Disks, Networks, System};

    static LAST: Mutex<Option<(System, Networks, Instant)>> = Mutex::new(None);

    fn disk() -> Option<(u64, u64)> {
        let root = Path::new(if cfg!(windows) { "C:\\" } else { "/" });
        let disks = Disks::new_with_refreshed_list().ok()?;
        let disk = disks.iter().find(|disk| disk.mount_point() == root)?;
        let total = disk.total_space();
        (total > 0).then(|| (total.saturating_sub(disk.available_space()), total))
    }

    pub fn sample() -> Metrics {
        let Ok(mut last) = LAST.lock() else {
            return Metrics::default();
        };
        let fresh = last.is_none();
        if fresh {
            *last = System::new()
                .ok()
                .zip(Networks::new_with_refreshed_list().ok())
                .map(|(system, networks)| (system, networks, Instant::now()));
        }
        let Some((system, networks, at)) = last.as_mut() else {
            return Metrics::default();
        };
        let seconds = at.elapsed().as_secs_f64();
        system.refresh_memory();
        let mut data = Metrics {
            memory: Some((system.used_memory(), system.total_memory()))
                .filter(|(used, total)| *total > 0 && used <= total),
            disk: disk(),
            ..Default::default()
        };
        if fresh || seconds >= 0.25 {
            system.refresh_cpu_usage();
            networks.refresh(true);
            *at = Instant::now();
            // Usage needs two readings, and a long pause would hide the present.
            if !fresh && seconds <= 15.0 {
                data.cpu = Some(f64::from(system.global_cpu_usage()).clamp(0.0, 100.0));
                let traffic = networks.iter().filter(|(name, _)| {
                    let name = name.to_string_lossy();
                    !name.starts_with("lo") && !name.starts_with("Loopback")
                });
                let (rx, tx) = traffic.fold((0, 0), |(rx, tx), (_, data)| {
                    (rx + data.received(), tx + data.transmitted())
                });
                data.rx = Some(rx as f64 / seconds);
                data.tx = Some(tx as f64 / seconds);
            }
        }
        data.cores = Some(system.cpus().len()).filter(|count| *count > 0);
        data
    }

    /// Memory of this computer in bytes.
    pub fn memory() -> Option<u64> {
        let mut system = System::new().ok()?;
        system.refresh_memory();
        Some(system.total_memory()).filter(|bytes| *bytes > 0)
    }

    pub fn about() -> serde_json::Value {
        let Ok(mut system) = System::new() else {
            return serde_json::json!({"os":std::env::consts::OS, "processor":std::env::consts::ARCH});
        };
        system.refresh_memory();
        system.refresh_cpu_list(sysinfo::CpuRefreshKind::nothing());
        let processor = system
            .cpus()
            .first()
            .map(|cpu| cpu.brand().trim().to_owned())
            .filter(|brand| !brand.is_empty())
            .unwrap_or_else(|| std::env::consts::ARCH.into());
        serde_json::json!({
            "device": System::host_name().ok(),
            "os": System::long_os_version().ok(),
            "processor": processor,
            "cores": system.cpus().len(),
            "kernel": System::kernel_version().ok(),
            "memory": system.total_memory(),
            "disk": disk(),
            "uptime": System::uptime().ok(),
        })
    }

    #[test]
    fn reports_usage_after_two_readings() {
        assert!(sample().cpu.is_none());
        std::thread::sleep(std::time::Duration::from_millis(400));
        let next = sample();
        assert!(next.cpu.is_some_and(|cpu| (0.0..=100.0).contains(&cpu)));
        assert!(next
            .memory
            .is_some_and(|(used, total)| used > 0 && used <= total));
        assert!(next.cores.is_some() && next.rx.is_some() && next.tx.is_some());
        let about = about();
        assert!(about["memory"].as_u64().is_some_and(|bytes| bytes > 0));
        assert!(about["os"].as_str().is_some_and(|os| !os.is_empty()));
    }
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
    pub(super) fn disk() -> Option<Pair> {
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

// Read only when About opens. This information remains on the desktop.
pub fn about_system() -> serde_json::Value {
    #[cfg(not(target_os = "linux"))]
    return desktop::about();
    #[cfg(target_os = "linux")]
    {
        use std::{env, fs};
        let read = |path: &str| {
            fs::read_to_string(path)
                .unwrap_or_default()
                .trim()
                .to_string()
        };
        let field = |data: &str, key: &str| {
            data.lines()
                .find_map(|line| line.strip_prefix(key))
                .map(|s| s.trim().trim_matches('"').to_owned())
        };
        let cpu = read("/proc/cpuinfo");
        let processor = cpu.lines().find_map(|line| {
            let (key, value) = line.split_once(':')?;
            (key.trim() == "model name").then(|| value.trim().to_owned())
        });
        let gpu = fs::read_dir("/proc/driver/nvidia/gpus")
            .ok()
            .and_then(|mut paths| {
                let info =
                    fs::read_to_string(paths.next()?.ok()?.path().join("information")).ok()?;
                field(&info, "Model:")
            })
            .or_else(|| {
                let mut cmd = std::process::Command::new("/usr/bin/lspci");
                cmd.env_clear().env("LC_ALL", "C");
                let pci = super::execute(cmd, false, std::time::Duration::from_secs(2)).ok()?;
                pci.lines().find_map(|line| {
                    [
                        "VGA compatible controller: ",
                        "3D controller: ",
                        "Display controller: ",
                    ]
                    .iter()
                    .find_map(|label| line.split_once(label).map(|(_, value)| value.to_owned()))
                })
            });
        let uptime = read("/proc/uptime")
            .split('.')
            .next()
            .and_then(|v| v.parse::<u64>().ok());
        let memory = field(&read("/proc/meminfo"), "MemTotal:")
            .and_then(|s| s.split_whitespace().next()?.parse::<u64>().ok())
            .map(|kb| kb * 1024);
        serde_json::json!({
            "device":read("/proc/sys/kernel/hostname"),
            "os":field(&read("/etc/os-release"),"PRETTY_NAME"),
            "processor":processor,
            "cores":cpu.lines().filter(|line|line.starts_with("processor")).count(),
            "kernel":read("/proc/sys/kernel/osrelease"),
            "graphics":gpu,
            "desktop":env::var("XDG_CURRENT_DESKTOP").ok().or_else(||env::var("XDG_SESSION_DESKTOP").ok()),
            "memory":memory, "disk":linux::disk(),
            "shell":env::var("SHELL").ok(), "uptime":uptime
        })
    }
}

#[cfg(all(test, target_os = "linux"))]
#[test]
fn about_reports_local_capacity() {
    let data = about_system();
    assert!(data["memory"].as_u64().unwrap() > 0);
    assert!(data["uptime"].as_u64().is_some());
    assert!(data["disk"][1].as_u64().unwrap() > 0);
    assert!(data["device"].is_string());
}
