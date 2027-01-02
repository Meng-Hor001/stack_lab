//! Finds the Docker that is already on a Windows or Mac computer: Docker Desktop, OrbStack,
//! Colima, Rancher Desktop or any other that the `docker` command uses.
use serde_json::Value;
use std::path::{Path, PathBuf};

pub const MISSING: &str = "Docker is not installed on this computer.";
pub const ASLEEP: &str =
    "Docker is not running. Start Docker Desktop with Linux containers, then refresh.";

#[cfg(windows)]
pub const PROGRAMS: &[&str] = &[
    "ProgramFiles|Docker/Docker/resources/bin/docker.exe",
    "LOCALAPPDATA|Programs/DockerDesktop/resources/bin/docker.exe",
];
#[cfg(not(windows))]
pub const PROGRAMS: &[&str] = &[
    "|/Applications/Docker.app/Contents/Resources/bin/docker",
    "HOME|.docker/bin/docker",
    "|/usr/local/bin/docker",
    "|/opt/homebrew/bin/docker",
    "HOME|.orbstack/bin/docker",
    "HOME|.rd/bin/docker",
];

/// Desktop launchers may not inherit the interactive shell's PATH, so known places come first.
pub fn program(
    places: &[&str],
    name: &str,
    var: impl Fn(&str) -> Option<std::ffi::OsString>,
) -> Option<PathBuf> {
    let known = places.iter().filter_map(|place| {
        let (root, file) = place.split_once('|')?;
        if root.is_empty() {
            return Some(PathBuf::from(file));
        }
        Some(PathBuf::from(var(root)?).join(file))
    });
    let path = var("PATH").unwrap_or_default();
    let listed = std::env::split_paths(&path).map(|dir| dir.join(name));
    known
        .chain(listed)
        .find(|file| file.is_absolute() && file.is_file())
}

pub fn installed() -> Option<PathBuf> {
    let name = if cfg!(windows) {
        "docker.exe"
    } else {
        "docker"
    };
    program(PROGRAMS, name, |key| std::env::var_os(key))
}

/// The endpoint that a plain `docker` command uses. None for the default one.
fn current(home: &Path) -> Option<String> {
    use sha2::{Digest, Sha256};
    let read = |path: PathBuf| -> Option<Value> {
        serde_json::from_slice(&std::fs::read(path).ok()?).ok()
    };
    let folder = home.join(".docker");
    let config = read(folder.join("config.json"))?;
    let name = config["currentContext"].as_str()?;
    let hash: String = Sha256::digest(name.as_bytes())
        .iter()
        .map(|b| format!("{b:02x}"))
        .collect();
    let meta = read(folder.join("contexts/meta").join(hash).join("meta.json"))?;
    meta["Endpoints"]["docker"]["Host"]
        .as_str()
        .map(str::to_owned)
}

const PIPE: &str = "npipe:////./pipe/";

/// The first endpoint that answers. Contexts on other computers are skipped.
/// Without an answer, the first one, so that its error can be shown.
pub fn endpoint(home: &Path, windows: bool, answers: impl Fn(&str) -> bool) -> String {
    let scheme = if windows { PIPE } else { "unix:///" };
    let usual: Vec<String> = if windows {
        ["dockerDesktopLinuxEngine", "docker_engine"]
            .map(|name| format!("{PIPE}{name}"))
            .into()
    } else {
        let own = [
            ".docker/run/docker.sock",
            ".orbstack/run/docker.sock",
            ".colima/default/docker.sock",
            ".rd/docker.sock",
        ]
        .map(|file| format!("unix://{}", home.join(file).display()));
        let mut all = Vec::from(own);
        all.insert(1, "unix:///var/run/docker.sock".into());
        all
    };
    let all: Vec<String> = current(home)
        .filter(|host| host.starts_with(scheme))
        .into_iter()
        .chain(usual)
        .collect();
    all.iter()
        .find(|host| answers(host))
        .unwrap_or(&all[0])
        .clone()
}

/// The Docker of this computer, for the profile "Local Docker".
pub fn local() -> crate::domain::Result<String> {
    let home = std::env::var_os(if cfg!(windows) { "USERPROFILE" } else { "HOME" })
        .map(PathBuf::from)
        .filter(|home| home.is_absolute())
        .ok_or("Home directory unavailable.")?;
    #[cfg(windows)]
    {
        // Opening a pipe to test it would use up a connection, so read the list of pipes.
        let pipes: Vec<_> = std::fs::read_dir(r"\\.\pipe\")
            .into_iter()
            .flatten()
            .filter_map(|entry| entry.ok()?.file_name().into_string().ok())
            .collect();
        Ok(endpoint(&home, true, |host| {
            host.strip_prefix(PIPE)
                .is_some_and(|name| pipes.iter().any(|pipe| pipe.eq_ignore_ascii_case(name)))
        }))
    }
    #[cfg(not(windows))]
    {
        // A socket file stays behind after its Docker stops. Then nobody answers.
        Ok(endpoint(&home, false, |host| {
            host.strip_prefix("unix://")
                .is_some_and(|file| std::os::unix::net::UnixStream::connect(file).is_ok())
        }))
    }
}

/// Why this computer's Docker cannot be reached, when it has a simple answer.
pub fn problem(socket: &str) -> Option<&'static str> {
    let gone = match local() {
        #[cfg(windows)]
        Ok(_) => !std::fs::read_dir(r"\\.\pipe\")
            .into_iter()
            .flatten()
            .flatten()
            .any(|entry| {
                socket
                    .strip_prefix(PIPE)
                    .is_some_and(|name| entry.file_name().eq_ignore_ascii_case(name))
            }),
        #[cfg(not(windows))]
        Ok(_) => socket
            .strip_prefix("unix://")
            .is_none_or(|file| std::os::unix::net::UnixStream::connect(file).is_err()),
        Err(_) => false,
    };
    // Windows talks to Docker through its command, so it needs both.
    if (gone || cfg!(windows)) && installed().is_none() {
        return Some(MISSING);
    }
    gone.then_some(ASLEEP)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn context(home: &Path, name: &str, host: &str) {
        use sha2::{Digest, Sha256};
        let hash = format!("{:x}", Sha256::digest(name.as_bytes()));
        let meta = home.join(".docker/contexts/meta").join(hash);
        std::fs::create_dir_all(&meta).unwrap();
        let config = serde_json::json!({ "currentContext": name }).to_string();
        std::fs::write(home.join(".docker/config.json"), config).unwrap();
        let data = serde_json::json!({"Name": name, "Endpoints": {"docker": {"Host": host}}});
        std::fs::write(meta.join("meta.json"), data.to_string()).unwrap();
    }

    #[test]
    fn the_docker_in_use_is_found() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path();
        let at = |file: &str| format!("unix://{}", home.join(file).display());
        // Nothing runs yet. The usual place is named in the error.
        assert_eq!(
            endpoint(home, false, |_| false),
            at(".docker/run/docker.sock")
        );
        // A file left behind by Docker Desktop does not hide a running OrbStack.
        let orb = at(".orbstack/run/docker.sock");
        assert_eq!(endpoint(home, false, |host| host == orb), orb);
        // The context of the docker command wins, also in an unusual place.
        context(
            home,
            "colima-work",
            "unix:///Users/me/.colima/work/docker.sock",
        );
        assert_eq!(
            endpoint(home, false, |_| true),
            "unix:///Users/me/.colima/work/docker.sock"
        );
        assert_eq!(endpoint(home, false, |host| host == orb), orb);
        // Another computer is never used by mistake.
        context(home, "server", "ssh://me@example.com");
        assert_eq!(
            endpoint(home, false, |_| true),
            at(".docker/run/docker.sock")
        );
    }

    #[test]
    fn windows_prefers_linux_containers_and_finds_both_pipes() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path();
        let linux = "npipe:////./pipe/dockerDesktopLinuxEngine";
        let old = "npipe:////./pipe/docker_engine";
        assert_eq!(endpoint(home, true, |_| true), linux);
        assert_eq!(endpoint(home, true, |host| host == old), old);
        context(home, "desktop-linux", linux);
        assert_eq!(endpoint(home, true, |_| true), linux);
    }

    #[test]
    fn docker_is_found_in_known_places_then_in_path() {
        let dir = tempfile::tempdir().unwrap();
        let (known, other) = (dir.path().join("known"), dir.path().join("other"));
        for folder in [&known, &other] {
            std::fs::create_dir(folder).unwrap();
            std::fs::write(folder.join("docker"), "").unwrap();
        }
        let find = |places: &[&str]| {
            program(places, "docker", |key| match key {
                "KNOWN" => Some(known.clone().into()),
                "PATH" => Some(other.clone().into()),
                _ => None,
            })
        };
        assert_eq!(find(&["KNOWN|docker"]), Some(known.join("docker")));
        assert_eq!(
            find(&["KNOWN|no", "GONE|docker"]),
            Some(other.join("docker"))
        );
        assert_eq!(program(&["KNOWN|docker"], "docker", |_| None), None);
    }
}
