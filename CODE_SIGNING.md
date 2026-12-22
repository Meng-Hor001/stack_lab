# Code signing policy

StackLab’s Windows setup executable currently has no Authenticode signature.
StackLab has applied to SignPath Foundation. Signing through SignPath is pending approval.

## Checking a download

Download the installer and `SHA256SUMS` from the [same release](https://github.com/Meng-Hor001/stack_lab/releases).
In PowerShell, run `Get-FileHash .\StackLab_1.25.0_x64-setup.exe -Algorithm SHA256`
using your installer’s filename. Compare the result with the corresponding entry.
If they differ, do not run the installer. A match checks file integrity only.
Report discrepancies through [Security](SECURITY.md).

The desktop updater verifies a separate signature using the public key shipped
with StackLab. This [update signature](docs/updater.md) does not identify a
publisher to Windows.

## Release responsibilities

[Contributors](https://github.com/Meng-Hor001/stack_lab/graphs/contributors)
submit changes. The [repository owner](https://github.com/Meng-Hor001) is the
contact for release review and the proposed signing approver.

The [desktop workflow](.github/workflows/desktop.yml) builds the Windows NSIS
installer from source. Publication requires the desktop, dependency and container
checks to pass for the release commit on Main.

## Before enabling Windows signing

- Require multi-factor authentication for team access to GitHub and SignPath.
  Document designated reviewers and approvers here before signing begins.
- Review source and dependency changes since the previous release. Confirm that
  the release commit, version and CI artifact match before approving each request.
  Reject unreviewed builds and binaries supplied outside the release workflow.
- Verify the returned installer’s Authenticode signature and expected publisher.
  Stop publication on failure. Generate updater signatures and checksums from
  the final verified installer and publish those same bytes.

See the [Privacy policy](PRIVACY.md) for data handling and update controls.
