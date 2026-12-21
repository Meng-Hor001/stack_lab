use super::{run_input, Result};

pub(super) fn run_create(socket: &str, args: &[String], environment: &[String]) -> Result<String> {
    let argv: Vec<_> = args.iter().map(String::as_str).collect();
    if environment.is_empty() {
        return run_input(socket, &argv, None);
    }
    let data = environment.join("\n") + "\n";
    #[cfg(not(windows))]
    {
        let mut argv = argv;
        argv.splice(1..1, ["--env-file", "/dev/stdin"]);
        run_input(socket, &argv, Some(data))
    }
    #[cfg(windows)]
    {
        if socket == super::desktop::wsl::SOCKET {
            let mut argv = argv;
            argv.splice(1..1, ["--env-file", "/dev/stdin"]);
            return run_input(socket, &argv, Some(data));
        }
        let dir = std::env::var_os("LOCALAPPDATA")
            .map(std::path::PathBuf::from)
            .filter(|path| path.is_absolute())
            .ok_or("Local application data directory unavailable.")?;
        with_env_file(&dir, &data, argv, |args| run_input(socket, args, None))
    }
}

// Use the user's profile instead of a potentially shared system temp directory.
#[cfg(any(windows, test))]
fn with_env_file(
    dir: &std::path::Path,
    data: &str,
    argv: Vec<&str>,
    create: impl FnOnce(&[&str]) -> Result<String>,
) -> Result<String> {
    use std::io::Write;
    let path = dir.join(format!("stacklab-{}.env", uuid::Uuid::new_v4()));
    let name = path.to_str().ok_or("Unsupported environment file path.")?;
    let mut options = std::fs::OpenOptions::new();
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut file = options
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|_| "Cannot create the temporary environment file.")?;
    let result = file
        .write_all(data.as_bytes())
        .map_err(|_| String::from("Cannot write the temporary environment file."))
        .and_then(|_| {
            let mut args = argv;
            args.splice(1..1, ["--env-file", name]);
            create(&args)
        });
    drop(file);
    std::fs::remove_file(&path).map_err(|_| format!("Could not remove {name}. Delete this environment file and refresh containers before retrying."))?;
    result
}

#[test]
fn environment_file_lifetime() {
    let dir = std::env::temp_dir().join(uuid::Uuid::new_v4().to_string());
    std::fs::create_dir(&dir).unwrap();
    let data = "MODE=hello world\nEMPTY=\nVALUE=a=b中\n";
    for outcome in [Ok("id".to_string()), Err("failed".to_string())] {
        let result = with_env_file(&dir, data, vec!["create", "image", "--env-file"], |args| {
            let path = args[2];
            assert_eq!(args, ["create", "--env-file", path, "image", "--env-file"]);
            assert_eq!(std::fs::read_to_string(path).unwrap(), data);
            outcome.clone()
        });
        assert_eq!(result, outcome);
        assert_eq!(dir.read_dir().unwrap().count(), 0);
    }
    std::fs::remove_dir(dir).unwrap();
}
