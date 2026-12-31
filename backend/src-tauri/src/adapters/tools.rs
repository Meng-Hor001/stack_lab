use super::{backup::valid_name, run, volume::IMAGE, Docker};
use crate::domain::{valid_id, Result};
use serde_json::{json, Value};

pub fn valid_path(path: &str) -> bool {
    path.starts_with('/')
        && path.len() <= 4096
        && !path.chars().any(char::is_control)
        && (path == "/" || path[1..].split('/').all(|p| !matches!(p, "" | "." | "..")))
}

// Positional parameters keep file names out of the shell program.
const LIST: &str = r#"
cd "$1" || exit 1
[ -r . ] || exit 1
for f in .[!.]* ..?* *; do
  if [ -L "$f" ]; then t=link
  elif [ -d "$f" ]; then t=directory
  elif [ -f "$f" ]; then t=file
  elif [ -e "$f" ]; then t=special
  else continue
  fi
  printf '%s\000%s\000' "$t" "$f"
done
"#;
const PREVIEW: &str = r#"
[ -f "$1" ] && [ ! -L "$1" ] || exit 1
printf '<'
head -c 65537 "$1" || exit 1
printf '>'
"#;

fn entries(raw: &str) -> Value {
    let mut data = raw.split_terminator('\0');
    let mut rows = Vec::new();
    while let (Some(kind), Some(name)) = (data.next(), data.next()) {
        if name.is_empty()
            || name.contains('/')
            || name.chars().any(char::is_control)
            || matches!(name, "." | "..")
        {
            continue;
        }
        rows.push(json!({"kind":kind,"name":name}));
    }
    json!({"entries":rows})
}

fn text(raw: &str) -> Result<Value> {
    let text = raw
        .strip_prefix('<')
        .and_then(|s| s.strip_suffix('>'))
        .ok_or("Unable to preview file.")?;
    if text.contains('\0') {
        return Err("Binary file. Only text previews are supported.".into());
    }
    let end = text.floor_char_boundary(65536.min(text.len()));
    Ok(json!({"text":&text[..end],"truncated":end<text.len()}))
}

impl Docker {
    pub fn tool(&self, id: &str, server: &str, operation: &str, path: &str) -> Result<Value> {
        if server != self.server || !valid_id(id) || !valid_path(path) {
            return Err("Target changed. Refresh the container list.".into());
        }
        let row = self
            .inspect(&[id])?
            .pop()
            .filter(|r| r.id == id && r.state == "running")
            .ok_or("Select a running container and refresh.")?;
        self.verify()?;
        if operation == "terminal" {
            return self.terminal(id);
        }
        let script = match operation {
            "list" => LIST,
            "preview" => PREVIEW,
            _ => return Err("Unknown operation.".into()),
        };
        let raw = run(&self.socket,&["exec",id,"/bin/sh","-c",script,"stacklab",path])
            .map_err(|_|"Cannot read this path. Check permissions and availability of /bin/sh and head in the container.")?;
        if !self
            .inspect(&[id])?
            .iter()
            .any(|r| r.id == id && r.state == "running" && r.started == row.started)
        {
            return Err("Container changed. Reload the file browser.".into());
        }
        self.verify()?;
        if operation == "list" {
            return Ok(entries(&raw));
        }
        text(&raw)
    }

    /// Reads a folder or a text file of a volume. A short-lived container without a network
    /// mounts the volume read-only, so nothing in it can change.
    pub fn volume_files(&self, name: &str, operation: &str, path: &str) -> Result<Value> {
        if !valid_name(name) || !valid_path(path) {
            return Err("Invalid volume or path.".into());
        }
        let script = match operation {
            "list" => LIST,
            "preview" => PREVIEW,
            _ => return Err("Unknown operation.".into()),
        };
        self.verify()?;
        // Mounting a missing volume would create it.
        let found = run(
            &self.socket,
            &["volume", "inspect", "--format", "{{.Name}}", "--", name],
        )
        .map_err(|_| "The volume no longer exists. Refresh the list.")?;
        if found != name {
            return Err("The volume changed. Refresh the list.".into());
        }
        run(
            &self.socket,
            &["image", "inspect", "--format", "{{.Id}}", IMAGE],
        )
        .map_err(|_| "Download alpine:3.21 first. StackLab uses it to read volumes.")?;
        let mount = format!("type=volume,src={name},dst=/data,volume-nocopy,readonly");
        let inside = format!("/data{}", if path == "/" { "" } else { path });
        let raw = run(
            &self.socket,
            &[
                "run",
                "--rm",
                "--pull=never",
                "--network=none",
                "--read-only",
                "--cap-drop=ALL",
                "--cap-add=DAC_READ_SEARCH",
                "--security-opt=no-new-privileges",
                "--mount",
                &mount,
                "--entrypoint",
                "/bin/sh",
                IMAGE,
                "-c",
                script,
                "stacklab",
                &inside,
            ],
        )
        .map_err(|_| "Cannot read this path. It may have changed. Reload the files.")?;
        self.verify()?;
        if operation == "list" {
            Ok(entries(&raw))
        } else {
            text(&raw)
        }
    }

    #[cfg(target_os = "linux")]
    fn terminal(&self, id: &str) -> Result<Value> {
        use std::process::Command;
        let (program, prefix) = [
            ("/usr/bin/kitty", &["--title", "StackLab container"][..]),
            ("/usr/bin/gnome-terminal", &["--"][..]),
            ("/usr/bin/konsole", &["-e"][..]),
            ("/usr/bin/xterm", &["-e"][..]),
        ]
        .into_iter()
        .find(|(p, _)| std::path::Path::new(p).is_file())
        .ok_or("Install Kitty, GNOME Terminal, Konsole or xterm.")?;
        let mut child = Command::new(program)
            .args(prefix)
            .args([
                "/usr/bin/env",
                "-u",
                "DOCKER_CONTEXT",
                "-u",
                "DOCKER_HOST",
                "-u",
                "DOCKER_TLS_VERIFY",
                "-u",
                "DOCKER_TLS",
                "/usr/bin/docker",
                "--host",
                &self.socket,
                "exec",
                "-it",
                id,
                "/bin/sh",
            ])
            .spawn()
            .map_err(|_| "Could not open the terminal.")?;
        std::thread::spawn(move || {
            let _ = child.wait();
        });
        Ok(json!({}))
    }
    #[cfg(not(target_os = "linux"))]
    fn terminal(&self, _: &str) -> Result<Value> {
        Err("Terminal launch is available on Linux.".into())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn directory_names_are_data() {
        assert!(valid_path("/a b/$(test)"));
        for path in ["/../etc", "/a//b", "relative", "/x\nfoo"] {
            assert!(!valid_path(path));
        }
        let parsed = entries("directory\0abc\0file\0a b\0link\0../bad\0");
        assert_eq!(parsed["entries"].as_array().unwrap().len(), 2);
    }
    #[cfg(unix)]
    #[test]
    fn scripts_list_hidden_files_and_preserve_whitespace() {
        let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
        std::fs::create_dir(&dir).unwrap();
        let file = dir.join(".a $1");
        std::fs::write(&file, "  text\n").unwrap();
        let call = |script: &str, path: &std::path::Path| {
            let out = std::process::Command::new("/bin/sh")
                .args(["-c", script, "stacklab"])
                .arg(path)
                .output()
                .unwrap();
            assert!(out.status.success());
            String::from_utf8(out.stdout).unwrap()
        };
        assert_eq!(entries(&call(LIST, &dir))["entries"][0]["name"], ".a $1");
        assert_eq!(call(PREVIEW, &file), "<  text\n>");
        std::fs::remove_file(file).unwrap();
        std::fs::remove_dir(dir).unwrap();
    }
}
