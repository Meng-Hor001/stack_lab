//! Plain-language reasons why a stopped container failed.
//!
//! Only facts the engine and this computer report are used. A cause is named
//! only when the facts point to it; otherwise the card asks for the logs.
use serde::Serialize;

/// What a user sees on a failed container: a table label, a title and the next step.
#[derive(Clone, Debug, PartialEq, Serialize)]
pub struct Diagnosis {
    pub short: String,
    pub title: String,
    pub detail: String,
}

/// A host folder that a container mounts, as seen on this computer.
#[derive(Clone, Debug, PartialEq)]
pub enum Folder {
    Missing,
    Empty {
        root_owned: bool,
    },
    /// Has content, cannot be read, or is not on this computer.
    Fine,
}

/// How a container came to its end.
#[derive(Clone, Copy, Debug, PartialEq)]
pub enum End {
    /// Somebody stopped it, in StackLab, Docker or a terminal.
    Asked,
    ByItself,
    /// The engine no longer remembers.
    Unknown,
}

/// A normal stop is not a failure: 0, Ctrl+C (130) and SIGTERM (143).
pub fn normal(exit_code: i64) -> bool {
    matches!(exit_code, 0 | 130 | 143)
}

pub struct Facts<'a> {
    pub end: End,
    pub state: &'a str,
    pub exit_code: i64,
    pub oom_killed: bool,
    pub error: &'a str,
    pub privileged: bool,
    /// The engine runs without root, so privileged containers get no real root.
    pub rootless: bool,
    /// Stopped within a few seconds of starting.
    pub quick: bool,
    /// Bind mounts as (host folder, path in the container, what the host folder holds).
    pub binds: Vec<(&'a str, &'a str, Folder)>,
}

fn found(short: &str, title: &str, detail: String) -> Option<Diagnosis> {
    Some(Diagnosis {
        short: short.into(),
        title: title.into(),
        detail,
    })
}

pub fn diagnose(f: &Facts) -> Option<Diagnosis> {
    // Many programs answer a stop request with an error code, such as 1.
    let fine = normal(f.exit_code) || f.end == End::Asked;
    if f.state != "exited" || (fine && !f.oom_killed) {
        return None;
    }
    if f.oom_killed {
        return found("Out of memory", "It ran out of memory",
            "The system stopped it because it used more memory than allowed. Raise the container's memory limit, or the engine's limit in Settings → Resources.".into());
    }
    if f.error.contains("exec format error") {
        return found("Wrong CPU", "The image is for a different CPU",
            "This image was built for another processor type. Use an image or tag built for this computer.".into());
    }
    if let Some((host, target, _)) = f
        .binds
        .iter()
        .find(|(_, _, folder)| *folder == Folder::Missing)
    {
        return found("Missing folder", "A mounted folder is missing",
            format!("{host} does not exist on this computer, so {target} cannot be mounted. Create the folder or correct the path."));
    }
    // Name every empty folder: the one that matters is not always the first.
    let empty: Vec<_> = f
        .binds
        .iter()
        .filter(|(_, _, folder)| matches!(folder, Folder::Empty { .. }))
        .collect();
    if !empty.is_empty() {
        let root = empty
            .iter()
            .any(|(_, _, folder)| *folder == Folder::Empty { root_owned: true });
        let list = empty
            .iter()
            .map(|(host, target, _)| format!("{host} → {target}"))
            .collect::<Vec<_>>()
            .join(", ");
        let (title, intro) = if empty.len() == 1 {
            (
                "A mounted folder is empty",
                format!("This folder has no files: {list}."),
            )
        } else {
            (
                "Mounted folders are empty",
                format!("These {} folders have no files: {list}.", empty.len()),
            )
        };
        return found("Empty folder", title, format!("{intro} If the app expects files there, such as configuration or certificates, add them.{}",
            if root { " A folder that belongs to root was usually created by Docker because it did not exist." } else { "" }));
    }
    if f.privileged && f.rootless && f.quick {
        return found("Needs root", "It needs a rootful engine",
            "It asks for full system access (privileged), but this engine runs without root, so it stopped right away. Run it on Local Docker instead.".into());
    }
    // It worked for a while and nobody knows how it ended, so do not call it a failure.
    if f.end == End::Unknown && !f.quick && !matches!(f.exit_code, 126 | 127 | 139) {
        return None;
    }
    let (short, title, detail) = match f.exit_code {
        126 => ("Cannot run", "The start command cannot run", "The command exists in the image but is not executable. Check the command and the file permissions in the image."),
        127 => ("Not found", "The start command was not found", "The image has no such command. Check the command or entrypoint spelling, or whether the image includes the program."),
        137 => ("Killed", "It was force-stopped", "It received SIGKILL, usually from a forced stop or because the system ran out of memory."),
        139 => ("Crashed", "The program crashed", "It stopped with a segmentation fault. The image may not match this computer, or the program has a bug."),
        _ => return found("Failed", &format!("It stopped with exit code {}", f.exit_code),
            "The program reported an error. Its last log lines usually say why.".into()),
    };
    found(short, title, detail.into())
}

/// Seconds between two engine timestamps of the same day and zone, such as
/// `2026-12-21T15:28:33.752939836Z`. None when they cannot be compared.
pub fn seconds_between(start: &str, end: &str) -> Option<f64> {
    fn split(t: &str) -> Option<(&str, f64, &str)> {
        let (date, rest) = t.split_once('T')?;
        let zone_at = rest.find(['Z', '+', '-'])?;
        let (clock, zone) = rest.split_at(zone_at);
        let mut parts = clock.split(':');
        let h: f64 = parts.next()?.parse().ok()?;
        let m: f64 = parts.next()?.parse().ok()?;
        let s: f64 = parts.next()?.parse().ok()?;
        Some((date, h * 3600.0 + m * 60.0 + s, zone))
    }
    let (d1, s1, z1) = split(start)?;
    let (d2, s2, z2) = split(end)?;
    (d1 == d2 && z1 == z2 && s2 >= s1).then_some(s2 - s1)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn facts(exit_code: i64) -> Facts<'static> {
        Facts {
            end: End::ByItself,
            state: "exited",
            exit_code,
            oom_killed: false,
            error: "",
            privileged: false,
            rootless: true,
            quick: false,
            binds: vec![],
        }
    }

    #[test]
    fn normal_stops_and_running_containers_have_no_card() {
        for code in [0, 130, 143] {
            assert_eq!(diagnose(&facts(code)), None);
        }
        assert_eq!(
            diagnose(&Facts {
                state: "running",
                ..facts(1)
            }),
            None
        );
    }

    #[test]
    fn a_requested_stop_is_not_a_failure() {
        let after = |end, exit_code| Facts {
            end,
            ..facts(exit_code)
        };
        // Consul and the Stripe command line end with 1 after a normal stop.
        for code in [1, 2, 137] {
            assert_eq!(diagnose(&after(End::Asked, code)), None);
            assert_eq!(diagnose(&after(End::Unknown, code)), None);
            assert!(diagnose(&after(End::ByItself, code)).is_some());
        }
        assert!(diagnose(&after(End::Unknown, 127)).is_some());
        let quick = Facts {
            quick: true,
            ..after(End::Unknown, 1)
        };
        assert_eq!(diagnose(&quick).unwrap().short, "Failed");
        let memory = Facts {
            oom_killed: true,
            ..after(End::Asked, 137)
        };
        assert_eq!(diagnose(&memory).unwrap().short, "Out of memory");
    }

    #[test]
    fn the_cases_from_real_containers() {
        // Kafka: certificates folder created empty by Docker.
        let kafka = Facts {
            binds: vec![(
                "/srv/kafka-certs",
                "/etc/kafka/certs",
                Folder::Empty { root_owned: true },
            )],
            ..facts(1)
        };
        let card = diagnose(&kafka).unwrap();
        assert_eq!(card.short, "Empty folder");
        assert!(
            card.detail.contains("/srv/kafka-certs") && card.detail.contains("belongs to root")
        );
        // NiFi: several empty folders are all named, not just the first.
        let nifi = Facts {
            binds: vec![
                (
                    "/srv/drivers",
                    "/opt/drivers",
                    Folder::Empty { root_owned: true },
                ),
                ("/srv/data", "/opt/data", Folder::Fine),
                ("/srv/conf", "/opt/conf", Folder::Empty { root_owned: true }),
            ],
            ..facts(2)
        };
        let card = diagnose(&nifi).unwrap();
        assert_eq!(card.title, "Mounted folders are empty");
        assert!(card.detail.contains("/srv/drivers → /opt/drivers"));
        assert!(
            card.detail.contains("/srv/conf → /opt/conf") && !card.detail.contains("/srv/data")
        );
        // Redroid: privileged on a rootless engine, stopped at once with 129.
        let android = Facts {
            privileged: true,
            quick: true,
            ..facts(129)
        };
        assert_eq!(diagnose(&android).unwrap().short, "Needs root");
        assert_eq!(
            diagnose(&Facts {
                rootless: false,
                ..android
            })
            .unwrap()
            .short,
            "Failed"
        );
        // Memory wins over everything else, even with a normal-looking code.
        assert_eq!(
            diagnose(&Facts {
                oom_killed: true,
                ..facts(0)
            })
            .unwrap()
            .short,
            "Out of memory"
        );
        assert_eq!(
            diagnose(&Facts {
                binds: vec![("/x", "/y", Folder::Missing)],
                ..facts(1)
            })
            .unwrap()
            .short,
            "Missing folder"
        );
        assert_eq!(
            diagnose(&Facts {
                binds: vec![("/x", "/y", Folder::Fine)],
                ..facts(127)
            })
            .unwrap()
            .short,
            "Not found"
        );
        assert_eq!(
            diagnose(&Facts {
                error: "exec /app: exec format error",
                ..facts(1)
            })
            .unwrap()
            .short,
            "Wrong CPU"
        );
    }

    #[test]
    fn durations_only_compare_like_timestamps() {
        let t = |a, b| seconds_between(a, b);
        assert_eq!(
            t("2026-12-21T15:28:33.75Z", "2026-12-21T15:28:33.80Z").map(|s| (s * 100.0).round()),
            Some(5.0)
        );
        assert_eq!(
            t("2026-12-21T15:28:33Z", "2026-12-21T16:28:33Z"),
            Some(3600.0)
        );
        assert_eq!(
            t("2026-12-21T15:28:33+07:00", "2026-12-21T15:28:34+07:00"),
            Some(1.0)
        );
        assert_eq!(t("2026-12-21T15:28:33Z", "2026-12-22T15:28:33Z"), None);
        assert_eq!(t("0001-01-01T00:00:00Z", "garbage"), None);
    }
}
