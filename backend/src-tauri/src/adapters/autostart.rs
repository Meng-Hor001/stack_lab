//! Opens StackLab, minimized, when the user signs in. Only the current user's settings change.
use crate::domain::Result;
use std::path::PathBuf;

/// The argument that tells StackLab to open minimized.
pub const BACKGROUND: &str = "--background";
const FAILED: &str = "Could not change the startup setting. Check your permissions and try again.";

fn program() -> Result<PathBuf> {
    // An AppImage runs from a temporary mount, so register the file the user opened.
    #[cfg(target_os = "linux")]
    if let Some(image) = std::env::var_os("APPIMAGE")
        .map(PathBuf::from)
        .filter(|path| path.is_absolute() && path.is_file())
    {
        return Ok(image);
    }
    std::env::current_exe().map_err(|_| "Could not find the StackLab program.".into())
}

#[cfg(any(target_os = "linux", test))]
fn desktop_entry(program: &str) -> Result<String> {
    if program.contains(['\n', '\r']) {
        return Err("StackLab is in a folder that cannot be used at startup.".into());
    }
    // The desktop entry format escapes the string first and the quoted argument second.
    let mut quoted = String::new();
    for c in program.chars() {
        match c {
            '\\' => quoted.push_str("\\\\\\\\"),
            '"' | '`' | '$' => {
                quoted.push_str("\\\\");
                quoted.push(c);
            }
            '%' => quoted.push_str("%%"),
            _ => quoted.push(c),
        }
    }
    Ok(format!("[Desktop Entry]\nType=Application\nName=StackLab\nExec=\"{quoted}\" {BACKGROUND}\nTerminal=false\nX-GNOME-Autostart-enabled=true\n"))
}

#[cfg(any(target_os = "macos", test))]
fn launch_agent(program: &str) -> String {
    let path = program
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;");
    format!("<?xml version=\"1.0\" encoding=\"UTF-8\"?>\n<!DOCTYPE plist PUBLIC \"-//Apple//DTD PLIST 1.0//EN\" \"http://www.apple.com/DTDs/PropertyList-1.0.dtd\">\n<plist version=\"1.0\"><dict>\n<key>Label</key><string>dev.stacklab.desktop</string>\n<key>ProgramArguments</key><array><string>{path}</string><string>{BACKGROUND}</string></array>\n<key>RunAtLoad</key><true/>\n<key>ProcessType</key><string>Interactive</string>\n</dict></plist>\n")
}

#[cfg(not(windows))]
mod files {
    use super::{program, FAILED};
    use crate::domain::Result;
    use std::{
        io::ErrorKind,
        path::{Path, PathBuf},
    };

    fn location() -> Result<PathBuf> {
        let folder = |name: &str| {
            std::env::var_os(name)
                .map(PathBuf::from)
                .filter(|path| path.is_absolute())
        };
        #[cfg(target_os = "linux")]
        let (base, file) = (
            folder("XDG_CONFIG_HOME").or_else(|| folder("HOME").map(|home| home.join(".config"))),
            "autostart/dev.stacklab.desktop",
        );
        #[cfg(target_os = "macos")]
        let (base, file) = (
            folder("HOME"),
            "Library/LaunchAgents/dev.stacklab.desktop.plist",
        );
        Ok(base.ok_or("Home directory unavailable.")?.join(file))
    }

    pub fn enabled() -> Result<bool> {
        Ok(on(&location()?))
    }

    /// Desktops turn an entry off by adding `Hidden=true` or their own key.
    pub fn on(file: &Path) -> bool {
        std::fs::read_to_string(file).is_ok_and(|text| {
            !text.lines().map(str::trim).any(|line| {
                line.eq_ignore_ascii_case("Hidden=true")
                    || line.eq_ignore_ascii_case("X-GNOME-Autostart-enabled=false")
            })
        })
    }

    pub fn write(file: &Path, text: Option<&str>) -> Result<()> {
        let Some(text) = text else {
            return match std::fs::remove_file(file) {
                Err(error) if error.kind() != ErrorKind::NotFound => Err(FAILED.into()),
                _ => Ok(()),
            };
        };
        std::fs::create_dir_all(file.parent().ok_or(FAILED)?).map_err(|_| FAILED)?;
        std::fs::write(file, text).map_err(|_| FAILED.into())
    }

    pub fn set(on: bool) -> Result<()> {
        let program = program()?;
        let program = program
            .to_str()
            .ok_or("StackLab is in a folder that cannot be used at startup.")?;
        #[cfg(target_os = "linux")]
        let text = super::desktop_entry(program)?;
        #[cfg(target_os = "macos")]
        let text = super::launch_agent(program);
        write(&location()?, on.then_some(text.as_str()))
    }
}
#[cfg(not(windows))]
pub use files::{enabled, set};

#[cfg(windows)]
mod registry {
    use super::{program, BACKGROUND, FAILED};
    use crate::domain::Result;
    use std::{
        os::windows::process::CommandExt,
        process::{Command, Stdio},
    };

    const KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";

    fn reg(args: &[&str]) -> Result<bool> {
        let root = std::env::var_os("SystemRoot")
            .map(std::path::PathBuf::from)
            .filter(|path| path.is_absolute())
            .ok_or("Windows system directory unavailable.")?;
        Command::new(root.join("System32").join("reg.exe"))
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .creation_flags(0x08000000)
            .status()
            .map(|status| status.success())
            .map_err(|_| FAILED.into())
    }

    pub fn enabled() -> Result<bool> {
        reg(&["query", KEY, "/v", "StackLab"])
    }

    pub fn set(on: bool) -> Result<()> {
        if !on {
            return if !enabled()? || reg(&["delete", KEY, "/v", "StackLab", "/f"])? {
                Ok(())
            } else {
                Err(FAILED.into())
            };
        }
        let program = program()?;
        let value = format!("\"{}\" {BACKGROUND}", program.to_str().ok_or(FAILED)?);
        if reg(&[
            "add", KEY, "/v", "StackLab", "/t", "REG_SZ", "/d", &value, "/f",
        ])? {
            Ok(())
        } else {
            Err(FAILED.into())
        }
    }
}
#[cfg(windows)]
pub use registry::{enabled, set};

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn startup_entries_quote_the_program() {
        let entry = desktop_entry("/opt/My Apps/$stack%lab").unwrap();
        assert!(entry.contains("Exec=\"/opt/My Apps/\\\\$stack%%lab\" --background\n"));
        assert!(desktop_entry("/opt/a\nExec=other").is_err());
        let agent = launch_agent("/Applications/A&B.app/stacklab");
        assert!(agent.contains("<string>/Applications/A&amp;B.app/stacklab</string>"));
    }

    #[cfg(not(windows))]
    #[test]
    fn startup_file_turns_on_and_off() {
        let dir = tempfile::tempdir().unwrap();
        let file = dir.path().join("autostart/stacklab.desktop");
        assert!(!files::on(&file));
        files::write(&file, None).unwrap();
        files::write(&file, Some(&desktop_entry("/usr/bin/stacklab").unwrap())).unwrap();
        assert!(files::on(&file));
        files::write(&file, Some("[Desktop Entry]\nHidden=true\n")).unwrap();
        assert!(!files::on(&file));
        files::write(&file, None).unwrap();
        assert!(!file.exists());
    }
}
