# Design from the call

Use for a new or changing interface, state boundary or policy. With a fixed API
and a question about using it, answer the question directly.

Start with the call someone actually needs to make. Give it values from the
project, the result they expect and the next thing they do. Label invented
examples. For a proposal sketch the shape before implementing. For a review
trace both pinned revisions. Follow the caller all the way to the effect.

**Find the cost on a success path.** Pick the same ordinary input that works
under both policies. What does the user gain, what do they pay, and why is
that acceptable here? Attribute intent to a requirement or discussion.
If the reason is unknown, name the assumption and when the other option wins.
Keep this separate from a bug, the price of a fix or a newly possible case.

**Then try to break the promise.** Pick the pressure that can change the
decision. Check the durable key and transaction when replay matters.
Separate current state size from the growth of history. Compare the lifetime
of a deduplication key with the latest possible retry.
Show the counterexample or the guard you found. Don't turn speculation into a defect.

| If the question is about… | Try this on the call |
| --- | --- |
| Ownership | Change the source tomorrow. Which view should follow it, which fact must remain as recorded, and who repairs a stale copy? |
| Policy | Freeze the clock and inputs. Can you decide the result before touching storage or sending anything? Keep simple glue simple. |
| Valid states | Try an impossible combination and a malformed value. Parse once at entry and make the legal outcomes explicit to callers. |
| Writes | Replay the request after another writer succeeds. A sole owner can replace a snapshot. Shared state may need a version check or a deduplicated operation. |
| Options | Vary two independent choices separately. Prefer named choices when positional flags conflate them. |
| Boundaries | Change a table, transport or expiry rule. Which callers now need edits? Hide the decision with its owner, preserve compatibility or explain the migration. |

Use the relevant rows privately. For a proposal, show the smallest useful
call and result, the choice and the decisive guard. Keep that first screen
enough to decide. Add detail only where it changes the choice or was requested.

> `await desk.returnCopy(17, scanId)` gives the clerk a receipt. A reader
> waiting for copy 17 gets a pickup notice today. That costs one queue check
> per return. Keep the overnight batch if tomorrow is soon enough. Record
> the return and notice together so retrying the same scan after a lost
> reply returns the receipt without scheduling another notice.
