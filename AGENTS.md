# AGENTS.md — MediaViewer Viewer

Agent guidance lives in **`.cursor/rules/`** (split by concern):

| Rule | Scope |
|------|--------|
| `todo-selection.mdc` | Selected Project TODO canvas Work items (sidecar + TODO.md fallback) |
| `project-overview.mdc` | Always — stack, run, verify |
| `product-rules.mdc` | Always — product behavior |
| `testing.mdc` | Always — auto-tests, when to run/propose/extend |
| `git-workflow.mdc` | Always — Git safety, when/how to commit, never-commit paths |
| `frontend.mdc` | `frontend/**` |
| `backend.mdc` | `backend/**` |

Prefer **current code** over `README.md` when they disagree. After behavior changes, update the matching rule file(s) and `README.md`.

## Agent workflow (lessons — this file is the only rule source non-Cursor agents auto-load)

**Restart the app detached.** `scripts\Restart.bat` blocks for 280s+ and outlives shell timeouts. Instead:

```powershell
Start-Process cmd -ArgumentList '/c', 'D:\Projects\scrap_download\scripts\Restart.bat' -WindowStyle Hidden
# then poll until boot_id changes:
# GET http://127.0.0.1:8000/api/health -> {"boot_id": ...}
```

Poll every 2s until `boot_id` differs from the pre-restart value (single health call first to record the old one).

**Lean verification on request.** When the user asks to verify/finish fast: subset of the changed surface (one or two keys, not every case), API/state diff instead of screenshots, no redundant re-checks of facts an earlier read or passing run already established. Do not re-read code the task summary already verified.

**Playwright/E2E scripts must be idempotent and cheap to re-run:**

- Pre-clean leftover scratch data at script start (e.g. delete `kb_*` test tags via API before creating them), so reruns never fail on step 1.
- Use short explicit click/action timeouts (~5s), not the default 30s — the app is local.
- Capture-mode UI stays capturing on no-key and on duplicate/reserved errors (by design); send `Escape` to exit capture before proceeding.
- Dump row text / diagnostics (`DIAG` print) at first failure before writing a repro; usually the state dump answers it.
- Known flows: age-confirm dialog — click the `Continue` button by role on load and after any content-hide reveal; first grid card may be locked (`button.content-hide-overlay`); grid selector `[class*='grid'] img`; tags search box placeholder `Search tags...`; Set-key button title `Assign a keyboard shortcut for this tag`.
