# Note review

Click the **pencil** on the right toolbar to expand annotations beside the current document. Click it again to restore the full text width. Selecting a passage and clicking **Annotate** opens the margin automatically. Cards scroll with the text. A faint line runs from the end of each selection to its card. Hover over the quote, line, or card to emphasize it. In narrow splits, annotations appear below the text.

Hover over the pencil and click the arrow that appears beside it, or right-click the pencil, to submit drafts, copy agent instructions, filter annotations, refresh, or open **Reading**. With the pencil focused, press ← to open options and Esc to close them. A dot indicates a draft or an active filter.

Closing the margin keeps unfinished input in the current window. Press Enter to save a draft before restarting SiYuan.

In **Reading**, click the circle beside a paragraph to mark it as read. Later edits by you or an AI return that paragraph to the unread count. Click **Changed since reading** or press I with focus in the reading panel to compare the last read text with the current paragraph. **Mark as read again** confirms one paragraph. Reading records live in plugin data and stay independent of accepted annotations.

When calling `annotation.reply`, pass the name or ID of the model that generated the reply in `model` when available. The comment card shows that name on the individual reply, including in earlier rounds. Replies without attribution display “Model not recorded”.

## Choose your features

Open **Sisyphus → Features** and click a module name to expand its settings. Changes take effect immediately. Switching a module off preserves individual preferences, saved drafts, review history and reading records.

| Goal | Settings |
| --- | --- |
| Only track reading | Keep Desktop review and Reading progress on. Turn off Note annotations. |
| Keep highlights without the lines | Under Note annotations, turn off Connector lines. |
| Hide review markers in the editor | Turn off Round markers and inline comparisons. Reading comparisons have a separate switch. |
| Allow replies without edits to the passage | Under MCP annotation tools, keep Read and Reply on. Turn off Replace quoted text in replies. Disable Update comments as well to prevent changes to the comment itself. |
| Annotate manually | Keep Note annotations on. Turn off MCP annotation tools. |

Desktop review is independent of AI access. MCP annotation tools share settings with **Tool Settings**. If replacement is off, the entire request is rejected when it contains `replacement`. Omit that field to reply. Other tools retain their own switches and notebook permissions.

## Annotate, submit and compare

Select text in the desktop editor. Release the mouse and click **Annotate** beside the selection, or press Alt+Shift+A (⌥⇧A on Mac). Type in the focused comment box and press Enter to save a draft, or Shift+Enter for a new line. Each highlighted passage connects to its card while both are visible. Submit the round when ready and copy its instructions to an AI client connected to Sisyphus.

Selections can span paragraphs, headings, quotations, and lists. You can also annotate document titles, table cells, code, formulas, and image captions. A selection spanning blocks produces one card. `annotation.list` includes the combined `quote` and each text range in `segments`. For annotations with `segments` or `formatted: true`, reply without `replacement` to preserve the original structure.

Use `annotation.list` with the document root's `documentID`. For each pending annotation, pass its `documentID`, paragraph `id`, `reviewId`, and `round` to `annotation.reply` with a `reply`. An optional plain-text `replacement` edits only the quote. Notebook permissions and normal write preflight apply. The reply and its edit share one transaction.

Open editors in SiYuan 3.8.12 apply annotation replies and comment revisions in place. If the cursor is in the paragraph AI replaces, it may jump to the start of that paragraph as the change arrives. Characters typed within roughly 150 ms of the write may be lost.

Paragraphs edited in the latest submitted round carry a small **Edited this round · Compare** marker. Click it to view deletions and additions in place, then click **Collapse** to resume reading. The button in the AI reply and the button at the paragraph share the same expanded state. When several rounds exist, select a round in the margin to filter both the cards and markers. Copied AI instructions include the selected round ID. A reply without a text change adds no marker. The **Compare** action on an earlier reply opens that round at the paragraph. If the paragraph has since changed, the recorded comparison appears below the current text. Accept the reply to close the thread or request another revision and submit the next round. If the source changes, select fresh text in the same paragraph to re-anchor the thread.

Click a highlighted quote to reveal its card, or click the card to find the passage. Select a round and **Changes only** to step through recorded replacements with the arrows. Each step opens the comparison in place. With focus on a card or margin button, press J for next or K for previous. A **Text changed** warning means the quote can no longer be located precisely.

To edit the annotation comment itself, call `annotation.update` with the same identifiers and a new `comment`. The card keeps the author's original comment and stays pending. `annotation.list` accepts an optional `round` filter and defaults to pending. Pass `state: "answered"` or `"accepted"` to read back replies and edits.
