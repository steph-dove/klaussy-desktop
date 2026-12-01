# Changelog

All notable changes to Maussian Desktop (formerly Klaussy Desktop) are documented here.

## 0.35.0

### 🐍 klaussy Comes With the App

- **No PyPI Needed**: Maussian now ships its own Python with `mauss` and `maussian-repo-conventions` already installed, so `klaussy`, `klaussy-hook` and `conventions` work on networks that block PyPI, like ones behind Microsoft Defender network protection.
- **Hooks Stop Breaking**: the move off `klaussy-agents` could uninstall it before the new package failed to download, which left agents' hooks with no `klaussy-hook`. The app no longer installs, upgrades or uninstalls these tools; they update with the app.
- **Works Outside the App Too**: launchers go in `~/.klaussy/bin` for agents, and in `~/.local/bin` for terminals, unless you already have your own copy there.

## 0.34.0

### 🌐 Maussian in Your Browser

- **No Desktop App Needed**: desktop.maussian.ai/desktop/ runs Maussian in a browser tab against a small helper on your own machine. Install it with the `curl | sh` line on the connect card, which waits for the helper and walks you through pairing.
- **Keeps Itself Current**: the helper says which version it is, older ones keep working, and `maussian update` gets the latest.
- **Resume Brings Back Every Agent**: reloading a tab or opening a new window used to bring back only each session's main agent. The other agent tabs come back now too, with their output.
- **Asks Before Starting Agents**: the Antigravity worktree trust question and "Start anyway" for a second agent of the same kind now ask in the tab. They used to answer themselves.

### 📎 Attach Files to a Terminal

- **Per-Terminal Attach Bar**: each terminal has an attach button and a drop target underneath. Drop a screenshot or file, or paste an image, and its path goes into the prompt, ready for Enter. Works in the browser too.

### 🎨 Prettier Terminals

- **Geist Mono**: the new default terminal font, bundled with the app. A saved copy of the old default switches over.
- **Icons and Emoji Line Up**: CLI icons draw from a bundled Nerd Font, and emoji and CJK take two cells, so the text after them no longer overlaps.
- **Theme Colours in the Terminal**: themes without their own terminal palette get one built from their colours, kept readable.
- **One-Row Headers**: each pane's header holds a working / waiting dot, the name, agent tabs, quick actions and Actions.

### ⚙️ Settings and Accounts

- **Settings on the Sidebar Gear**: one menu with your GitHub, GitLab, Bitbucket and Azure DevOps accounts, switchable in place, plus Preferences, Theme, Setup Check and the rest. The browser drops the top bar.
- **Switching Accounts Refreshes Everything**: changing account on any forge updates the PR panel. `GH_TOKEN` no longer blocks switching GitHub accounts.
- **Sign In from the Setup Check**: an agent that isn't signed in can be signed in right there. A first install is leaner and updates as it lands.

## 0.33.0

### 🍎 Mac Updates Reopen Again

- **Reopens After Updating**: updating from Klaussy closed the app and left a question mark in the Dock. Updates now install in place and reopen, like before the rename.
- **Renamed On Quit**: the app file keeps the name `Klaussy.app` while it updates, then becomes `Maussian.app` the next time you quit with nothing to install. A Mac that already took 0.32.0 misses one more reopen on its next update, then renames itself and updates normally from then on.

### 🔒 Safer Settings

- **Asks Before Risky Settings**: a setting that makes the app run a command, or send your data somewhere new, now waits for you to OK it in a dialog. In browser mode it asks in the terminal running `npm run web`. Saved tokens show masked.
- **Tighter App Internals**: the app checks what every part of the window asks it to do, so a script slipped into the page can't read files outside your projects, rewrite your shell setup or change what runs, without anything showing on screen.

### 🌐 Browser Mode

- **Pair a Browser Once**: a browser pairs with a one-time code and its own key instead of a shared token, and signs in from then on without one.
- **See and Remove Paired Browsers**: `npm run web -- --status` lists them, and `--unpair <id>` forgets one and closes its tabs.

### 🎨 Window Colors

- **Maussian Colors**: Preferences → Window color has Maussian's lime, purple, violet and teal, plus two gradients.

## 0.32.0

### 🐭 Klaussy Is Now Maussian

- **New Name, Same App**: Klaussy Desktop is now Maussian, with the mouse as its icon. It updates in place like any other release. Your settings, sessions and PR checkouts carry over, and on a Mac the app stays where it is in Applications.
- **New Package Names**: the CLIs behind skills and repo conventions moved to `mauss` and `maussian-repo-conventions` on PyPI. The app swaps out `klaussy-agents` and `klaussy-repo-conventions` for you, with whichever of pipx, uv or pip installed them. The `klaussy` command keeps working.
- **Re-enter Saved Secrets on macOS**: secrets saved in the Keychain, like an Azure DevOps token, are tied to the app's name, so a Mac asks for them once more. Windows and Linux keep them.
- **Voice Commands**: "hey Maussian" works as well as "hey Klaussy".

## 0.31.1

### 🦉 Smoother First Run

- **Pick Your Agents**: the setup screen lets you tick which agent CLIs to install instead of installing all of them.
- **GitHub Sign-In Works**: Sign in to GitHub shows the one-time code and opens the device page in your browser. If that doesn't work for you, Sign in from Terminal runs `gh auth login` in your terminal, and the command is there to copy.
- **Mac Developer Tools**: on a new Mac without the Command Line Tools, setup says git is missing and offers to install them. The install script installs them first and stops if you close Apple's installer.

## 0.31.0

### 🦉 Azure DevOps Pull Requests

- **Azure DevOps**: open a pull request from Azure DevOps Services or Azure DevOps Server 2020 and later by pasting its URL. Review the diff, read and answer threads, post findings, approve or request changes, see PR statuses and pipeline runs, debug a failed pipeline job with the Fix button, check it out to push fixes, and complete it. Connect with a personal access token, which is stored encrypted with your system keychain, or set `AZURE_DEVOPS_EXT_PAT`.
- **Bitbucket Errors Show Up**: when Bitbucket refuses a comment, reply, resolve, approval or merge (a 403, say), the PR review now shows the error instead of acting as if it worked. An inline comment Bitbucket won't place on its line is posted as a general comment naming the file and line, as it was meant to be. If Bitbucket rejects an Atlassian API token, the error now says to use your account email as the username or set `BITBUCKET_EMAIL`.
- **GitHub-Only Check Buttons**: Rerun, Cancel, Watch, Dispatch workflow and the annotations list only appear on GitHub PRs. On GitLab and Bitbucket they ran `gh` against the wrong forge. Fix still works everywhere.
- **Fixes**: after merging a GitLab MR from the review, the MR now refreshes to show it merged. The first checkout of a PR from a repo you haven't cloned no longer freezes the app while it clones; if you switch PRs meanwhile, the action asks you to try again. Fix on a failed GitHub check no longer follows a workflow file a PR committed as a symlink out of the repo, so a file from elsewhere on your machine can't end up in the agent's prompt.

## 0.30.0

### 🦉 Broadcast Reaches Every Terminal

- **Every Open Terminal**: Broadcast now sends to every live terminal across all sessions, splits included, not just the current one. The box shows how many it'll hit ("Send to 3 terminals") before you press Enter.
- **Docked in the Sidebar**: by default the bar sits under Active agents instead of over your terminals. Switch it back to floating from the bar itself or in Preferences > Appearance.
- **Drag It Out of the Way**: the floating bar has a grip. Drag it anywhere over the terminals, or nudge it with the arrow keys. Double-click or Home puts it back in the middle, and the spot sticks across restarts.
- **Approve Buttons Work After Sleep**: Slack and Discord reconnect when the Mac wakes, so Approve/Reject clicks stop timing out. A click that lands too late updates the alert instead of leaving stale buttons up.

## 0.29.0

### 🦉 Implement All Gets Past Claude's Trust Prompt

- **Implement All Starts Working Again**: after an AI review, Implement all opened Claude on its "Is this a project you trust?" prompt, whose default answer quits, so the run died before it began. If you've allowed Klaussy to manage Claude permissions for the repo, it now marks the PR checkout trusted first. Earlier "Allow" answers count too. The Terminal tab chat, Resolve conflicts, the failing-check "open task" terminal and Checkout locally do the same.
- **A Clear Message on Skip**: if you chose Skip and Claude quits at that prompt, the run now tells you to pick "Yes, I trust this folder" instead of saying the agent exited.
- **File Tree Menu**: right-click a file for Copy Name and Duplicate, or a folder for Collapse All and Open in Terminal. Open in Terminal opens in the folder's own task.
- **Fixes**: sub-terminal tabs line up with the primary terminal, duplicate errors are clearer, and the duplicated file ends up selected. PR terminals no longer inherit a parent Claude session's markers, which turned transcript saving off when Klaussy itself was started from Claude.

## 0.28.0

### 🦉 Mirrored Turns Get to the Point

- **Long Turns Post as a Summary**: a long agent turn now shows up in Slack or Discord as a few lines. If the agent is asking something, it starts with "Needs you:" and keeps the agent's numbered options, so replying "2" still picks option 2. Otherwise it says what the agent did, plus any action items. Short turns post as they are, and replying in the thread still goes to the agent.
- **Same Summarizer as Session Notes**: your local Ollama writes the summary first, then an installed agent. If neither answers, you get the end of the turn with a pointer back to Klaussy. Turn it off with "Summarize long turns" in Preferences.
- **Fixes**: handoff and note summaries no longer pick up a repo's hooks and instructions, which could add stray text to them.

## 0.27.0

### 🦉 Readable Agent Mirrors in Slack and Discord

- **Mirrored Messages Read Like the Agent's Screen**: messages mirrored from an agent tab used to arrive as scraps of its redraws, with stray box borders, half lines and the same paragraph twice. Klaussy now renders the terminal the way you see it and posts only what's new each turn. Tables and tree listings keep their shape.
- **Agents Mirrored From Their Own Transcripts**: Copilot, Kimi, Gemini, Cursor, Cline and Ollama (aider) replies come straight from each CLI's session file, markdown intact, the way Claude's already did. Each tab sticks to its own session, so a second agent in the same worktree doesn't post under its name.
- **Repos With No Commits**: the Changes list and History tab work in a brand new repo, with an empty state where there's nothing yet.
- **Quick Open**: shows a line while loading, when empty, or when nothing matches, picks up files created after it first opened, and hovering no longer steals the selection from the arrow keys.
- **Sessions**: a Try again button when the sessions list fails to load.
- **Fixes**: opening a file hides the History, Plan, Dev Loop and Notes panels. A partly staged file highlights only the row you clicked. The selected theme looks different from a hovered one. Dashboard cards highlight on keyboard focus. About only says Copied once the copy worked. Agents' Clear is disabled when there's nothing to clear.

## 0.26.0

### 🦉 AI Reviews That Look Like the Real Thing, and Cmd+Shift+T

- **AI Review Looks Like the GitHub Review**: each finding shows as a review thread, with the file, the diff lines it's about, then the comment. Code suggestions show as GitHub's red and green "Suggested change". Up top is the review summary: the verdict, what drives it, and test coverage.
- **Comments Match What the Bot Posts**: each comment is built by `klaussy review-post`, so what you see is what the klaussy review bot would post. It opens with one humanized sentence saying what to change, and the full explanation sits in a dropdown under it.
- **Add All to Review**: one button stages every open finding and opens Submit review with the summary and verdict filled in.
- **Reopen a Closed Tab**: Cmd+Shift+T (Ctrl+Shift+T on Windows and Linux) brings back the last tab you closed, including shell and agent tabs inside a session. It's also in the command palette.
- **Saved Sessions Open as Tabs**: opening a session with more than one agent brings the extras back as tabs in that session, not as separate terminals side by side.
- **Sidebar Fits Its Buttons**: the sidebar starts wide enough for its header buttons to sit centred.
- **Init Stays Local**: Klaussy never runs `klaussy init` without `--local` now. With klaussy-agents older than 0.44.1 it skips init and asks you to upgrade.
- **Fixes**: a comment that mentions `<details>` in code no longer breaks how it renders.

## 0.25.1

### 🦉 Typing Keeps Up During a Dev Loop

- **No More Lag While a Dev Loop Runs**: typing in a terminal could stall while Rest of the Owl ran. The app kept reloading the dev-loop panel and waiting on GitHub in the background. Now the panel reloads at most every few seconds, and only when its docs or QA media change. Background GitHub lookups don't hold up the app anymore, and the file watcher skips test and coverage output.
- **Faster Terminals**: terminals on screen draw with the GPU. Under heavy output, what you type shows up in about 12ms instead of a third of a second.
- **The PR Auto-Fixer Leaves Dev Loops Alone**: it won't start a second agent on a task whose dev loop is already handling CI and review.

## 0.25.0

### 🦉 A Clean Git Status, and Copilot Sessions That Start

- **Klaussy's Files Stay Out of Git**: Klaussy now runs `klaussy init --local` (klaussy-agents 0.44.1 or newer), so the skills, conventions and settings it generates for every agent stay out of `git status` in your clone and out of your commits. Files your repo already commits are left as they were. If it commits `.claude/settings.json`, Klaussy's hooks go to `.claude/settings.local.json` instead, and reach your worktrees from there. Repos set up by earlier versions get cleaned up the next time repo intel runs.
- **Copilot Sessions Start Again**: Copilot tabs that open with a prompt (Full Dev Loop, Plan, Debug, Review, and switching a session to Copilot) failed straight away with "Invalid command format". Klaussy now passes the prompt with `-i`.
- **QA Screenshots Reach the PR**: the dev loop's QA step now uploads screenshots and recordings with GitHub's attachment upload, instead of pointing at commands that don't work.
- **Send Feedback From About**: About has a Send feedback button, and new reports say which product and OS they came from.
- **klaussy review on Every Pull Request**: when an AI review finishes on a GitHub PR, one line under the verdict links to the hosted klaussy review App. The × hides it for good. It's also in the Help menu and the command palette.
- **Command Palette**: arrowing down scrolls the list along with the selection, and the "No matching commands" line now lines up with the commands.
- **License Up Front**: the README opens with the license terms, and every source file carries a copyright and license line.

## 0.24.3

### 🦉 Design Tab Shows Real Design Docs

- **No More Wrong Docs in the Design Tab**: with no design doc around, the Design tab picked whatever it could find, such as `NOTICE.md`, a `docs/` file, a task file, a plan, or a note from another repo in the session. It now shows a design doc only when there is one, and plans stay in the Plan tab.
- **Plans Come With a Design Doc**: the plan flow and Rest of the Owl now have the agent save a design note next to the plan, with the approach it chose and why, so the Design tab has something real to show.

## 0.24.2

### 🦉 Resume and PR Picker Fixes

- **Resume Opens the Right Conversation**: Claude tabs could resume into the wrong transcript, often one from the pre-commit reviewer's background runs, so Resume looked like a fresh session. Background transcripts are now ignored, a tab follows its session through `/clear`, and a tab with nothing to resume starts plain instead of opening Claude's session picker.
- **Recently Reviewed Drops Repos You Lost Access To**: PRs from an org you'd left stayed in "Recently reviewed" with stale titles. The picker checks each repo against every signed-in GitHub account and removes it only when none of them can see it. Outages and bad tokens leave the list alone.
- **Picker Uses the Account You Chose**: "Recent pull requests" and "Opened by you" ran as whichever gh account was active instead of the one picked.
- **Voice Fixes**: "new code review" opens the PR picker, voice can open and pick from searchable dropdowns, the Ollama fallback starts the server if it's stopped and says why when it can't help, and voice keeps only your last phrase, for 5 seconds.

## 0.24.1

### 🦉 PR Reviews Use Current Skills

- **Fresh Skills in PR Checkouts**: A PR review reads its skill from the PR's own checkout, and those copies never updated, so a review could run a skill several klaussy-agents releases old and skip the full fan-out on a big diff. Klaussy now refreshes a checkout's skills before each review when the repo has a newer klaussy-agents version, and on every sync for open worktrees. Files the repo commits are left alone.

## 0.24.0

### 🦉 Voice Input

- **Talk to Your Agents**: Click the mic in the toolbar and talk. What you say is typed into the agent, or into whatever text box has focus, and it's never sent until you say "send". "Delete that" takes it back out, and "put that back" undoes the delete for a few seconds.
- **Drive the App by Voice**: "Open pr review", "new session", "view changes", "show the agents", "run review", "scroll to bottom", "focus on terminal view". Any button or tab on screen can be pressed by name, "cancel" and "next" work in dialogs, and "X and then Y" runs steps in order. Say "what can I say?" for the list.
- **Stays on Your Machine**: Speech-to-text runs locally with a model bundled in the installer. Nothing is sent to a server, and it works on macOS, Windows and Linux with every agent.
- **Keeps Listening**: The mic stays on across pauses so you can work through a task, and turns off after 15 seconds of quiet. Quieter background talk is ignored.
- **Ollama Help**: When a phrase doesn't match anything and you have a local Ollama model of 7B or larger, Klaussy asks it which on-screen action you meant. It can only choose from the actions it's shown.
- **Shortcuts and Settings**: ⌘⇧Space (Ctrl+Shift+Space) to dictate, ⌘⇧; for a command. Voice is on by default; turn it off in Preferences › Voice Input, and pick a microphone with "choose microphone". If macOS or Windows blocks the mic, the error has a button that opens the microphone settings.
- **Also New**: The PR picker's search is fuzzy, and the command palette gains Show Plan, Show Files, Show History, Show Session Notes, Show Active Agents, Run AI Review, and terminal scroll commands.

## 0.23.1

### 🦉 PR AI Review Does a Full Review Again

- **The Right Skill**: Run AI Review loaded the repo's address-review skill instead of its review skill, because both folder names end in `-review`. It did a quick comment-triage pass and the whole reply showed up as one finding. It now loads the review skill.
- **No Questions Mid-Review**: The review skill stops to ask when the checkout is stale or the base is unclear, and a background review has nobody to answer. It now reviews local HEAD and says so in the summary.
- **Done Means Done**: A finished review could keep showing "running" for up to 20 minutes, waiting on a wakeup it had scheduled for itself, and didn't save until then. Background agent runs can't schedule wakeups anymore.
- **Consistent Depth**: `klaussy review-prep` picks a quick review or the full fan-out, but it needed an approval a background run can't give, so review depth changed from run to run. Review runs are now allowed to call it.
- **Windows**: Review skills saved with Windows line endings load correctly, and permission rules containing spaces reach the agent intact through the `.cmd` shim.

## 0.21.4

### 🦉 Drag-and-Drop Images Into a Dev Loop Task

- **Screenshots Attach Alongside the Task**: Dropping an image into a Full Dev Loop input used to delete the task you had just typed — the dialog returned either the text box or the file list depending on which tab was showing, and a drop switched tabs. Text and attachments now go together, and the New Session dialog's dev-loop field takes attachments too; it previously had none, so a drop there either did nothing or tried to add the image as a project.
- **Images With No File Behind Them**: An image dragged out of a browser or pasted from the clipboard has no path on disk and was refused outright. Those bytes are now written to a temp file and attached, and Cmd/Ctrl+V in the text box attaches clipboard images the same way.
- **Placement Carries Meaning**: A drop writes the file path where your cursor is, so each screenshot sits next to the line describing it and the agent can tell the current state from the goal. Anything not placed inline is listed at the end.
- **Clearer Refusals**: A rejected attachment names the file and the reason (the size cap, an unreadable drag) instead of one generic message.
- **Dialog Titles**: The action dialog now titles itself by the action that opened it; every action carried a title but nothing ever applied it, so Dev Loop, Debug and Permissions all announced themselves as "Plan a task".

## 0.21.3

### 🦉 Dev Loop Session Scoping & QA Media Fixes

- **Dev Loop Surfaces Stay With Their Session**: The Dev Loop tab and the terminal mini-HUD now appear only on a session that actually started a loop. Terminal output no longer creates one by itself (a plain session running `gh pr create` matched a phase milestone), a running loop no longer draws its bar on every other session, and a recycled task id no longer inherits the previous run's loop. Loop status rides the saved session, so a restart or resume keeps it.
- **QA Media Previews**: Screenshots and recordings the agent names in its terminal output, or that live in the worktree, now render instead of showing broken tiles. The main process vets each file against the same QA locations the scanner searches before serving it; anything it can't vet says the preview is unavailable and keeps its Copy MD and Reveal actions.
- **Faster Designs & QA Tabs**: Switching sub-tabs paints immediately and refreshes behind that, rather than stalling on a worktree scan and a `gh pr view` spawn.
- **Focused Pane Highlight**: In the columns and grid layouts the focused terminal gets its accent ring again.
- **Session Notes From Every Agent**: A capture now includes the extra agent tabs in a session, which live as sub-terminals and were invisible to it — previously only the first agent in a session was ever summarized.

## 0.21.2

### 🦉 Workspace Root Document Filtering

- **Workspace Root Document Scoping**: Restricts markdown document discovery in the Dev Loop panel to workspace root files, preventing internal skill directories (`.agents/skills/`, `.kimi-code/`, `.claude/`, etc.) from inflating the Designs & Plan document count.

## 0.21.1

### 🦉 Dev Loop Plan Resolution, Universal QA Media & UI Polish

- **Session Plan & Spec Discovery**: Automatically resolves implementation plans, architecture specs, and OKF inter-agent session notes from workspace roots, child repositories, and the session notes bus.
- **Universal QA Media Support**: Expanded discovery and gallery rendering to support `.gif`, `.jpg`, `.jpeg`, `.webp`, `.avif`, `.bmp`, `.mp4`, `.webm`, `.mov`, `.m4v`, and `.mkv`. Pre-commit baseline captures are preserved with an expanded timestamp window.
- **PTY Media Protocol URLs**: Real-time terminal media detection mints servable `klaussy-qa://` URLs on the fly so live artifacts render without broken tiles.
- **Streamlined Diff Tabs**: Removed the legacy Stash tab to clean up the side panel layout.
- **Default Branch Protection**: Refuses to check out the repo's default branch into a session worktree to prevent uncommitted collision.

## 0.21.0

### 🦉 9-Phase Autonomous Dev Loop ("Rest of the Owl")

- **Autonomous Dev Loop Stepper**: 9-phase lifecycle tracking: Plan ➔ Code with TDD ➔ Local Self-Review ➔ QA Proof Capture ➔ Humanized PR Creation ➔ CI Monitoring ➔ PR Review Comment Resolution.
- **Live Mini-HUD & Gallery**: Real-time status indicators in diff tabs, subtab switching for progress, designs/plans, and QA screenshots/videos.
- **Automated Permissions Management**: Grant permissions flow allowing routine dev tool commands without interrupting prompts.

## 0.20.0

### 🔍 PR Review Finding Cards & Multi-Agent Token Usage

- **AI PR Review Card & Comment Alignment**: Finding cards now display the exact concise why + suggestion that gets posted to GitHub on "Add to PR" / "Copy".
- **Expandable Explanation**: Longer multi-sentence analyses, edge cases, and reasoning from the AI are preserved in an expandable `<details>` section within the finding card.
- **Agents Panel Review Routing & Auth Fix**: Directly opening PR review tasks from the Agents panel reliably loads the PR with full URL and account credentials across GitHub organizations.
- **Token Usage Aggregation**: Unified token usage and cost metrics across Antigravity, Copilot, and OpenCode sessions.

## 0.19.0

### 🪣 Bitbucket Cloud & Data Center Pull Request Review

- **Bitbucket PR Reviewing**: Complete pull request review support for Bitbucket Cloud and self-hosted Bitbucket Data Center / Server repositories. Includes diff viewing, line commenting, discussion thread trees, thread resolution, approval, and merging.
- **Git Accounts & Multi-Tier Auth**: Manage Bitbucket App Passwords, Personal Access Tokens, and Atlassian API tokens directly in the Git Accounts modal with multi-account switching and setup dependency checks.
- **CI / Commit Status Integration**: Integrated Bitbucket commit status checks (`/statuses`) into the Checks tab mapped to Pass/Fail/Pending/Cancel buckets.
- **Worktree Lifecycle**: Branch-isolated review worktrees with automatic cross-clone discovery and non-interactive Git credential resolution.

## 0.18.1

### 🔁 Resuming a session brings back what you left

- **Every agent comes back, not just the first.** Resuming a worktree spawned all of its saved agents but handed the renderer only the first one, so the rest ran with no terminal on screen. The extras now get a terminal, and the layout switches out of single so they are visible.
- **A closed session keeps the agent it ran.** The session saver replaced the whole stored list with whatever was open at that moment, so closing one session dropped its entry while another stayed open. The worktree was then rediscovered from disk with no record of its agent and labelled Claude — a closed Copilot session resumed as Claude. Sessions now last until you delete them.
- **A second agent resumes its conversation.** Reopened agent tabs carried no session id and always started fresh. They now come back where they left off, including Antigravity, whose conversation is identified by the workspace it ran in.
- **Resume-all-inactive no longer replaces saved agents.** It attached every inactive worktree with the default agent, wiping a saved session's agents in favour of one fresh terminal.

## 0.18.0

### 🦊 GitLab Merge Request Review & CLI Integration

- **GitLab MR Reviewing**: Review Merge Requests directly in Klaussy Desktop using `glab`. Full parity with GitHub pull request reviews, including diff inspection, comments, draft reviews, and status checks.
- **PR Picker Source & Metadata Badges**: Added color-coded forge badges (GitHub, GitLab, Bitbucket), repository labels, and author IDs to the PR/MR picker list.
- **Forge CLI Error Handling & Auth**: Improved error diagnostics for missing `glab` CLI authentication and OAuth tokens.

## 0.17.1

### 🗣 Review comments say less, and errors say something true

Three fixes to what the app posts and what it tells you when GitHub says no.

- **Add-to-PR posted the whole finding.** A two-sentence reason, a
  `Suggested change:` label, and the block. It now posts one line saying what
  breaks, then the change. The label is kept only where GitHub doesn't print
  its own header — a plain fence or a prose fix — since without it those read
  as a quote of the existing code rather than the proposal.
- **An empty review took your comments down with it.** When every draft fell
  through to an issue comment (their lines weren't in the diff) and the summary
  was blank, the app posted an empty review, GitHub answered 422 with an errors
  array holding one empty string, and the early return then skipped the
  comments entirely. They were dropped, not delayed. There is no review to
  create in that case, so the comments now post on their own. Approve and
  Request changes are untouched.
- **A 404 blamed the wrong thing.** A fine-grained PAT in `GH_TOKEN` only
  reaches repositories it was granted, and GitHub answers for anything else
  with a plain 404 — so the app said the wrong account was active and pointed
  at `gh auth switch`. The account was right, and gh ignores that command while
  an env token is set. The message now names the token and offers `unset` or
  granting the repo.

## 0.17.0

### 🔏 Notes say who wrote them and whether anyone checked

Session notes carried `type` from 0.16.1 but kept hand-rolled versions of three
things OKF already defines, so a tool that wasn't ours could read the envelope
and still miss who wrote a note or whether anyone had confirmed it.

- `agent` and `provider` are now one `generated: { by, at }` key, using OKF's
  actor convention. Klaussy writes `klaussy/gemini`, the harness and the agent
  it was driving.
- Trust comes from `verified` alone. A note with no `verified` key is
  unverified, which is the right state for one an agent just wrote, and a
  `human:<id>` actor means a person checked it. Only the exception is labelled
  in the injected block, since stamping "unverified" on every note is noise an
  agent learns to skip.
- `status: deprecated` behaves like an expired note, kept in the drawer and
  withheld from prompts, so a superseded note can say so instead of waiting out
  `stale_after`.
- The frontmatter parser reads flow mappings, since OKF writes provenance as
  `{ by: x, at: y }` and an agent quotes that into valid JSON roughly never.
  Splitting each pair on its first colon leaves actors like `human:sdover`
  intact.
- The older `agent` and `provider` keys are still read, so notes already on
  disk stay valid.

Needs `klaussy-agents` 0.29.0 and `klaussy-repo-conventions` 1.9.0, which teach
the same keys to the agents writing notes by hand.

## 0.16.1

### 📎 Session notes are real OKF documents now

The notes agents leave for each other were described as [Open Knowledge
Format](https://okf.md/) documents in every repo's `CLAUDE.md` and in the
session-context skill. They were not. OKF names `type` as the only key it
actually requires, and ours carried eight fields of their own and not that one,
so nothing we wrote would have been readable as OKF by anything else.

- Notes now carry `type`, and an explicit `stale_after` expiry date alongside
  it. Klaussy fills the date in when it writes the note, since an agent has no
  idea when its own claim stops being true.
- A note that carries its own expiry is honoured on read, so a note written by
  some other tool in the same folder ages out on its own terms rather than on
  ours.
- Nothing changes for notes already sitting on disk, and nothing is deleted.

Needs `klaussy-agents` 0.28.1 and `klaussy-repo-conventions` 1.8.1, which teach
the same field to the agents writing notes by hand.

## 0.16.0

### 🔀 Agents in one session can tell each other what they did

Two agents working the same session were blind to each other. One would move a
port, change a payload shape or settle on a layout, and the other would carry on
against the old assumption — or redo the same work — because nothing carried
between them. Klaussy now gives every session a shared notes channel that any
agent can read and write.

- **Notes tab.** A new tab in the right-hand panel lists what agents in this
  session have reported: who wrote it, how long ago, the files it touches. The
  channel is shared by every repo in a session, so a note written in `api` is
  read in `web`. Notes live outside the repository, so they never dirty
  `git status` and cannot be committed by accident.
- **Klaussy writes them too.** Agents volunteer notes for changes they recognise
  — a port, a schema, a new required env var — but produce nothing for design
  and spec work, which is often the work most worth handing over. So Klaussy
  summarizes each active agent for the others every few minutes, and records a
  note whenever a session is handed to a different agent. **Capture now** in the
  drawer runs a pass immediately.
- **Summarized on your machine by default.** That summarizing runs against your
  local Ollama server, using the model already in play, so it costs nothing and
  the text never leaves your machine. An installed agent covers when Ollama is
  stopped or has only autocomplete models. Both behaviours have a switch in
  Preferences.
- **Notes are kept.** Nothing is deleted behind your back — the drawer shows
  every note with its age. Only recent ones are passed to agents as current,
  since an agent mid-task can't tell a three-week-old claim from a live one.

Agents learn the protocol from their own conventions file, so this needs
`klaussy-agents` 0.28.0 and `klaussy-repo-conventions` 1.8.0 — Klaussy will
prompt to upgrade if you are behind.

## 0.14.1

### 🪟 Local models get a context window they can actually work in

opencode running on a local Ollama model behaved as though it had no tools and
no memory — it couldn't read your repo, and it forgot the previous turn. The
cause wasn't opencode: Ollama hands local models a 4096-token window by default,
and an agent's system prompt and tool definitions alone come to roughly 11,000
tokens. The tools and the conversation were pushed out before you typed a word.

Klaussy now raises that window on the model itself, since the window can't be
set per request over the interface opencode uses. It happens when you pick a
model, when opencode starts, and once at launch — so it also covers a provider
you configured yourself in `opencode.json` without ever opening Klaussy's picker.

- **Preferences → Local Model Context Window.** `Auto` sizes the window to your
  machine's memory, so a 16GB laptop isn't handed one it can't load. Pick a
  size explicitly to pin it, including a smaller one to reclaim memory.
- **Windows and Linux fixes.** opencode's settings and sign-in files were being
  written to macOS/Linux locations that Windows never reads, so this never took
  effect there.
- **Your config is no longer overwritten.** A settings file Klaussy couldn't
  parse — a stray comma is enough — was being replaced with a blank one, which
  could discard a hand-written `opencode.json` or your other providers' saved
  sign-ins. Files that can't be read are now left alone.

## 0.14.0

### 🌙 Kimi Code — Moonshot's terminal agent, as a first-class provider

Kimi Code joins the agent roster. Pick **Kimi** for any tab, or set it as your
default under **Preferences → Default Agent**. It gets the same treatment as the
rest: worktree tabs, the New Task picker, MCP server management, skills, and the
Setup Check's install/sign-in guidance.

- **Session resume that actually resumes.** Kimi records every session against
  its working directory, so Klaussy reopens the right one for a worktree rather
  than falling back to "most recent".
- **Cross-agent handoff.** Start under Claude and resume under Kimi (or the other
  way): its TUI accepts no prompt at launch, so Klaussy pastes the handoff brief
  in once the interface is up, arriving as one block instead of line-by-line.
- **Optional unattended shell access.** Kimi edits files in a worktree on its own
  but always asks before running commands, which stops unattended jobs like CI
  fix-check from running your tests. **Preferences → "Let Kimi run shell commands
  unattended"** adds an allow rule to Kimi's own config; it's off by default, and
  unticking removes it cleanly.

Kimi tabs don't report token usage, and the Implement panel shows raw terminal
output rather than tool-by-tool progress — Kimi doesn't publish either of those
in a form Klaussy can read yet.

## 0.13.0

### 🧪 Nemesis8 Sandbox — run agents in an isolated Docker sandbox

The headline of this release: you can now run an agent inside an isolated
[Nemesis8](https://github.com/DeepBlueDynamics/nemesis8) Docker sandbox instead
of directly on your machine. Pick **Nemesis8 Sandbox** as the agent for any tab
and Klaussy runs the agent (Claude, Codex, and the others Nemesis8 supports) in a
sealed container, keeping its blast radius off your host.

- **Named gateways.** Add one or more gateways under **Preferences → Nemesis8
  Sandboxes**. Each appears in the agent picker as `Nemesis8 Sandbox: <name>`, so
  you can run, say, a Claude sandbox and a Codex sandbox side by side.
- **One-click local setup.** Klaussy opens a terminal tab that installs Nemesis8,
  signs the agent in, and starts the gateway — you just complete the sign-in.
- **Local or remote.** A localhost gateway runs against local Docker; a remote
  host is driven over the wire. The token you set is bound to the gateway command
  so the two can't drift apart.

### Features

- **Inline diff comments** — leave comments on diff lines and batch them to the
  agent in one go (#40).
- **One-click "Enable Commit Review Gate"** from the repo view (#36).
- **Live artifact preview** — a preview pane for HTML/SVG/Markdown files (#39).

### Fixes

- Keep the agent's name on a tab after its CLI exits (#41).
- Stop a restart from racing an agent PTY into a shell (#42).
- Report a failed commit-hook install honestly instead of a false success (#43).
