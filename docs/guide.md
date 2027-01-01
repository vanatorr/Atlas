# Atlas setup guide

## Online sharing

Both the desktop app and the browser dashboard connect to the hosted Atlas service. Choose **Share**, sign in and enter the recipient's email. The first share uploads a private copy of the task board, including descriptions and blockers. Check those fields for private information before sharing. Work on the online board to see each other's edits. [What gets uploaded and how invitations work](../sharing/README.md).

Open the invitation with the invited account. On desktop, use **Shared with me** in the project menu and choose the board in your browser. Keep the app running until the board opens.

For a Windows release, include `online.py` next to `serve.py` and keep `sharing/web/` and `ui/dist/` intact. The Windows app runs from the extracted folder. Server credentials and the cloud deployment tools are unnecessary for desktop users.

## Desktop app

Install [Python 3.11 or newer](https://www.python.org/downloads/) with SQLite support. Extract the whole download to a writable folder. Keep the files together. The dashboard is already built.

### Windows

**[Download Atlas-Windows-x64.zip](https://github.com/vanatorr/Atlas/releases/latest/download/Atlas-Windows-x64.zip)**. Extract the entire folder and double-click **Start Atlas.cmd**. Keep `desktop/Atlas.exe` with the included Python service and dashboard.

Both Windows builds need Python 3.11+ with SQLite, [Microsoft Edge WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) and the [Visual C++ x64 runtime](https://aka.ms/vs/17/release/vc_redist.x64.exe). If Windows reports a missing `VCRUNTIME140` DLL, install or repair the x64 runtime.

**Compile from source.** The [source ZIP](https://github.com/vanatorr/Atlas/archive/refs/heads/main.zip) omits `Atlas.exe`. Install these additional tools before launching it.

1. [Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/) with **Desktop development with C++**. Include the MSVC x64 compiler and linker and a Windows SDK.
2. [Rust via rustup](https://rustup.rs/) with Cargo and the stable `x86_64-pc-windows-msvc` toolchain.

Open a new PowerShell window in the extracted folder. **Start Atlas.cmd** builds the app automatically on first run. To build and launch it manually from a clean source checkout, run

```powershell
cargo build --release --locked --manifest-path rust-desktop/Cargo.toml
python -B atlas.py --desktop
```

Cargo downloads missing dependencies on the first build. The launcher checks `desktop/Atlas.exe` first, then `rust-desktop/target/release/atlas.exe`. After editing Rust code, repeat the Cargo command to rebuild. Node.js and npm are only needed to [rebuild the dashboard](#verify-or-rebuild).

### macOS

Use macOS 13 or later. Install Apple's Command Line Tools once with `xcode-select --install` if you don't have Xcode. Double-click **Start Atlas.command**. If Finder does not run the launcher, open Terminal in the extracted folder and run `python3 -B atlas.py --desktop`.

The first run compiles the [Swift window](../desktop/Atlas.swift) for this Mac, bundles a copy of the dashboard and Python service, and locally signs **Atlas.app** in the extracted folder. You can open that app directly afterward. Keep your Python installation. If you change Python or update the source, move the old app aside and run the launcher again. The app stores your journal separately.

Use the pin button to keep Atlas above other windows. On Mac, **View → Notifications** opens the inbox, and background alerts use a Dock badge. Windows has its own notification popups. The two platforms do not sync data over the network.

### Browser and server

For a browser window without either native toolchain, run `python3 -B atlas.py` on Mac or `python -B atlas.py` on Windows. Open [the dashboard](http://127.0.0.1:47833/) if the browser doesn't open automatically. Keep the terminal running and press Control+C to stop. Use `--no-browser` to run the local service alone.

The desktop app starts that same service and stops its own instance on exit. If you started a matching server separately, closing the app leaves it running. MCP clients have their own processes and can continue working after the window closes.

Try Command+K or Ctrl+K to search the sample project. Right-click a task title to edit it. A separate Atlas installation may use a different data directory. This version does not move existing projects automatically.

## Connect an agent

Run the following in the extracted directory and merge the printed entry into your client's local MCP configuration. The generated paths refer to this computer. Regenerate after moving the folder.

```sh
python3 -B atlas.py --mcp-config
```

For clients that take a command and arguments separately, use the printed Python executable and argument array. Launch a separate MCP process for each chat. The client manages the process over standard input and output. The browser URL is only for the UI. MCP works with the browser closed. Restart the client after changing configuration.

Try this first with your agent.

> Use roadmap_projects, then roadmap_start with project demo and limit 1. Read GUIDE-1 with roadmap_query. Explain what GUIDE-2 is waiting for. Leave all records unchanged.

The client should discover 22 tools. Supply project explicitly unless the client's working directory is inside the corresponding registered project. The server attributes work to the session ID the client passes to its child processes: CODEX_THREAD_ID from Codex, otherwise CLAUDE_CODE_SESSION_ID from Claude Code. Clients with neither can supply a real thread_id for claimed attribution on ordinary writes. Only a distinct reviewer with inherited identity and evidence can close a task. Never manufacture an identity to bypass review. For Claude Code MCP writes, pass the current shell's CLAUDE_CODE_SESSION_ID as thread_id. Atlas compares the supplied value with the inherited MCP ID and rejects missing or different values. [Claude Code can launch MCP with a different ID on implicit resume](https://code.claude.com/docs/en/env-vars). If they differ, restart with an explicit `claude --resume <session-id>` and reconnect. The shell value is supplied by the client and cannot authenticate a human or detect a deliberately false report. Always use a separate reviewer.

## Use your own project

From the Atlas folder, register an existing local directory with an unused lowercase ID and a unique display name. Substitute your actual path.

```sh
python3 -B backend/projects.py register fieldwork "Fieldwork" "$HOME/Documents/Fieldwork"
python3 -B backend/projects.py list
python3 -B backend/cli.py start '{"project":"fieldwork","limit":1}'
```

Refresh the browser and select the project. Read roadmap_milestones, then write a plan with its current revision, objective and a list of milestones. Each has id, title, question, gate and tasks. New plans can use empty task lists. Add tasks via roadmap_create with a milestone custom field, explicit dependencies, next action, test and pass condition. Inspect roadmap_plan and roadmap_next before claiming. Use roadmap_update for progress and evidence. Submit review and release for another chat. Use roadmap_research for studies and roadmap_history to inspect a conflict. Run `python3 -B backend/cli.py tools` for exact schemas and `python3 -B backend/cli.py start '{"project":"demo","full":true}'` for the workflow.

## Release a stuck task

An agent that crashes or resumes with a new session ID can leave a task reserved. In the board, open the task's status, choose **Release stuck task** and give a reason. A working task becomes Paused, other statuses stay as they are, and any agent can claim it again. History records the previous holder and your reason. Agents have no tool for this. Check that the session has really stopped first, because Atlas cannot tell it to stop.

## Local data and safety

Data lives in `~/Library/Application Support/Atlas Mac/` by default. The registry is projects.sqlite, task journals are projects/ID/roadmap.sqlite, and Example is the sample evidence root. Other evidence stays under each registered folder. Use the same absolute ATLAS_MAC_HOME in both processes to choose another location. Keep this directory outside the repository. Drawings and UI preferences are browser-local. No automatic sync or migration is included.

Only run on a trusted single-user device. Keep the server on loopback. Never expose it through port forwarding. Local process identities are self-reported provenance. Reviewers must check actual files and results. Keep secrets out of task and history fields. Back up referenced evidence separately. After an ambiguous write, read history before retrying.

## Backups

While the board is running, Atlas saves the registry and every task journal once a day to `backups/` inside the data directory. It uses SQLite's online backup, so agents can keep working, and keeps the newest 14 complete snapshots. A failed journal copy is recorded in the failed list in atlas-backup-v1.json. Partial snapshots rotate separately (up to 14) and the hourly check retries that day. Atlas leaves folders without its manifest alone. Save one at any time with `python3 -B atlas.py --backup`. Agents using MCP without the board running do not trigger backups. The copies are on the same disk, so include the data directory in Time Machine or another backup as well.

To restore, choose a snapshot with an empty failed list and confirm the expected files are present. Stop the board and every agent client. Move the current `projects.sqlite` and `projects/` aside, along with any `-wal` and `-shm` files, then copy both from the chosen backup folder into the data directory.

## Verify or rebuild

Stop any running copy first. The smoke check starts a temporary loopback server on port 47833, launches a real stdio client/server exchange, tests shared records and restart persistence, and removes the temporary project.

```sh
python3 -B atlas.py --check
python3 -B -m unittest discover -s tests
```

For an optional frontend rebuild use a recent Node.js with npm in the ui folder, then run `npm ci` and `npm run build`. The supplied ui/dist includes the built React UI, Lucide icons and locally hosted Inter and Architects Daughter fonts. Third-party license notices are in [licenses](../licenses/). The Python backend uses only the standard library.

On Windows, run `cargo test --release --locked` from rust-desktop. For the additional server lifetime test, use an empty temporary ATLAS_MAC_HOME, set ATLAS_PYTHON to an absolute Python executable and add `-- --include-ignored`. Leave port 47833 free.

On Mac the Python desktop test compiles the Swift app in a temporary folder. On other platforms it substitutes the Apple build commands and tests the packaged Python service. Native macOS launch, WebKit rendering and Dock notifications still need confirmation on a Mac.

## Contributions

[TristanLang360](https://github.com/TristanLang360) contributed Claude Code session support, stuck-task release and daily backups in [pull request #1](https://github.com/vanatorr/Atlas/pull/1).
