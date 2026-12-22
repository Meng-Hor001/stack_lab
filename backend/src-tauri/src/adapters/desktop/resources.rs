//! Memory and CPU limits for StackLab Engine on Windows, macOS and Linux.
use crate::domain::Result;
use serde::{Deserialize, Serialize};

const MIB: u64 = 1024 * 1024;

/// Limits the user can choose. Memory is in GB.
#[derive(Clone, Copy, Debug, PartialEq, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Limits {
    pub memory: u32,
    pub cpus: u32,
}

/// What the engine may use now and what this computer has. Memory is in MB.
#[derive(Debug, PartialEq, Serialize)]
pub struct Resources {
    pub memory: u64,
    pub cpus: u32,
    pub host_memory: u64,
    pub host_cpus: u32,
    pub running: bool,
    /// The limits also apply to every other WSL environment.
    pub shared: bool,
    /// New limits apply at once, without restarting the engine.
    pub live: bool,
}

/// Memory in MB and logical processors of this computer.
pub fn host() -> Result<(u64, u32)> {
    let memory = crate::adapters::host::memory().ok_or("Could not read this computer's memory.")?;
    let cpus =
        std::thread::available_parallelism().map_err(|_| "Could not read this computer's CPUs.")?;
    Ok((memory / MIB, cpus.get() as u32))
}

impl Limits {
    pub fn check(self, (memory, cpus): (u64, u32)) -> Result<()> {
        let most = (memory / 1024).max(1);
        if self.memory == 0 || u64::from(self.memory) > most {
            return Err(format!("Choose a memory limit from 1 to {most} GB."));
        }
        if self.cpus == 0 || self.cpus > cpus {
            return Err(format!("Choose a CPU limit from 1 to {cpus}."));
        }
        Ok(())
    }
}

fn section(line: &str) -> Option<&str> {
    let line = line.trim_start_matches('\u{feff}').trim();
    line.strip_prefix('[')?
        .split_once(']')
        .map(|(name, _)| name.trim())
}

/// The name and value of a `.wslconfig` line, without a trailing comment.
fn entry(line: &str) -> Option<(&str, &str)> {
    let line = line.split('#').next()?;
    let (name, value) = line.split_once('=')?;
    Some((name.trim(), value.trim()))
}

fn is_limit(name: &str) -> bool {
    ["memory", "processors"]
        .iter()
        .any(|key| name.eq_ignore_ascii_case(key))
}

fn megabytes(value: &str) -> Option<u64> {
    let value = value.to_ascii_uppercase();
    let digits = value.trim_end_matches(|c: char| c.is_ascii_alphabetic());
    let number: u64 = digits.trim().parse().ok()?;
    let megabytes = match &value[digits.len()..] {
        "GB" | "G" => number.checked_mul(1024)?,
        "MB" | "M" => number,
        "" | "B" => number / MIB,
        _ => return None,
    };
    (megabytes > 0).then_some(megabytes)
}

/// Limits in effect for a `.wslconfig`. Without them WSL uses half the memory and every CPU.
pub fn wsl_limits(config: &str, (memory, cpus): (u64, u32)) -> (u64, u32) {
    let mut found = (memory / 2, cpus);
    let mut inside = false;
    for line in config.lines() {
        if let Some(name) = section(line) {
            inside = name.eq_ignore_ascii_case("wsl2");
        } else if let Some((name, value)) = entry(line).filter(|_| inside) {
            if name.eq_ignore_ascii_case("memory") {
                found.0 = megabytes(value).unwrap_or(found.0).min(memory);
            } else if name.eq_ignore_ascii_case("processors") {
                let count = value.parse().ok().filter(|count| *count > 0);
                found.1 = count.unwrap_or(found.1).min(cpus);
            }
        }
    }
    found
}

/// Replaces only the two limits. Other settings, comments and line endings stay as they were.
pub fn with_limits(config: &str, limits: Limits) -> String {
    let end = if config.contains("\r\n") || config.is_empty() {
        "\r\n"
    } else {
        "\n"
    };
    let chosen = format!(
        "memory={}GB{end}processors={}{end}",
        limits.memory, limits.cpus
    );
    let mut text = String::new();
    let (mut inside, mut written) = (false, false);
    for line in config.split_inclusive('\n') {
        if let Some(name) = section(line) {
            inside = name.eq_ignore_ascii_case("wsl2");
            text.push_str(line);
            if inside && !written {
                if !line.ends_with('\n') {
                    text.push_str(end);
                }
                text.push_str(&chosen);
                written = true;
            }
        } else if !(inside && entry(line).is_some_and(|(name, _)| is_limit(name))) {
            text.push_str(line);
        }
    }
    if !written {
        if !text.is_empty() && !text.ends_with('\n') {
            text.push_str(end);
        }
        text.push_str("[wsl2]");
        text.push_str(end);
        text.push_str(&chosen);
    }
    text
}

/// On Linux every rootless Podman container, including StackLab Engine's, runs in the
/// user manager's `user.slice`. Its systemd limits cap them together, like a VM would,
/// and take effect at once. The highest choice removes the limit.
#[cfg(target_os = "linux")]
pub mod linux {
    use super::{host, Limits, Resources, MIB};
    use crate::domain::Result;
    use std::{process::Command, time::Duration};

    const SLICE: &str = "user.slice";

    fn systemctl(args: &[&str]) -> Result<String> {
        let mut command = Command::new("/usr/bin/systemctl");
        command.args(["--user"]).args(args);
        crate::adapters::execute(command, false, Duration::from_secs(10))
            .map_err(|_| "Could not reach the systemd user manager.".into())
    }

    /// Reads `MemoryMax` in bytes and `CPUQuotaPerSecUSec` such as `2s` or `1.500000s`.
    pub fn parse(text: &str, (memory, cpus): (u64, u32)) -> (u64, u32) {
        let mut limits = (memory, cpus);
        for line in text.lines() {
            match line.split_once('=') {
                Some(("MemoryMax", value)) => {
                    if let Ok(bytes) = value.trim().parse::<u64>() {
                        limits.0 = (bytes / MIB).min(memory);
                    }
                }
                Some(("CPUQuotaPerSecUSec", value)) => {
                    if let Some(seconds) = value
                        .trim()
                        .strip_suffix('s')
                        .and_then(|v| v.parse::<f64>().ok())
                    {
                        limits.1 = (seconds.round() as u32).clamp(1, cpus);
                    }
                }
                _ => {}
            }
        }
        limits
    }

    /// The `systemctl set-property` assignments for a choice. The highest choice is no limit.
    pub fn properties(limits: Limits, (memory, cpus): (u64, u32)) -> [String; 2] {
        let most = (memory / 1024).max(1);
        [
            if u64::from(limits.memory) >= most {
                "MemoryMax=infinity".into()
            } else {
                format!("MemoryMax={}M", u64::from(limits.memory) * 1024)
            },
            if limits.cpus >= cpus {
                "CPUQuota=".into()
            } else {
                format!("CPUQuota={}%", limits.cpus * 100)
            },
        ]
    }

    pub fn resources() -> Result<Option<Resources>> {
        let machine = host()?;
        let text = systemctl(&[
            "show",
            SLICE,
            "--property=MemoryMax",
            "--property=CPUQuotaPerSecUSec",
        ])?;
        let (memory, cpus) = parse(&text, machine);
        Ok(Some(Resources {
            memory,
            cpus,
            host_memory: machine.0,
            host_cpus: machine.1,
            running: true,
            shared: false,
            live: true,
        }))
    }

    pub fn configure(limits: Limits) -> Result<()> {
        let machine = host()?;
        limits.check(machine)?;
        let [memory, cpu] = properties(limits, machine);
        systemctl(&["set-property", SLICE, &memory, &cpu]).map(drop)
    }

    #[test]
    fn limits_round_trip_and_the_highest_choice_is_unlimited() {
        let machine = (16 * 1024, 8);
        assert_eq!(
            parse("MemoryMax=infinity\nCPUQuotaPerSecUSec=infinity\n", machine),
            machine
        );
        assert_eq!(
            parse("MemoryMax=4294967296\nCPUQuotaPerSecUSec=2s\n", machine),
            (4096, 2)
        );
        assert_eq!(parse("CPUQuotaPerSecUSec=1.500000s", machine).1, 2);
        assert_eq!(parse("MemoryMax=99999999999999", machine).0, machine.0);
        assert_eq!(
            properties(Limits { memory: 4, cpus: 2 }, machine),
            ["MemoryMax=4096M", "CPUQuota=200%"]
        );
        assert_eq!(
            properties(
                Limits {
                    memory: 16,
                    cpus: 8
                },
                machine
            ),
            ["MemoryMax=infinity", "CPUQuota="]
        );
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    const HOST: (u64, u32) = (16_384, 8);
    const LIMITS: Limits = Limits { memory: 2, cpus: 4 };

    #[test]
    fn limits_stay_within_this_computer() {
        for (memory, cpus, ok) in [
            (1, 1, true),
            (16, 8, true),
            (0, 1, false),
            (17, 1, false),
            (1, 0, false),
            (1, 9, false),
        ] {
            assert_eq!(Limits { memory, cpus }.check(HOST).is_ok(), ok);
        }
        assert!(host().is_ok_and(|(memory, cpus)| memory > 0 && cpus > 0));
        assert!(serde_json::from_str::<Limits>(r#"{"memory":2,"cpus":4,"swap":1}"#).is_err());
    }

    #[test]
    fn wsl_limits_use_the_file_or_the_windows_defaults() {
        assert_eq!(wsl_limits("", HOST), (8192, 8));
        assert_eq!(
            wsl_limits("[wsl2]\r\nmemory=4GB # small\r\nprocessors = 2\r\n", HOST),
            (4096, 2)
        );
        assert_eq!(wsl_limits("\u{feff}[WSL2]\nMemory=512MB\n", HOST), (512, 8));
        assert_eq!(
            wsl_limits("[wsl2]\n#memory=1GB\nmemory=lots\nprocessors=0\n", HOST),
            (8192, 8)
        );
        assert_eq!(wsl_limits("[experimental]\nmemory=1GB\n", HOST), (8192, 8));
        assert_eq!(
            wsl_limits("[wsl2]\nmemory=64GB\nprocessors=32\n", HOST),
            HOST
        );
    }

    #[test]
    fn only_the_two_limits_change() {
        let before = "# mine\r\n[wsl2]\r\nswap=0\r\nmemory=8GB\r\nkernel=C:\\\\k\r\nMemory=9GB\r\n[experimental]\r\nautoMemoryReclaim=gradual\r\n";
        let after = with_limits(before, LIMITS);
        assert_eq!(after, "# mine\r\n[wsl2]\r\nmemory=2GB\r\nprocessors=4\r\nswap=0\r\nkernel=C:\\\\k\r\n[experimental]\r\nautoMemoryReclaim=gradual\r\n");
        assert_eq!(with_limits(&after, LIMITS), after);
        assert_eq!(
            with_limits("", LIMITS),
            "[wsl2]\r\nmemory=2GB\r\nprocessors=4\r\n"
        );
        assert_eq!(
            with_limits("[boot]\nx=1", LIMITS),
            "[boot]\nx=1\n[wsl2]\nmemory=2GB\nprocessors=4\n"
        );
        for text in ["", "[wsl2]", "[wsl2]\nmemory=1GB", before] {
            assert_eq!(wsl_limits(&with_limits(text, LIMITS), HOST), (2048, 4));
        }
    }
}
