# 0027. Ratings of Pipo's answers, kept for review, and who uses Pipo

- Status: Accepted
- Date: 2026-12-04

## Context

Pipo (ADR 0023) answers with the store's own model, prompt and tools, and
nothing told us whether an answer helped. When a prompt change or a new
model made answers worse, the only signal was someone complaining. The
usage rows (`assistant_usages`) already had the person of each request, but
no screen showed who uses Pipo or what each person costs.

Rating an answer only helps if someone can see what was answered, and an
answer can hold store data (sales, customers' names, order notes).

## Decision

- **👍/👎 on each answer**, by the person who asked (their own
  conversations only): `PUT|DELETE
  /stores/:id/assistant/conversations/:cid/messages/:mid/feedback`. A 👎 can
  say why (`AssistantFeedbackReason`: wrong number, misunderstood, didn't
  do it, confusing, slow, other) and add a comment. One row per answer in
  `assistant_feedback` (unique `conversation_id + message_id`); rating again
  replaces it, and one that says something new (another thumb, reasons or
  comment) sends it back to the review.
- **What answered** is recorded with the rating: model, effort, the screen
  the question came from, the tools called, and the **prompt version** (a
  short hash of `SYSTEM_PROMPT`, `PROMPT_VERSION`, kept in every answer's
  metadata from now on). The admin's numbers are grouped by each of them,
  so a worse prompt or model shows up as a drop in its own group.
- **The answer is kept for 180 days** (`snapshot`: the question's text and
  the answer's UI parts, without photos, provider data, the approval's
  server state or tool outputs over 50 kB), counted from when it was taken
  (`snapshot_at`: rating again takes it again), then dropped every night by
  `PruneAssistantFeedback`; the rating, reasons and the groups stay.
  Deleting the conversation drops its snapshots and comments at once. The
  panel says this where the person rates.
- **Stores see totals only**: `GET /stores/:id/assistant-insights`
  (managers) gives the useful share against the period before, the
  reasons, and who uses Pipo the most (questions, tokens, estimated cost at
  the store's prices). Never the answers or the comments: a manager would
  otherwise read what an attendant asked.
- **Super users review** at `/admin/assistant/*` (a `superUser` ability and
  middleware, the platform's first routes outside a store): the overview by
  day, model, effort, tool, screen and prompt version; the list of ratings
  with the answer redrawn by the chat's own components; a status
  (`new`, `reviewing`, `resolved`) and a note; usage across stores. The
  panel's page is `/app/admin/pipo`, linked from the account menu for super
  users.

## Alternatives considered

- **Keeping the whole conversation with a rating**: more context, but it
  multiplies what is kept about the store for one tap; the question and the
  answer are what the review needs.
- **Letting store managers read the rated answers**: useful to a manager,
  but it shows them their team's questions, which the team didn't ask in
  front of them.
- **Keeping answers until someone reviews them**: unbounded; most ratings
  are 👍 and are never opened.
- **Rating whole conversations**: one bad answer in a long conversation
  would mark the good ones too, and the prompt version can change between
  answers.

## Consequences

- Answers from before this change have no prompt version, effort or screen
  in their metadata; their ratings show without those groups.
- The prompt version changes with any edit to `SYSTEM_PROMPT`, a typo fix
  included: the overview marks the current one.
- New tables or tools that put customer data in an answer don't need any
  change here, but anything that should never be kept must be left out of
  `keptPart` in `app/assistant/feedback.ts`.
