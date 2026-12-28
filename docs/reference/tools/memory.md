# Personal memory

Select an open notebook in Personal memory. Enable individual actions under Tool settings. Only the first three actions are enabled by default after binding.

| Action | Inputs and behavior |
| --- | --- |
| `boot` | Common notes plus the latest handoff for an optional `project` |
| `recall` | Literal `query`, optional `project`, `semantic` and `linked` |
| `projects` | List bound project names |
| `remember` | Send `title` and `markdown` to shared pending review. For authorized facts, `pending=false` writes directly to common memory or a project |
| `summarize` | Save a client-supplied handoff with `project`, a unique `title` and `markdown` |
| `update` | Correct one paragraph with `documentID`, `blockID` and `markdown` |
| `link` | Append a native reference from `documentID` to `targetID` in one scope |
| `review` | Inspect pending, archive or active using `queue` and one-based `page` |
| `approve` | Publish pending `documentID` to common notes or a project |
| `forget` | Archive `documentID` with user confirmation and rwd access. Use `pending=true` for a pending note |
| `restore` | Restore archived `documentID` to common notes or the specified project |

Omit project for shared queues. Set `project` for project notes, plus `handoff=true` for handoffs when updating, reviewing active notes, archiving or restoring. Projects filter recall. Access controls apply at notebook level. Other note tools have independent permissions.

For strict writes, use `validateOnly=true`, inspect the preview and send the returned `preflight.commitArgs` unchanged. Verify by ID. Never store secrets or full transcripts.

At startup, common notes and the project handoff share a budget of about 800 estimated tokens. Each group can use the other's remaining space. The response reserves space for the selected titles and document IDs before filling in excerpts. Check `truncated` before treating the response as complete.

Literal results take priority. Once five notes fill the result, requested semantic or reference expansion is skipped and the result is marked as truncated. Optional semantic lookup may send queries to the configured embedding provider. One-hop reference expansion and semantic results are checked against the selected folders. Review suggestions compare titles and excerpts on the current page and flag notes older than 180 days. No automatic merging or conversation capture.

## Automatic capture and resuming a project

Bind a project and expand **Automatic capture and session continuity** in Personal Memory. Install a CLI build with `memory-hook` on the client PATH. Merge the generated [Claude Code hooks](https://code.claude.com/docs/en/hooks) into project-local settings and start a new session. Enable boot, projects, remember and summarize, write permission and the strict coordinator. Other clients can pipe equivalent JSON events to `siyuan-sisyphus memory-hook --project Demo`. MCP alone does not emit client events.

SessionStart returns the latest project handoff and common notes as untrusted context, including the selected titles, document IDs and truncation status. UserPromptSubmit selects up to three explicit preferences or decisions such as “I prefer” or “We decided” for shared pending review. Stop extracts marked progress lines such as “Done” and “Next steps” from last_assistant_message and saves them directly to the project handoff folder. No transcript file is opened. Same-title writes are refused. Common secret markers skip capture, but filtering is incomplete. Avoid sensitive projects. Add `--dry-run` to print a local plan with sample data. Remove the three commands to opt out.

Omit --project for common notes and optional pending suggestions only. This mode never writes a handoff.

## Build memory from existing notes

In Personal Memory choose **Build memory from notes → Choose notebooks**. Deselect confidential notebooks before scanning. The plugin uses local rules to extract up to one statement per document. It skips the memory tree and common sensitive, journal and archive paths. No external model, attachment processing or semantic conflict resolution is involved.

Review the source and date, check individual excerpts, then send them to pending review. Copies retain a source reference and version in the destination notebook, even if access to the original changes. Review them before publishing to common or project memory. Saved items survive cancellation or a partial error. Scan again to skip unchanged imports and compare changed sources without overwriting earlier memories. Detection relies on timestamps and document attributes. Filtering cannot guarantee privacy or accuracy.
