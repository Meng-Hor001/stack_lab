<div align="center">

<img src="frontend/public/icons/mark.svg" alt="" width="84">

# StackLab

**Run containers, test their APIs and read their logs in one desktop app.**

[![Latest release](https://img.shields.io/github/v/release/Meng-Hor001/stack_lab?label=release)](https://github.com/Meng-Hor001/stack_lab/releases/latest)
[![Desktop builds](https://github.com/Meng-Hor001/stack_lab/actions/workflows/desktop.yml/badge.svg?branch=Main)](https://github.com/Meng-Hor001/stack_lab/actions/workflows/desktop.yml)
[![License](https://img.shields.io/badge/license-Apache--2.0-blue)](LICENSE)
![Platforms](https://img.shields.io/badge/platforms-Linux%20%7C%20Windows%20%7C%20macOS-555)

[Download](https://github.com/Meng-Hor001/stack_lab/releases/latest) · [Guide](docs/guide.md) · [Changelog](CHANGELOG.md) · [Contributing](CONTRIBUTING.md) · [Security](SECURITY.md)

<img src="site/images/containers.png" alt="The Containers page, listing six containers with their status, CPU, memory and port" width="900">

</div>

StackLab is a free, open source desktop app for Docker containers. It comes with its own engine and also shows the containers of a local Docker, Docker Desktop or Podman that is running, all in one list.

## Features

| | |
| --- | --- |
| **Containers** | Start, stop, restart and delete in one click. Open a terminal, browse files, follow logs and see CPU and memory use. StackLab explains why a container failed. |
| **Images** | Download, build and push images, sign in to registries, and move an image to another computer as a file. |
| **Volumes and backups** | Browse a volume, back it up by hand or on a schedule, protect the file with a password, and restore it as a new volume. |
| **Networks** | Create networks, attach containers, copy the names they use to reach each other, and block internet access. |
| **TestLab** | An API client for HTTP, GraphQL, gRPC, WebSocket and server-sent events, with collections, environments, tests, OAuth 2.0, JWT and a mock server. |
| **Compose** | Preview, run and edit a Compose project, or copy a whole project to StackLab Engine. |

<table>
  <tr>
    <td width="50%"><img src="site/images/api.png" alt="TestLab showing a 200 OK response from the Orders API"><br><sub>Test an API and see what the container logged</sub></td>
    <td width="50%"><img src="site/images/light.png" alt="The Containers page in light mode"><br><sub>Light and dark mode, or follow your system</sub></td>
  </tr>
</table>

## Installation

**Linux and macOS**

```sh
curl -fsSL https://github.com/Meng-Hor001/stack_lab/releases/latest/download/install.sh | sh
```

**Windows**, in Command Prompt or PowerShell

```powershell
powershell -ExecutionPolicy Bypass -c "irm https://github.com/Meng-Hor001/stack_lab/releases/latest/download/install.ps1 | iex"
```

Run the same command again to update. The script checks the download against its published SHA-256 before it installs anything.

<details>
<summary>Install from a file</summary>

Download the file for your system and `SHA256SUMS` from the [latest release](https://github.com/Meng-Hor001/stack_lab/releases/latest).

| System | Install | Remove |
| --- | --- | --- |
| Arch Linux | `sudo pacman -U ./stacklab-0.3.1-1-x86_64.pkg.tar.zst` | `sudo pacman -R stacklab` |
| Ubuntu 22.04, Debian 12 or newer | `sudo apt install ./StackLab_0.3.1_amd64.deb` | `sudo apt remove stack-lab` |
| Other Linux | Make the AppImage executable and open it | Delete the AppImage |
| Windows x64 | Run the setup file | Settings → Apps → Installed apps |
| macOS | Drag StackLab from the DMG to Applications | Move StackLab to Trash |

</details>

> [!NOTE]
> The Windows setup is unsigned, and the macOS app is ad hoc signed and not notarized, so your system may show a warning. See the [code signing policy](CODE_SIGNING.md) and [more installation options](docs/guide.md#installation).

## Quick start

1. Open StackLab and choose **Set up StackLab** to install its engine. To look around first, choose **Explore demo**, which changes nothing on your computer.
2. Choose **New → Create container**, or run `docker compose up` in your project as usual. Your containers appear in **Containers**.
3. Select a container with a published port and choose **Open in TestLab** to send it a request.

Moving from Docker Desktop? [Copy your containers and projects](docs/guide.md#move-from-docker-desktop-to-stacklab-engine) to StackLab Engine. The originals are not changed.

## Supported engines

| Engine | Linux | Windows | macOS |
| --- | :---: | :---: | :---: |
| StackLab Engine (built in, experimental) | ✓ | ✓ | ✓ |
| Docker Desktop with Linux containers | ✓ | ✓ | ✓ |
| Docker Engine, rootful or rootless | ✓ | | |
| Rootless Podman | ✓ | | |
| Remote Docker over SSH | ✓ | | ✓ |

## Documentation

- [Guide](docs/guide.md): every page and feature, step by step
- [Local tools](docs/local-tools.md): Compose, HTTPS, workflows, remote hosts and known limits
- [Updates and signing](docs/updater.md): how StackLab updates itself
- [Architecture review](docs/architecture-review.md) and [roadmap](docs/roadmap.md)

## Development

You need Node 22.13 or newer, pnpm 10, stable Rust and the [Tauri 2 prerequisites](https://v2.tauri.app/start/prerequisites/).

```sh
pnpm install
pnpm dev        # desktop app
pnpm dev:web    # interface only, then open http://127.0.0.1:1420/?demo=1
pnpm test       # frontend and Rust tests
pnpm build      # release build
```

```mermaid
flowchart LR
  UI[React interface] --> IPC[Typed Tauri commands]
  IPC --> Rust[Rust validation and adapters]
  Rust --> Engine[Container engine]
  Rust --> HTTP[HTTP services]
  Rust --> DB[(SQLite workspace)]
```

The interface is in `frontend/`, the desktop app in `backend/src-tauri/` and the Linux engine manager in `backend/engine/`. See [Build from source](docs/guide.md#build-from-source) for installers, macOS builds and releases.

## Contributing

Issues and pull requests are welcome. Read [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md) first. Report security problems privately, as described in [SECURITY.md](SECURITY.md).

## Privacy

StackLab contacts GitHub to check for updates, and you can turn this off in **Settings → About**. It sends no container data, credentials or workspace information. See the [privacy policy](PRIVACY.md).

## License

[Apache License 2.0](LICENSE). Third-party parts keep their own licenses, including [IBM Plex Sans](frontend/src/fonts/LICENSE-ibm-plex-sans.txt) and [IBM Plex Mono](frontend/src/fonts/LICENSE-ibm-plex-mono.txt). Container logos come from [Simple Icons](https://simpleicons.org) (CC0 1.0, and Apache 2.0 for the Apache projects) and belong to their owners.
