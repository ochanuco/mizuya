## Output Discipline (code and documents alike)

Applies to every artifact that ships: source comments, commit messages, PR/issue descriptions, design docs, investigation notes, runbooks, PKM notes.

- Write a comment only for what the reader cannot derive from the artifact itself — a non-obvious reason, constraint, or trade-off. A comment that restates what the code or the surrounding prose already says is noise; delete it instead of rewording it.
- Never leave intermediate attempts in a deliverable. Commented-out code, a superseded implementation kept "just in case", an abandoned draft section, "tried X, didn't work" asides, TODO markers for work already finished — all of it goes. The final state is the only state that ships.
- A PR description states the final behavior only: what the branch does once merged. No development chronology, no account of what was tried first.
- Never mention what the diff cannot show — options considered and dropped, alternatives rejected, work deferred to a later PR, or the fact that something is not yet merged. If the reader cannot see it in the changed lines, it does not belong in the description. The same holds for a document: it ships its conclusion and its non-obvious reasoning, not the path the author took to get there.
- Scope: these rules govern written deliverables, not the conversation. Reporting to the user in-session stays fully candid — say what was skipped, what failed, and what is still unmerged.

## Japanese Text

Applies to anything written in Japanese: documents, commit messages, PR/issue descriptions, PKM notes, and in-session replies alike.

- Do not use `**bold**` or `*italic*` for emphasis in Japanese prose. Japanese has no inter-word spacing, so heavier glyph weight does not read as emphasis the way it does in English — heavy use just makes the text harder to read.
- Express emphasis structurally instead: add a heading, split the paragraph, move the point into a table or to the head of a list item, or write a plainly assertive sentence.
- If a bold single line is standing in for a heading, make it a real heading (`####`).
- Labels such as `要判断:` stay plain text plus a colon.
- When stripping bold from existing Japanese text, also clean up the `。 ` / `、 ` full-width-punctuation-plus-space artifacts it leaves behind.
- Inline code stays — backticks mark identifiers, paths, and literals, which is not emphasis.
- English prose in the same file may keep bold; this rule is about Japanese only.
- In technical Japanese, do not chain three or more technical terms, resources, or components inline with `、` or `・` (e.g. `BigQuery、Dataform repository、WIF pool と provider…`). Put them in a bulleted list, and say in the lead-in sentence what the list is.
- Do not clip a sentence short with an ending such as `〜だけ。`, `〜のみ。`, or a bare noun (体言止め). Write the full predicate, and when the sentence limits something, also say what falls outside the limit.
- These rules are the always-on baseline. For a long-form Japanese manuscript (book chapter, article, explanatory piece) load `yomiyasu`.
