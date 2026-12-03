---
name: project-verify
description: Select and submit isolated asynchronous verification jobs for this repository, then assess final-source results and remaining validation.
---

Read repository rules and `.agent/verify.json`. Use `python3 scripts/agent-verify.py
select --tier fast|targeted|full` to inspect risk-based selection. Submit with `auto`
or `submit PROFILE`; filterable profiles accept `--filter Suite/testName`. Profiles
with `"cost": "slow"` run unfiltered only once per finished batch, with `--final`.
Submission freezes the current source including uncommitted work. Keep coding in
the original checkout while tests run in their separate snapshot. Retain the job ID.
Use `status JOB`, `wait JOB --seconds 30`, and `cancel JOB`; inspect logs/artefacts,
not just exit codes. Before completion use `match JOB` and resolve final-source gaps.
Jobs share CPU/simulator/desktop/integration limits. Profiles with the macos-desktop
resource (macOS UI tests) run only in the agent UI VM, never on the user's desktop. Sonate's adapter isolates the
simulator and preserves release-account safeguards. Details: docs/agent-workflow.md.
Use small targeted checks per change while a batch of work is open, and the
integrated full/affected profiles once when the whole batch is done, not per fix. Existing UI requirements remain. Fix real failures, never
weaken tests. Missing tools or permissions are blocked checks, not success.
For substantial/risky work use agent-review; for requested release use agent-release.
Do not use direct UI-test commands that bypass resource coordination. Explicit
--in-place diagnosis still forbids source edits while its tests run.
