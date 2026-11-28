# Browser mode

Maussian opens from a link on the landing page and runs in a browser tab, while
everything that touches code (terminals, git, agents, language servers, files)
runs on the user's own machine in a small local helper. Nothing new runs in the
cloud, and code never leaves the machine. The desktop app stays as an optional
upgrade built on the same helper.

## Status

The phase 1 proof of concept is on `feat/browser-mode` and works end to end on
macOS: the full renderer loads in Chrome from `npm run web`, the unchanged
handlers in `main/ipc` answer it, a shell runs in a real pty, the in-page folder
picker stands in for the native one, and a shell keeps running after its tab
closes and reattaches when a tab opens again.

```sh
npm run web                 # starts the helper and opens the browser, signed in
npm run web -- --no-open    # print the link instead
npm run web -- --status     # running or not, and the paired browsers
npm run web -- --unpair <id> # forget one browser (an id or prefix from --status)
npm run web -- --unpair-all # forget every paired browser, open tabs included
npm run web -- --hosted     # open the hosted UI (desktop.maussian.ai/desktop/) instead
npm run web -- --stop       # stop a running helper
npm run web -- --background # start without opening or printing a link (at login)
npm run build:web-ui        # build the hosted UI into dist-web/
npm run build:helper -- --platform darwin-arm64   # the standalone helper, below
npm run test:web            # integration test: a real helper, every way in refused
```

## How it works

```
browser tab                      renderer/ unchanged; preload.js unchanged
  web/bridge.js                  contextBridge + ipcRenderer over a WebSocket
      │  JSON over ws://127.0.0.1:<port>/__ws, token + Origin + Host checked
      ▼
web/helper.js                    HTTP + WebSocket server, window <-> tab binding
  web/electron-shim.js           require('electron') resolves here
  main.js, main/ipc/*, main/state/*   unchanged
      ▼
node-pty, git, agent CLIs, LSP, the file system
```

- **No changes to `main/` or `renderer/`.** `helper.js` hooks module resolution
  so `require('electron')` returns `electron-shim.js`, then requires `main.js`
  as is. `ipcMain.handle` registers into a table the socket dispatches from.
- **Each tab is a virtual `BrowserWindow`.** Its `webContents.send()` writes to
  the tab's socket. A reload rebinds to the same window, the first tab takes the
  main window, and further tabs get secondary windows (closed 15 s after their
  tab goes). The main window is never closed, and `window-all-closed` is never
  emitted, so closing every tab leaves agents running.
- **The real `preload.js` runs in the page.** The helper serves it wrapped in a
  function that gets `require` and `process` from `bridge.js`. The single
  `sendSync` (`get-providers-sync`) uses a synchronous POST.
- **Dialogs are in-page.** `dialog.showMessageBox`, `showOpenDialog`,
  `showSaveDialog` and `showErrorBox` are sent to the focused tab as a request
  and answered by modals in `bridge.js`. `showMessageBoxSync` can't wait for a
  tab and takes the default button.
- **It runs under Electron's Node** (`ELECTRON_RUN_AS_NODE=1`), so `node-pty`
  keeps the ABI `electron-rebuild` built. A shipped helper bundles its own Node
  and a `node-pty` prebuilt for it instead.
- **The desktop app's userData.** One Maussian, two ways to view it: see below.

## One Maussian, two views

The browser version and the desktop app share one settings folder, so projects,
saved sessions, preferences and tokens are the same in both. The helper resolves
it exactly as `main/bootstrap/single-instance.js` does: the Klaussy folder on an
upgraded install, `-dev` when run from source (matching `npm start`), or the
installed app's folder with `npm run web -- --installed`.

Only one may run against that folder at a time. `main/util/instance-lock.js`
keeps a lock file there naming the holder (`desktop` or `web`, its pid, and the
helper's port); a holder whose process is gone is replaced.

| Starting | While running | Result |
| --- | --- | --- |
| Browser (`npm run web`) | Desktop app | Says the desktop app is running and exits; quit it first |
| Browser | Browser | Prints the running helper's link and opens it |
| Desktop app | Browser | Asks: Open in Browser · Use the Desktop App · Cancel. Using the desktop app stops the helper (it saves sessions on SIGTERM) and relaunches |
| Desktop app | Desktop app | Electron's own single-instance lock, unchanged |

`main.js` now boots inside a `boot()` function that runs only when
`browser-handoff.js` doesn't defer to the browser version. On Windows,
`process.kill(pid, 'SIGTERM')` ends the helper without its save, so the switch
there needs a real stop request (over the socket) before it ships.

The longer-term shape is still the desktop app hosting the helper itself, so a
desktop user can open the same running sessions in a browser at the same time.

## Security

A localhost process that can open shells is remote code execution for any page
that can reach it. Current checks (in `web/guards.js` and
`main/util/web-pairing.js`, unit-tested, and run against a real helper by
`npm run test:web`):

| Check | Result when it fails |
| --- | --- |
| Listens on 127.0.0.1 only | not reachable from the network |
| `Host` must be `127.0.0.1:<port>` or `localhost:<port>` (DNS rebinding) | HTTP 403, WebSocket refused at upgrade |
| `Origin` must be the helper's own origin or the hosted UI's (`https://desktop.maussian.ai`, or the one `MAUSSIAN_WEB_UI` names) | WebSocket refused at upgrade, POST 401 |
| CORS and Chrome's local network preflight answered for the hosted origin only | 403 on the preflight, no `Access-Control-Allow-Origin` |
| A session ticket on `/__bind`, `/__sync` and the socket's first message, within 2 s | HTTP 401, close 4401 |
| Pairing code: one-time, 5 minutes, stored hashed | 401 |
| Sign-in: a fresh challenge (single use, 1 minute) signed by the paired key | 401 |
| An unpaired browser's open tabs | closed 4401 within 2 s |
| No request is handled before the hello; pre-hello messages capped at 4 KB, at most 8 sockets waiting | close 4401 / 1009 / 1013 |
| Malformed paths (bad %-escape, NUL, backslash) | 400, never a crash |
| Static files only from an allowlist of folders, checked after resolving symlinks | 404 |
| `/__sync` only answers `get-providers-sync` | 400 |
| The in-page folder browser lists folders inside the home folder only | error in the dialog |
| `frame-ancestors 'none'` and `X-Frame-Options: DENY` on the page | can't be framed |

**Pairing.** A browser pairs once. The helper's link carries a one-time
pairing code (32 random bytes, 5 minutes, single use, kept only as a SHA-256
hash in `<userData>/web-pair-codes.json`). The page makes an ECDSA P-256 key
with WebCrypto as non-extractable, keeps it in IndexedDB, and registers the
public half (`<userData>/web-browsers.json`). Anyone who can run `npm run web`
as this user can mint a code; nobody else can.

**Signing in.** The page asks for a challenge, signs it with that key, and gets
a session ticket. The ticket lives in the helper's memory (hashed) and the
tab's sessionStorage, so it ends with the tab or the helper, and a tab opened
with `window.open` gets a copy. After a helper restart the page signs in again
with its key, no new link needed. The app's scripts need `window.klaus` before
they run, so binding is synchronous; with no valid ticket, the page signs in
asynchronously and reloads.

What a script injected into the page could still do is use the key while the
page is open; it can't copy it out. Nothing long-lived that grants access sits
anywhere a script could read. `--status` lists paired browsers with when each
last signed in; `--unpair <id>` revokes one and `--unpair-all` every one, and a
running helper closes their tabs within 2 seconds. The helper prints its link
only with `--no-open`. Stop the helper with Ctrl-C or SIGTERM; it saves
sessions first.

**The hosted UI.** `scripts/build-web-ui.js` builds the same pages, with the
same bridge and preload (`web/pages.js` injects them for both), as static files
for `desktop.maussian.ai/desktop/`. `.github/workflows/web-ui.yml` deploys them from
main only, to an S3 bucket behind CloudFront (klaussy-cloud
`infra/app/desktop_ui.tf`). The page's own origin isn't the helper's, so:

- the bridge's script tag carries `data-hosted="1"`, and the bridge then sends
  every request and the socket to `127.0.0.1:<port>`;
- the port comes from the link (`--hosted` prints
  `…/renderer/index.html#pair=<code>&port=<port>`), else the tab's
  sessionStorage, else a probe of `/__hello` on each port the helper may take.
  That first request is the one Chrome asks local network access for;
- the CSP is CloudFront's header, with `connect-src 'self' http://127.0.0.1:*
  ws://127.0.0.1:*`; the build takes the pages' CSP `<meta>` tag out, since
  with one Chrome fetches the 70-odd scripts one at a time (about 15 s instead
  of 3), and the deploy refuses to run unless every hosted page gets that header
  (`scripts/check-hosted-csp.js`). Every
  `<script src>` and stylesheet tag in a page gets an integrity hash (what
  Monaco's loader pulls in at run time has none), and CloudFront adds
  `frame-ancestors 'none'`, HSTS and the rest. No third-party script;
- while a page loads, `web/loading.js` (the first script, ahead of the bridge)
  shows the mouse, falling snow, a progress bar counting the page's scripts and
  a tip every few seconds. It waits 250 ms, so the helper's own fast pages never
  flash it, and it gives way to the connect card. No snow or bobbing under
  reduced motion;
- a browser pairs once per origin: its key in IndexedDB belongs to
  desktop.maussian.ai, separate from one paired with the helper's own page.
  A browser paired with the earlier app.maussian.ai/desktop/ pairs again:
  `npm run web -- --hosted` opens the new address with a code.

It's on a host of its own, not the account app's (app.klaussy.com today,
app.maussian.ai after the domain move), so a bug in the account pages can't
reach a paired key. That's also why the helper no longer accepts
app.maussian.ai. Safari blocks an https page
from reaching 127.0.0.1, so the connect card tells Safari users up front to use
Chrome, Edge or Firefox. (From a checkout, `npm run web` serves its own
127.0.0.1 page, which Safari can open; the standalone helper has no UI to serve.)

**The standalone helper.** Someone without the desktop app or a checkout gets
the helper as an archive (`scripts/build-helper.js`, one per platform:
`darwin-arm64`, `darwin-x64`, `linux-x64`, `linux-arm64`). It holds the main
process and its production dependencies, without the renderer and its
libraries (the UI is hosted), the official Node runtime checked against
nodejs.org's checksums, and the `maussian` launcher (`web/launcher/maussian`):

```sh
maussian start          # in the background; opens the hosted UI paired
maussian stop | status | unpair <id> | unpair-all
maussian autostart on   # LaunchAgent on macOS, systemd user unit on Linux
maussian update         # the newest version; restarts it, so running agents stop
maussian uninstall      # projects and settings stay
maussian version
```

It runs `web/helper.js --installed --hosted` under that Node, so it shares the
installed desktop app's settings folder. node-pty has prebuilt binaries for
macOS. For Linux the build compiles it in Docker on AlmaLinux 8.10 (glibc 2.28,
the oldest the official Node runs on) and refuses a `pty.node` that needs a
newer glibc, libstdc++ or C++ ABI. About 42 MB on macOS, 47 MB on Linux. Logs go
to `~/Library/Logs/Maussian/helper.log` (macOS) or
`~/.local/state/maussian/helper.log`. At login it runs with `--background`,
which neither opens a tab nor prints a pairing code.

**Installing it.** The hosted page's connect card shows, with a Copy button:

```sh
curl -fsSL https://desktop.maussian.ai/desktop/install.sh | sh
```

`web/install.sh` picks the archive for the computer (glibc 2.28 or newer on
Linux), downloads it from the `helper-v<version>` GitHub release, checks it
against a checksum written into the script itself, and unpacks it to
`~/.maussian` (`MAUSSIAN_HOME` to move it). It links `~/.local/bin/maussian`,
asks "Start Maussian when you log in?" (`MAUSSIAN_AUTOSTART=1|0` answers up
front; with no terminal it's no), then runs `maussian start`. Running it again
upgrades: it stops the installed helper first, and changes nothing if that
fails; a failed swap puts the old install back. It leaves alone a folder that
isn't an install, and a `~/.local/bin/maussian` that points anywhere but a
Maussian install.

The checksums come from `web/helper-release.json`, which
`scripts/build-web-ui.js` writes into the deployed copy, so trusting the
installer means trusting desktop.maussian.ai and the reviewed commit, not the
download host. Releasing, from local builds like the desktop app:

```sh
npm run build:helper -- --platform darwin-arm64   # and darwin-x64, linux-x64, linux-arm64
npm run release:helper    # uploads to helper-v<version> (a prerelease), writes web/helper-release.json
```

Commit `web/helper-release.json`; the installer uses the new archives once main
deploys the hosted UI. A platform with no archive yet gets "no build for
<platform> yet". The UI build refuses an empty release, so the connect card
never points at an installer with nothing in it. An archive already on the
release isn't replaced, since a deployed installer may hold its checksum;
bump the version, or pass `--replace` and deploy the new checksums at once.

**Keeping helpers up to date.** The hosted UI updates for everyone on its next
load; an installed helper doesn't, so the two can be different ages:

- `/__bind` answers with the helper's `version` and `handles`, the IPC channels
  it registered. The bridge exposes them as `window.__maussianHelper`
  (`version`, `has(channel)`) for feature checks. Calls always go to the
  helper, which decides (a channel registered after `/__bind` still works); its
  "No handler registered" refusal comes back as an error with
  `code: 'MAUSSIAN_HELPER_OUTDATED'` and a message saying to run
  `maussian update`. Helpers from before this (0.33.0) send neither field and
  count as 0.33.0, with `has()` true for anything.
- Renderer code that calls something newer checks `__maussianHelper.has()` or
  catches that error and falls back (the Setup Check's install watcher uses the
  full check every 15 s when there's no quick one).
- The build writes the newest released helper version into the hosted page
  (`data-helper-release`, from `web/helper-release.json`). A helper older than
  that gets a small card: the new version, and `maussian update` to copy.
- `maussian update` downloads the hosted installer, from desktop.maussian.ai
  over TLS like the first install (the archive is then checked against the
  checksum that script carries), and runs it into the same folder: it stops the
  helper, swaps, keeps autostart as it was, and restarts in the background; the
  open tab gets a 4401, reloads and binds to the new helper. If the install
  fails, whatever is in place is started again. It asks first, since running
  agents stop, and needs `--yes` (or `-y`) without a terminal.
- So every helper release needs a new version: the card compares versions, and
  a replaced archive under the same version never reaches anyone who has it.

Still to do:

- Drop `'unsafe-inline'` and `'unsafe-eval'` from script-src (inline handlers
  in the renderer, Monaco's loader): for hosted pages that's CloudFront's header
  (klaussy-cloud `infra/app/desktop_ui.tf`), for the helper's own pages their
  `<meta>` tag.

## Handler review

Every main-process IPC handler was audited against "a script injected into the
page can call any handler with any arguments". That applies to the desktop
app's window too; a browser tab just makes it a bigger surface. A page can
already open a terminal and type into it, so an injected script has full use
of the account either way. What the review closes is doing it silently.

Batch 1 (done):

- `main/util/ipc-guard.js` wraps every `ipcMain.handle` (the few `ipcMain.on`
  listeners take terminal ids, not paths). A `worktreePath`, `repoPath`,
  `worktreeHint` or `projectPath` argument, and each entry of `worktreePaths`,
  must be a workspace the app knows (`path-gate.knownWorkspace`): a project or
  anything under one, a recent folder, a live task's worktree, a saved session,
  a git worktree of a known project (read from its `.git` file, with the
  project's own record pointing back, rather than by running git there), or a
  worktree a project still registers after its folder is gone.
  `add-sub-terminal`'s `cwd` isn't one: it's relative to the task's worktree
  and confined there by `dirUnder`.
- Five channels bring in a repo the person just picked, so they skip the
  check: `attach-worktree`, and the New Worktree dialog's `create-task`,
  `checkout-branch`, `list-branches` and `suggest-worktree-locations` (its
  source repo can come from Browse, drag-and-drop or recents without being
  added as a project). A page can call these too: they run git in a repo it
  names and can create a worktree there. That's the job of those handlers.
- The renderer roots no longer include userData itself (`config.json` holds
  tokens and settings that decide what runs), only `pr-checkouts`. A recent
  folder that is `/`, home, or above home is not a root.
- `delete-session` force-deletes only `~/klaussy/sessions/<session>/<worktree>`,
  checked on the normalised path, never a symlink.
- Renderer-supplied git refs (branch, hash, tag, base branch) can't start with
  `-`; `git blame` takes its file after `--`.
- Every agent launch drops a model name with shell characters or a session id
  that isn't a plain id; every model is quoted (Claude's and Codex's weren't),
  and the session folders passed as `--add-dir` are single-quoted.
- Skill files inside `~/.claude` are limited to `skills/`, `commands/`,
  `agents/`, `plugins/` and `CLAUDE.md`, and only Markdown is written or opened
  with the OS.
- The Nemesis connection test sends the saved token only to the saved gateway;
  Bitbucket credentials go only to bitbucket.org or a host a saved account names.

Batch 2 (done):

- Settings that make the app run something or send data somewhere new wait for
  an OK the page can't give (`main/util/confirm-sensitive.js`): an agent's
  binary path, Kimi's autonomous bash turned on, a webhook URL, bot token or
  channel, new names on the chat allow list, approve/reject buttons turned on,
  a Nemesis gateway address, and adding an MCP server. Clearing any of them
  never asks.
- Where it asks: the desktop app shows a native dialog. In browser mode the
  `dialog` module is answered by the page, so the helper asks in the terminal
  running `npm run web` instead (`Allow? [y/N]`). Only `y` or `yes` allows;
  no answer within 2 minutes, or no terminal, is no. If the helper later runs
  without a terminal, it swaps in a native dialog through `setAsker` and
  nothing else changes.
- Preferences saves on every keystroke pause, so these changes are held until
  they stop changing (1.5 s) and asked about together, once
  (`main/util/sensitive-prefs.js`). The rest of the save goes through at once.
  A "no" is remembered for that exact value and the window puts the saved
  value back, so the next autosave doesn't ask again.
- Saved tokens (Slack and Discord bot/app tokens, Nemesis gateway tokens)
  reach the page masked: eight dots and the last four characters. Saving the
  mask back keeps the token. The Nemesis setup commands no longer inline it,
  and its connection test and local setup take the profile id and use the
  saved token themselves. Preferences' Show button (`reveal-secret`) shows a
  Nemesis token after an OK.
- "Set up locally" (`nemesis-setup-local`) downloads and runs nemesis8's
  install script, so it asks too, and it only works for a saved profile.

Batch 3 (done):

- Every PR number, comment number, run id and check-run id that goes into a
  gh argument or API path must be a plain integer, and a review thread a
  GraphQL node id. `pr-review` takes only `approve`, `request-changes` or
  `comment`. A workflow dispatch takes a numeric id or a `.yml` name, a ref
  that passes `gitRef`, and flat inputs (strings, numbers, booleans; GitHub
  turns each into a string).
- `lsp-request` and `lsp-notify` pass exactly the methods `lsp-client.js`
  sends (a test reads that file to keep the lists in step).
  `workspace/executeCommand` and the like never reach a language server.
- Notifications post only to `https://hooks.slack.com/services/...` or a
  Discord `/api/webhooks/...` URL. That's checked where they're sent, so a
  URL saved in settings can't point them at localhost either.
- `mcp-login-terminal` takes a server name of letters, digits, `_`, `.` and
  `-`, not starting with `-` (Windows runs it through a `cmd /k` line where
  quoting doesn't hold).
- `nemesis-setup-local` and the remote setup steps put the provider and token
  into shell commands, so both must be plain (`[\w.-]` and `[A-Za-z0-9_-]{8,}`).
- `create-skill-file` with a project scope needs a workspace the app knows.

## First-run flow (target)

1. The landing page's "Open Maussian" links to desktop.maussian.ai.
2. With no helper on 127.0.0.1, the page shows one card, "Connect your
   computer", with a copy button for `curl -fsSL https://desktop.maussian.ai/desktop/install.sh | sh`
   (`brew` and `npx` behind "other ways") and a link to the trust page.
3. The install asks one question, "Start Maussian when you log in? (Y/n)", then
   opens `desktop.maussian.ai/desktop/#pair=<one-time token>`.
4. The open tab notices the helper and connects by itself (done: it checks every
   3 s for 30 minutes, says "Almost there" once the helper answers, and signs in
   as soon as the tab the helper opened has paired the browser, whose key every
   tab shares; a reload does the same). Only a 401 rejects that key; other
   failures are retried. Windows, phones and tablets get a card pointing to the
   desktop app instead and don't wait; a tab without session storage says so.
5. Chrome asks once to allow local network access; the card said it would.
6. A setup checklist: git, gh sign-in, each agent CLI, with copy-to-install for
   anything missing. One agent is enough to continue.
7. Pick a repo in the helper's folder browser and start the first task.

After that, opening desktop.maussian.ai is the whole step. The desktop app bundles
the same helper and registers `maussian://`, so the landing page link opens it
when installed and falls back to the web otherwise.

## Trust page (target)

A public page at maussian.ai/trust, linked from the connect card, the install
script's output, the app's settings and the enterprise page. It states:

- **Files:** repos the user adds and their worktrees; `<userData>`; agent config
  files when the user adds an MCP server; git hooks when the commit gate is on.
- **Processes:** shells, git, the agent CLIs the user picks, language servers,
  Docker only for a Nemesis8 sandbox. All as the user, never root.
- **Network in:** one port on 127.0.0.1, refused to every origin but the app.
- **Network out:** forge APIs once signed in, Slack/Discord only if set up,
  update checks; a complete host list for firewall rules.
- **What Maussian receives:** an exact statement of telemetry and crash
  reporting, or "none" if that's true. Check this against the code first.
- **How to stop it:** `maussian stop`, `maussian unpair-all`, `maussian
  autostart off` and `maussian uninstall` (from a checkout, Ctrl-C or
  `npm run web -- --stop`).

Make it checkable: a Local activity panel listing processes the helper started
and paired browsers, the same events in a log file, signed builds with
checksums and an SBOM. An enterprise section covers MDM installs with a managed
config (no autostart, pinned version, allowed agents and hosts).

## Phases

1. **Proof of concept** (done): helper, shim, bridge, in-page dialogs, a shell
   in a browser tab, refusal checks.
2. **Gaps found in phase 1:**
   - Scrollback on reattach (done): each window keeps the last 256 KB of every
     terminal it shows (at most 64 terminals, least recently written dropped
     first), recorded even with no tab attached. A tab gets it once per
     terminal on its first subscribe; a page that survived a dropped connection
     gets each terminal reset and repainted on reconnect. A full-screen agent
     UI cut mid-stream relies on the redraw that follows the reattach resize.
   - Pop-outs as tabs (done): when main/ opens a window (task pop-out, PR
     review pop-out, Preferences, New Window), the helper asks the tab in use
     to open a tab for it, signed in and bound to that window by id. It follows
     the click, so popup blockers allow it; if one doesn't, the tab offers a
     button. main/ closing the window ("Pop in") closes the tab, and a closed
     pop-out tab reads as closed in the app after 4 s. A pop-out starts from
     the terminal history another window recorded. The PR review pop-out is
     untested end to end (it needs a live PR review).
   - `klaussy-voice:` and `klaussy-qa:` schemes have no browser equivalent yet;
     serve them as helper routes.
   - Browser-reserved shortcuts (Cmd+W/T/N) need remapping outside an installed
     web app.
   - Run the Playwright e2e suite against the web build.
3. **Pairing and security hardening** (pairing, sign-in and the integration
   test done; the rest of the list above still open).
4. **Install and returning users:** self-contained helper builds, curl/brew/npx,
   autostart, `maussian` CLI, version handshake, trust page, Safari fallback.
5. **Launch:** hosted UI at desktop.maussian.ai, `maussian://` handoff to desktop,
   PR review before install, first-run testers.

## Risks

| Risk | Mitigation |
| --- | --- |
| Safari blocks the hosted page from reaching localhost | the connect card says so and points to Chrome, Edge or Firefox; a checkout's `npm run web` page works in Safari |
| Chrome's local network prompt alarms people | warn first on the connect card; a recovery screen |
| desktop.maussian.ai compromised drives every paired helper | CI-only deploys, strict CSP + SRI, helper-side confirmation of destructive actions |
| Endpoint security flags a new localhost listener | signed binaries, documented port, the trust page, MDM config |
| Web and desktop drift | one handler set; web e2e in CI |
| A new Electron API in `main/` that the shim lacks | the helper fails loudly at startup; add it to the shim |
