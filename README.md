# Atlas

**Atlas helps AI agents coordinate large projects across chats.** When a new session starts, it can look up who owns a task, what was actually tested, what failed and what to do next.

## Windows download

**Looking for `Atlas.exe`?** GitHub’s **Code → Download ZIP** and **Source code** archives omit the Windows executable. Check [Releases → Assets](https://github.com/vanatorr/Atlas/releases) for **`Atlas-Windows-x64.zip`**. If no Windows package is listed, [run Atlas in your browser](docs/guide.md#browser-and-server) or [compile the Windows app](#build-the-windows-app).

1. Install [Python 3.11+](https://www.python.org/downloads/windows/) with SQLite support. The Windows app also needs [WebView2 Runtime](https://developer.microsoft.com/microsoft-edge/webview2/) and the [Visual C++ x64 runtime](https://aka.ms/vs/17/release/vc_redist.x64.exe).
2. Extract the entire Windows ZIP to a writable folder. Keep `desktop/Atlas.exe` with the included Python service and dashboard.
3. Double-click **Start Atlas.cmd**. The packaged app runs without Rust or a compiler.

### Build the Windows app

For the [source ZIP](https://github.com/vanatorr/Atlas/archive/refs/heads/main.zip), install the runtime requirements above plus **[Rust and Cargo](https://rustup.rs/) (stable x64 MSVC)** and **[Visual Studio Build Tools](https://visualstudio.microsoft.com/visual-cpp-build-tools/)**. Select **Desktop development with C++**, including the MSVC x64 tools and Windows SDK.

Extract the source and double-click **Start Atlas.cmd**. The first launch compiles the Rust app and needs internet access if Cargo’s dependencies aren’t cached. The dashboard is already built. [Manual build instructions](docs/guide.md#windows).

[macOS](docs/guide.md#macos) · [Browser](docs/guide.md#browser-and-server) · [Try the demo](#try-it-locally) · [Connect your agent](#connect-your-agent) · [Set up a project](docs/guide.md#use-your-own-project)

![A 100-task retail migration with order reconciliation in review, an inventory test pending and a blocked invoice check.](docs/retail.png)

## Would you switch 24 stores to the new order system?

The goal is to reduce hallucinations about project progress. An agent that reads “the import finished” might assume the data is correct. Atlas lets the next agent check the acceptance test, the result and the evidence before it acts.

The old database has 12,480 orders. The import has 12,480 rows. Two agents pick up the reconciliation task at the same time.

Atlas accepts the first claim and tells the second agent its copy of the task is out of date. The first agent compares the order IDs. **Order 8417 is missing. Order 8416 appears twice.**

The agent saves the discrepancy and releases the task. Both sessions close. A fresh session asks Atlas whether it can switch the stores over.

```text
New session blocked | Missing 8417, duplicate 8416 | diff.json
Next step   Fix the import and rerun the ID check.
ORD-24      Waiting on ORD-23
Cutover     Claim rejected by Atlas
```

That’s output from [a runnable example](docs/order_demo.py). The example checks the data. Atlas remembers the failed check and enforces the prerequisite when the next session tries to claim the cutover.

### Try it locally

For this Python demo, extract the [Atlas source ZIP](https://github.com/vanatorr/Atlas/archive/refs/heads/main.zip). With Python 3.11 or newer, run this from the extracted folder. On Windows, substitute `python` for `python3`.

```sh
python3 -B docs/order_demo.py
```

The script plays the agents’ roles using three real MCP server processes and a temporary project. It runs offline, needs no model key and removes its sample data when it exits.

## How agents use MCP

The **Model Context Protocol** lets an AI client call tools in another program. Your client starts Atlas as a local process and sends it requests over standard input and output. Each chat gets its own process. They share one SQLite journal per project on the same computer.

| What the agent needs to know | What it asks Atlas |
| --- | --- |
| Where do I pick up? | `roadmap_start` returns the current milestone, assignments and available work. |
| What counts as success? | `roadmap_query` returns the brief, prerequisites, test, evidence and current revision. |
| Did we already try this? | `roadmap_research` finds recorded experiments. `roadmap_history` shows what changed on a task. |
| Can I take this task? | `roadmap_claim` checks ownership, revision, prerequisites and declared resource conflicts. |
| What should the next session know? | `roadmap_update` saves results, blockers and next steps. `roadmap_release` frees the claim. |

A separate reviewer must check the work before marking it done. Atlas checks the session identity, revision and evidence files. It can’t tell whether the report is true. The reviewer still needs to inspect the evidence and try to disprove the result.

### Connect your agent

```sh
python3 -B atlas.py --mcp-config
```

Add the printed entry to your [MCP client configuration](docs/guide.md#connect-an-agent) and reconnect. Try asking this in a new chat.

> Use Atlas to read the demo project. What’s blocking GUIDE-2? Find the prerequisite, quote its acceptance test and tell me which task I can start. Don’t change anything.

On a fresh demo, the agent should find **GUIDE-1**, choosing three local birds. The layout task waits until a reader can match all three correctly. This small built-in project is separate from the temporary retail demo.

## What people see

Agents can work with the dashboard closed. Open it when you want to check a handoff, see what’s stuck or make a decision. [Open the desktop app](docs/guide.md#desktop-app) or run `python3 -B atlas.py` for the [browser dashboard](http://127.0.0.1:47833/).

In the retail project shown above, order reconciliation is in review. Finance is waiting for a payment export. The data and support agents can keep working.

<details>
<summary>See the dependencies for customer accounts, invoices and support tickets</summary>

![Two agents have claimed separate tasks while a missing payment export holds up invoice reconciliation.](docs/migration.png)

</details>

## Another example · Building a game

In *Tidefall*, an agent has submitted the boat’s capsize model for review. The next physics task is to test recovery. If a fresh chat asks what it can do now, it can see that recovery still depends on that review, while the spray animation is ready to test.

![Storm crossing in Tidefall with the capsize model in review, a terrain task in progress and spray animation ready to test.](docs/detail.png)

<details>
<summary>See all 100 tasks across five departments and four milestones</summary>

![Tidefall’s dependency graph from the first playable build to launch.](docs/whiteboard.png)

![The team’s assignments, blockers and recent changes during the storm milestone.](docs/overview.png)

</details>

Both screenshot projects are fictional.

## Run Atlas on your computer

| Mode | Start | Requirements |
| --- | --- | --- |
| Windows app | **Start Atlas.cmd** | [Windows runtime requirements](#windows-download) and, for source builds only, [the compiler toolchain](#build-the-windows-app). |
| Mac app | **Start Atlas.command** | macOS 13+ and Apple Command Line Tools for the first build. Open **Atlas.app** after that. |
| Browser | Windows `python -B atlas.py` · macOS/Linux `python3 -B atlas.py` | A current browser and the extracted [source ZIP](https://github.com/vanatorr/Atlas/archive/refs/heads/main.zip) |
| Agent only | `python3 -B atlas.py --mcp-config` | An MCP client to launch the server with the printed configuration |

All modes use Python 3.11+ and a local SQLite journal. The Rust Windows app and Swift Mac app display the same React dashboard. You can run the browser and MCP without either desktop toolchain.

[Desktop setup](docs/guide.md#desktop-app) · [Project registration](docs/guide.md#use-your-own-project) · [Stuck tasks](docs/guide.md#release-a-stuck-task) · [Backups](docs/guide.md#backups) · [Tests and builds](docs/guide.md#verify-or-rebuild)
