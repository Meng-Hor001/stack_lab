//! Moves archive data between a file and a Docker command.
use super::Result;
use std::{
    fs::File,
    io,
    process::{Child, Command, Stdio},
    thread::JoinHandle,
};

const FAILED: &str = "Could not read or write the archive. Check free disk space.";

/// Docker programs on this system use the file directly. wsl.exe does not keep the
/// position of an inherited file, so its data goes through a pipe instead.
pub(super) struct Relay {
    file: Option<File>,
    save: bool,
    copy: Option<JoinHandle<io::Result<u64>>>,
}

impl Relay {
    pub fn attach(command: &mut Command, socket: &str, file: File, save: bool) -> Self {
        Self::connect(command, file, save, socket.starts_with("wsl://"))
    }

    fn connect(command: &mut Command, file: File, save: bool, pipe: bool) -> Self {
        let (stream, file) = if pipe {
            (Stdio::piped(), Some(file))
        } else {
            (Stdio::from(file), None)
        };
        if save {
            command.stdin(Stdio::null()).stdout(stream);
        } else {
            command.stdin(stream).stdout(Stdio::null());
        }
        Self {
            file,
            save,
            copy: None,
        }
    }

    /// Call once after the command starts.
    pub fn start(&mut self, child: &mut Child) {
        let Some(mut file) = self.file.take() else {
            return;
        };
        self.copy = if self.save {
            child
                .stdout
                .take()
                .map(|mut from| std::thread::spawn(move || io::copy(&mut from, &mut file)))
        } else {
            child
                .stdin
                .take()
                .map(|mut to| std::thread::spawn(move || io::copy(&mut file, &mut to)))
        };
    }

    /// Call after the command succeeds. The archive is complete only once this returns.
    pub fn finish(self) -> Result<()> {
        match self.copy.map(JoinHandle::join) {
            None | Some(Ok(Ok(_))) => Ok(()),
            _ => Err(FAILED.into()),
        }
    }
}

#[cfg(unix)]
#[test]
fn archives_keep_the_file_position_with_and_without_a_pipe() {
    use std::io::{Read, Seek, SeekFrom, Write};
    let data: Vec<u8> = (0..300_000u32).map(|n| (n % 251) as u8).collect();
    for pipe in [false, true] {
        let mut file = tempfile::tempfile().unwrap();
        file.write_all(b"header--").unwrap();
        let mut source = tempfile::tempfile().unwrap();
        source.write_all(&data).unwrap();
        source.seek(SeekFrom::Start(0)).unwrap();
        // Save writes after the header.
        let mut command = Command::new("cat");
        let mut relay = Relay::connect(&mut command, file.try_clone().unwrap(), true, pipe);
        let mut child = command.stdin(source).spawn().unwrap();
        relay.start(&mut child);
        assert!(child.wait().unwrap().success());
        relay.finish().unwrap();
        file.seek(SeekFrom::Start(0)).unwrap();
        let mut found = Vec::new();
        file.read_to_end(&mut found).unwrap();
        assert!(found.starts_with(b"header--") && found[8..] == data);
        // Restore reads only what follows the header.
        file.seek(SeekFrom::Start(8)).unwrap();
        // Not wc: on macOS it reports the file size instead of reading from the position.
        let mut command = Command::new("cat");
        let mut relay = Relay::connect(&mut command, file.try_clone().unwrap(), false, pipe);
        let mut child = command.stdout(Stdio::piped()).spawn().unwrap();
        relay.start(&mut child);
        let output = child.wait_with_output().unwrap();
        relay.finish().unwrap();
        assert!(output.status.success() && output.stdout == data);
    }
}
