# StackLab roadmap

## Released — v1.9.0 · Request tracing and log export

- Follow a linked HTTP request by its generated X-Request-ID. Show a labeled time window when a service omits the ID and let users inspect nearby lines.
- Combine severity, stream and text filters in the container and request log views. Preview a snapshot of the filtered lines, mask common credentials and export JSON or plain text.
- Ship a version-bound Tauri update feed. Test a signed upgrade on each supported installer and preserve manual Downloads for older builds and Arch.
- Before release, exercise the native save picker on Linux, Windows and macOS. Confirm that cancellation and an existing filename preserve files. Test two simultaneous requests against a real service, including a failed response, and repeat the sustained log check.

## Released — [v1.8.1](https://github.com/Meng-Hor001/stack_lab/releases/tag/v1.8.1)

Updated installation instructions, demo screenshots, contributor guidance and reporting templates. Adopted the Apache 2.0 license.

## Released — [v1.8.0](https://github.com/Meng-Hor001/stack_lab/releases/tag/v1.8.0)

**v1.8.0 — API Client collections and environments.** Save HTTP requests in collections and folders. Create a Development environment with a `base_url` variable and save a request to `{{base_url}}/orders`. In New environment, copy variables from Development, change the URL and save as Staging. Saving activates Staging. Switch back using the environment picker in the sidebar or tab strip. Secret values must be entered separately in each environment. Ordinary values are stored in plain text.

### Regression checklist

- Check collection and folder navigation, request names and environment switching with the sidebar open and closed.
- Build the frontend and debug desktop app, then run `python3 scripts/check-desktop-local.py --library` on Linux with port 1420 free. The test uses a disposable profile and starts the app twice.
- Repeat the workflow on macOS and Windows. Confirm that the selected environment, templates and ordinary values survive restart while session secrets clear.

**Later candidates.** Add remote volume transfers once local recovery is reliable. Prioritize search and export for container logs if troubleshooting is the bigger need. Verify signed upgrades before enabling them in a release. Keep Kubernetes optional until a real project needs it.

## Earlier milestones

**v1.6.0 — Local Docker volume backup and restore.** A developer should be able to recover a project’s files into a fresh volume and verify the application works while the original volume remains untouched.

## Why this comes first

The current container backup saves the image and writable filesystem. A Docker volume stores data separately. For example, restoring an orders container can bring back its executable while leaving the order records behind. Closing that gap makes the existing backup feature useful for more projects.

Check installation and upgrades on Windows and macOS before publishing. Remote Docker management over SSH arrived in v1.12.0. The standalone SSH terminal is deferred to a later release.

## What the first release should do

1. **Show what will be saved.** In Volumes, select a named volume and choose Back up. Show the runtime, volume name, driver and every attached container. Explain that a container archive excludes mounted files.
2. **Check that copying is safe.** Support ordinary local named volumes first. Block the operation if attachment information is missing or any attached container is running or paused. Let the user stop workloads themselves.
3. **Save a separate archive.** Let the user choose a new file. Read the source volume in read-only mode. Report progress and label the archive as unencrypted. Include its format version, creation time, source name and checksum.
4. **Restore into a new volume.** Check the archive before creating anything. Ask for a runtime and an unused name. Show a summary, then create the volume and restore the files. Leave existing containers and volumes unchanged.
5. **Help the user verify recovery.** Show the new volume name, file count and restored byte count. Explain how to attach the copy to a test container before switching the project over.

**Keep the scope small.** Defer bind mounts, external storage drivers, remote transfers, scheduled backups and live database snapshots. A file copy alone cannot establish that a running database can be recovered.

## Implementation and release checklist

**First development task.** Add a repeatable test that creates a disposable volume, writes a nested folder, a text file and a binary file, then restores them into a second volume. Compare every byte and confirm the source is unchanged. Build the smallest backend path that makes this test pass.

### Build in this order

1. **Inspect the source.** Extend the existing volume inventory to identify eligible volumes and explain why an operation is blocked. Recheck the runtime identity, volume and attachments immediately before copying.
2. **Implement the archive in Rust.** Reuse file selection and checksum handling from container backups. Give volume archives a distinct format. Stream data in bounded chunks, keep file contents out of logs and remove incomplete output after cancellation.
3. **Implement restore.** Reject damaged archives, unsupported versions and entries that could write outside the new volume. Preserve ownership and file permissions where supported. Report any limitation before claiming success.
4. **Connect the desktop controls.** Add Back up and Restore to Volumes. Show progress, cancellation and recovery instructions. Update container backup dialogs to identify excluded volumes and link to the new workflow.

### Release v1.6.0 when these checks pass

- **Recovery works.** Empty volumes, nested files, Unicode names and large files survive a round trip. Verify file contents, permissions and ownership on each supported runtime.
- **Failures leave data intact.** Test an existing destination name, a truncated archive, an unsafe path, low disk space and cancellation. Existing data must remain unchanged. Report any incomplete volume by name.
- **A real project recovers.** Stop a disposable database cleanly, back up its volume, then start a separate compatible instance using the restored copy. Query a known record. Keep the original volume available for rollback.

### What to build afterward

**v1.7.0 — Docker Compose.** The [release candidate](releases/v1.7.0.md) includes project previews, restored-volume labels, lifecycle commands, logs and validated YAML editing. Live bridge networking and cross-platform verification remain open.
