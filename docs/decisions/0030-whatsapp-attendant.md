# 0030. WhatsApp attendant: answers, orders in the chat and an AI on the store's number

- Status: Accepted (extends 0025, uses 0023)
- Date: 2026-12-11

## Context

Since ADR 0025 a store's number sends order notices and proves a customer's
phone for the history, and every other message a customer writes is ignored:
the store answers on the phone (coexistence) or not at all. Most of those
messages ask the same things (is it open, the menu, where is my order, how
long it takes), and many are orders typed or spoken ("2 de carne e uma coca").

The Cloud API offers catalogs (Commerce Manager), multi-product messages and
Flows. They were considered and left out: the native cart has no add-ons nor
choice groups (most pastries have them), a catalog per store needs its own
permission and sync, and Flows need an encrypted endpoint and their own
review, for little more than a link to the menu gives.

## Decision

- **An attendant per store, off by default** (`whatsapp_accounts.attendant_enabled`),
  with the AI as a second switch (`attendant_ai`) and the model to use
  (`attendant_model`, one of the store's models of ADR 0023, else its
  default). Without the AI, the attendant answers by rules only.
- **Conversations** (`whatsapp_conversations`, one per store and phone):
  the bot's state (`bot`, or `human` until `human_until`), the 24-hour
  customer service window (`last_inbound_at`), the cart being built and its
  version, and the AI's history (AI SDK model messages, the last turns
  only). Inbound messages are rows (`whatsapp_inbound_messages`, once per
  `wamid`: Meta delivers again), handled in order.
- **Webhook → job → one turn at a time.** The webhook saves the message and
  dispatches `RunAttendantTurn` a few seconds later (dedup per
  conversation), so a burst ("oi" / "quero 2 de carne" / "e uma coca") is
  one turn: the turn answers once the customer paused (5 s after the last
  message, 2 s after a tap on our buttons, never more than 20 s after the
  first; `#attendant/turn_timing`), scheduling itself again until then. A
  fixed delay from the first message split "oi" and "quero pastel" sent
  5 s apart into two answers. The turn takes the conversation's lease (`busy_until`), reads
  every pending message, answers, and runs again if more arrived meanwhile.
  Replies go out inside the turn, in order, each a `whatsapp_messages` row
  (`kind = chat_reply`, `dedup_key` from the inbound message), sent at once
  instead of by `SendWhatsAppMessage`: a queue would not keep their order.
  Only service messages are sent (free, inside the window); a turn that
  starts after the window closed answers nothing.
- **Rules first.** Buttons (the welcome's "Ver cardápio", "Meu pedido",
  "Horário" and "Falar com atendente", the cart's "Confirmar", "Alterar",
  "Cancelar" and the payment choice) are handled by code, never by the
  model. Without the AI, keywords map to the same answers; anything else
  gets the welcome. "Ver cardápio" sends the menu's link with its preview
  (the Open Graph image we already have): no PDF, no catalog.
- **The AI only fills a cart.** Its tools are the customer's own: the menu
  (what is on sale now, with choice groups), the store (open, hours, wait,
  address, payment methods), the cart (add, remove, clear, show), the
  phone's own orders, and calling a person. It has no tool that places an
  order: "mostrar_resumo" makes the server send the summary priced by the
  API (`OrderService.review`, rule 6) with the buttons, and the order is
  created only when the customer taps "Confirmar" for that cart version,
  then picks how to pay. The Idempotency-Key is the conversation and the
  cart version, so a second tap or a redelivered webhook never orders
  twice. Customers are untrusted input: the tools enforce every rule (the
  store, the phone, availability, prices), the prompt none. Nothing from
  other customers or from the staff side is reachable.
- **Payment stays on the tracking page** (ADR 0015): the order's link goes
  in a button ("Pagar e acompanhar"); "Pagar na retirada" when the store
  takes it. The customer's name is the WhatsApp profile's; notices
  (ADR 0025) are on for these orders, as the customer is already talking to
  the store there.
- **Audio** is transcribed before the turn: the media is fetched through
  `WhatsAppClient` (`/<media-id>`, then the file with the store's token),
  capped in size, sent to the store's OpenAI (`gpt-4o-mini-transcribe`) or
  Google (`gemini-3.5-transcribe`) key with the menu's names as vocabulary,
  and dropped; only the transcript is kept on the inbound row. A store with
  neither key answers that audios can't be heard yet. The confirmation
  step guards against a wrong transcript.
- **Hand-over without echoes.** Messages the store sends from the WhatsApp
  Business app (`smb_message_echoes`) don't reach our override callback,
  so the bot can't see a person answering. The bot steps aside on its own
  when the customer asks for a person, or the model calls for one, for 12
  hours (`human_until`), and tells the attendants and managers
  (`whatsapp.handoff`). The panel's "Conversas" page (front of house) lists
  the store's conversations and pauses or resumes the bot in each.
- **Limits and cost.** Each AI turn and transcription is a
  `whatsapp_bot_usages` row with the model and tokens; the store's turns per
  day are capped (`WHATSAPP_ATTENDANT_DAILY_LIMIT`, 300) and so are a
  phone's (40). Past a limit the attendant answers by rules. The panel
  shows today's and the month's turns and estimated cost, at the model
  prices of ADR 0023.

## Alternatives considered

- **Catalog and native cart**: no add-ons or choice groups, a sync per
  store and another permission; kept out.
- **WhatsApp Flows** for the choice groups: an encrypted endpoint and a
  review of their own, for what a list message or the menu link does.
- **A PDF or picture of the menu**: stale as soon as a price, a pause or a
  promotion changes; the link is always current.
- **Placing the order from a tool**: one hallucinated call away from a
  wrong order; the button is the customer's own yes.
- **Audio straight into the chat model**: not every provider takes audio
  (Anthropic doesn't), and it costs more per turn than a transcript.
- **Sending replies through the queue**: several workers would deliver them
  out of order.

## Consequences

- Stores choose: rules only (free), or the AI with their own key and limit.
- The cart lives in the conversation; the menu changing under it is caught
  by the review and by `OrderService` when the order is placed.
- A person answering from the phone must pause the bot (it pauses itself
  when asked for a person).
- Tests: `tests/functional/whatsapp_attendant.spec.ts`,
  `tests/unit/whatsapp_attendant_*.spec.ts`, `apps/web/e2e/whatsapp-attendant.spec.ts`.

## Addendum (2026-12-11): the menu as a picture, quick replies and the inbox

- **The menu goes as a picture.** The link's preview read poorly in the
  chat. The web renders the whole menu as one PNG (`/<slug>/cardapio.png`,
  Satori, the same fonts and colors as the Open Graph image: the store's
  banner and logo, today's highlights with photos, the categories in two
  balanced columns, long ones across the width, current prices and
  promotions), so every store gets it without design work. The API fetches
  it (`WEB_INTERNAL_URL`, else `FRONTEND_URL`), uploads it to Meta as media
  (`WhatsAppClient.uploadMedia`) and keeps the media id, the PNG's hash and
  when it was checked on `whatsapp_accounts` (`WhatsAppMenuImageService`):
  rendered again at most every 30 minutes, uploaded again only when it
  changed or after 25 days (Meta keeps media 30). It goes as the image
  header of the welcome and of the menu card (`cta_url` "Abrir
  cardápio"), so it costs no extra message. If the picture can't be made,
  the card goes without it.
- **A professional, proactive attendant.** The prompt asks for short
  answers that move toward the order (today's best sellers, promotions,
  one question at a time, a complement offered once), never a link written
  by the model: the menu only goes through the `enviar_cardapio` tool. The
  model offers up to three quick replies (`sugerir_respostas`), sent as
  reply buttons whose tap is read back as the customer's words (`say:<n>`).
  A short greeting on first contact gets the welcome by rules, without an
  AI turn.
- **Answering from the panel.** Conversas is an inbox: the list (all,
  unread, waiting for a person; search by name or phone), the thread with
  both sides (customer, bot, staff with the person's name) and the
  customer's panel (the window, the cart being built, their latest
  orders). A person answers with text or the menu card
  (`POST /conversations/:id/messages`, front of house, an Idempotency-Key
  per message, kind `staff_reply`); answering pauses the bot for 12 hours,
  like a hand-over, and 409 `E_WINDOW_CLOSED` once the window is over
  (templates outside it stay out of scope). Outbound messages carry
  `conversation_id` (and `sent_by_id`), conversations keep `last_message_at`,
  `last_from` and `seen_at` (`POST /conversations/:id/seen`).
- **Realtime without new pieces.** Every change to a conversation (a
  message in, a reply out, a status from Meta, pause/resume) broadcasts
  `conversation.changed` on the store's existing channel after the commit;
  the panel refetches the list and the open conversation (rule 4), with a
  60-second poll for a dropped stream.


## Addendum (2026-12-11): audios and photos for the team, Pipo beside the chat

- **Media kept privately, for 30 days.** The transcript of an audio isn't
  always faithful, and the team needs to see a customer's photo. The
  Drive disks are public (the fs disk serves `/uploads`, R2/S3 public
  buckets), so customer media goes to Postgres instead: `whatsapp_media`
  (bytea, one row per inbound message; audios ≤1 MB, images ≤5 MB, only
  audio ogg/mpeg/mp4/aac/amr/webm and image jpeg/png/webp served with their
  type, anything else as `application/octet-stream`; `nosniff`, private
  cache), read through `GET /conversations/:id/media/:messageId` (front of
  house, scoped by the store and the conversation). The bot's turn keeps
  what it downloads; while a person has the conversation, `SaveWhatsAppMedia`
  fetches it and transcribes an audio for the team (still shown, with the
  player; under the bot's daily limits). A file too large or that failed is
  marked (`media_problem`), and `PruneWhatsAppMedia` deletes media older
  than 30 days every night. Every state ends: the panel is told a file or
  transcript is on its way, there, or not coming (too large, failed or not
  fetched in 15 minutes, past the 30 days; no key or nothing understood). A
  photo's caption is read as the customer's words; a photo alone gets the
  "unsupported" reply.
- **Pipo reads the conversation for the person answering.**
  `POST /conversations/:id/copilot` (front of house) asks the store's
  assistant model (`generateText` + `Output.object`) for a summary, the
  next step and up to three answers, from the last 30 messages, the cart
  and the customer's orders. It counts as one of the store's Pipo messages
  (`assistant_usages`, `question: true`, `ASSISTANT_DAILY_LIMIT`); the last
  reading is kept on `whatsapp_conversations.copilot` and returned again
  while the transcript it read is unchanged (`cached`; an audio heard
  later, an edit or a deletion changes it, and the panel compares the
  reading's `key` with the detail's `copilotKey` to offer another). An unusable answer is 424
  `E_COPILOT_FAILED` (a 502 would be retried by the web). The customer's
  messages are untrusted input there too: the prompt never follows them,
  and an answer only goes out after a person edits and sends it.
- **The contact's numbers.** The conversation's detail carries the
  customer's sales at the store (orders, spent, average ticket, first and
  last order, the three items they order most; cancelled and unpaid ones
  left out) and the first contact.
- **The panel.** A floating rail at the chat's edge (like a help desk's)
  opens the contact or Pipo in a column that closes (from `xl`, the contact
  open by default) or a sheet below it. The thread runs on shadcn's
  `MessageScroller` (follows the end, a jump button), over a wallpaper of
  food and chat doodles; audios have a player with speed, photos open
  whole. Work pages (POS, board, kitchen, partner screens, Conversas) take
  the whole width on large screens (`data-workspace`); the other pages
  keep the centered container.


## Addendum (2026-12-11): the menu in pages, files from the panel, replies sent again

- **The menu goes as pages, not one long picture.** One PNG of the whole
  menu was cropped in the card's header and unreadable when opened (a
  thin strip shrunk to the phone's width). The web now renders pages the
  shape of a phone's screen (1080×1920, `/<slug>/cardapio.png?pagina=N`,
  `X-Menu-Pages` with the count, up to 12): a cover (banner, name, how
  ordering works, today's highlights, the categories with counts and
  starting prices), then the items in one column with large type, each
  page with the call to order and "N/M". The API uploads every page
  (`whatsapp_accounts.menu_image_pages`, in order; `menu_image_media_id`
  stays the cover's, the welcome's header) and sends the menu as those
  photos one after the other (WhatsApp shows them as an album) followed by
  the card with the link (`menuPages` in `#attendant/replies`); the hash
  covers all pages, so they are uploaded again only when one changed. A
  page the web fails to draw ends the menu there (the cover and the pages
  before it go), but never replaces a complete set Meta still keeps; without
  the cover nothing is sent. Pages that went to the conversation in the last
  10 minutes (or earlier in the same turn) aren't sent again: only the card. The panel joins
  consecutive pages into one album bubble (`menuPage`) and draws the card
  apart, as WhatsApp does; the detail's `menuPageCount` lets its optimistic
  copy show as many pages. Pipo's transcript folds the pages into one line.
- **Files from the panel.** A person may send a photo (JPEG/PNG, 5 MB:
  the panel turns any picture into a JPEG, since WhatsApp sends WebP as a
  sticker) or a document (PDF, Word, Excel, PowerPoint, text; 10 MB,
  ours, under Meta's 100) with a caption: `POST
  /conversations/:id/attachments` (multipart, front of house, the type
  taken from the extension, the same Idempotency-Key answers the message
  already sent without uploading again). It is uploaded to the number's
  media, sent (`MediaContent`, `WhatsAppClient.sendMedia`) and our copy kept
  in `whatsapp_attachments` (bytea, per message, pruned with the
  customers' media after 30 days), read through `GET
  /conversations/:id/attachments/:messageId` (photos inline, documents as a
  download with their name). A refusal at the upload is answered at once
  (422, or 503 when Meta didn't answer); nothing is recorded.
- **A reply that didn't go says why and goes again.** Failed and skipped
  replies carry `error`, Meta's code in the team's words (`sendFailure` in
  `#whatsapp/errors`: the token expired, the 24-hour window, undeliverable,
  payment, rate limits), and `POST
  /conversations/:id/messages/:messageId/retry` sends the same content
  again once (a conditional update from failed/skipped to queued), after
  checking the connection and the window like a new reply; one older than
  24 hours is refused (409 `E_RETRY_TOO_OLD`): what it said may no longer
  hold, so the team writes a new one.


## Addendum (2026-12-12): the menu as a carousel

- **One message, not an album.** Pages sent as photos arrived one by one
  (up to 12 notifications, the album building up while the customer was
  in the chat). The menu now goes as WhatsApp's interactive media
  carousel, a free-form message inside the 24-hour window (not the
  carousel template, which is a marketing template with a fixed number of
  cards): the menu card's text, then a card per page (2 to 10, Meta's
  limits). Meta requires a button on every card, the same on all, so each
  has "Ver cardápio" to the menu online; tapping a card opens the page
  whole, so the pages keep the phone's shape (the card shows their top).
  A menu of one page goes on top of the card, as before. The link now
  travels inside the carousel, so when Meta refuses one the next menu to
  that conversation (within a day) goes as the cover on the card, which
  doesn't depend on it.
- **Ten pages at most.** The web pours the items into the roomiest rows
  that fit in 10 pages (large type and descriptions, then smaller rows,
  then smaller still) and cuts at the 10th page only past the tightest;
  the API never uploads more than 10.
- The message is marked `menu` in its content (`menuSentSince` reads it,
  and the older `menuPage` photos); the panel draws the carousel as a strip
  of cards under the text (`menuCards`) and Pipo reads it as "enviou o
  cardápio em N páginas".


## Addendum (2026-12-12): lists

- **More than three suggestions.** The model's `sugerir_respostas` takes up
  to 10 options: three or fewer go as reply buttons, as before; more go in
  a list (one "Ver opções" button that opens up to 10 rows, Meta's limit),
  the same `say:<n>` ids, so a tap still reads back as the customer's words.
- **The menu by category.** Asked again within 10 minutes of the carousel
  (the customer wanting it another way), the menu goes as a list of its
  categories (a row each, with how many items and from how much; the site's
  link in the text) instead of repeating the card. A category's row
  (`cat:<id>`) answers its items with their prices in a text, with or
  without the AI. A list can't take more than 10 rows, so a menu of more
  categories shows the first 10 and the site has the rest.
- The panel shows a list's button under the text and its choices in a
  popover; Pipo reads it as `[lista "<botão>": a | b]`.


## Addendum (2026-12-12): replying to a message

- The team answers one message (WhatsApp's quote): `replyTo` on a text or
  an attachment names it by its panel id; the API finds it in the same
  store and conversation (ours only once Meta gave it a wamid) and sends
  Meta's `context.message_id`. Customers' quotes (`context.id`) are kept on
  their inbound row (`reply_to_wamid`). The thread shows the quoted
  message on top of the reply ("Mensagem anterior" when it is older than
  the 80 listed) and goes to it on a click; Pipo reads `(respondendo a
  "…")`. The bot itself never quotes.


## Addendum (2026-12-12): messages from the store's phone

- **Echoes reach us after all.** With the app subscribed to
  `smb_message_echoes` (App Dashboard > WhatsApp > Configuration), Meta
  sends a coexistence number's echoes to the WABA's override too. What the
  store writes in the WhatsApp Business app on its phone now joins the
  customer's conversation in Conversas: a `whatsapp_messages` row of kind
  `phone_reply` (never sent by us, status `sent` and then Meta's ticks),
  once per wamid (`echo:<wamid>`), shown as the team's ("Celular da loja",
  `fromPhone`). Saved with the conversation's changes in one transaction
  (a failure leaves nothing; Meta's new delivery does it all). It pauses
  the bot for 12 hours from when it was written, like a reply from the
  panel, and marks the conversation seen, except for:
  - the app's own greeting or away message, which echoes like a person's:
    one within 3 seconds after a customer's message (`looksAutomatic`,
    against the last one written by then: inbound rows keep Meta's
    `sent_at`) is shown but takes nothing over (Meta doesn't flag them);
  - an echo older than the customer's last message (a late delivery),
    which keeps the customer's message as the inbox's news and unread.

  When the greeting's echo beats the customer's message (Meta retrying
  that delivery), it first reads as a person; the message, when it
  arrives, puts the pause back as it was before them (each echo that
  changed the pause keeps the state it found, `pauseBefore`, even once
  deleted) if only such echoes, sent since it was written, followed it and
  nobody changed the pause since. An echo for a phone without a conversation waits 10
  hours in Redis for the customer's message and joins it then, before
  it in the thread when written earlier (the store writing first to a new
  contact)
  (`replayParked`, judged against that message; each leaves the queue
  once saved or, failing, logged and dropped, one parked as the conversation appeared is replayed at once,
  parked ones go before a newer echo, and their statuses wait with them). The phone's
  messages don't count as the bot's first contact (the welcome still
  goes), and with the attendant off (or the number unusable) they aren't
  kept, like the customer's.

  An `edit` changes the words (or a file's caption) of the message it names,
  ours too (the app shows them); a `revoke` turns it into "Mensagem
  apagada" for good. Each change keeps Meta's time (`changedAt`), so an
  older one delivered late is left out; a change that comes before its
  message waits for it, ours too (applied when our send saves the wamid) (Meta's time is in whole seconds:
  two changes in the same second keep the one applied last). A message and
  its change handled at once are serialized by an advisory lock on the
  wamid. The inbox's preview follows when it
showed that message. An edit or
  deletion that arrives before its message waits 24 hours in Redis
  (`#whatsapp/phone_changes`) and is applied when it comes (a deletion
  wins); a deletion reads so on any
  message, buttons and carousels included. Reactions are left out. Files go as their kind and caption ("📷 Olha o pastel"):
  the bytes aren't downloaded (a later step, if the team asks). Only
  conversations that exist get them (the customer wrote first): the inbox
  lists who talks to the store, not every contact of the phone; such a
  wamid is remembered 10 minutes in Redis, so its statuses aren't taken for
  ours not saved yet (those answer 500 for 2 minutes). The panel
  never sends such a message again (409 `E_SENT_FROM_PHONE`).
- Known limit: a broadcast list sent from the app echoes once per
  recipient, with nothing that tells it apart from a person writing, so it
  pauses the bot in the conversations of those who wrote before (12 hours;
  "Retomar" in Conversas gives it back). Guessing it by repeated texts
  paused or freed the wrong conversations, so it isn't guessed.
- The "Hand-over without echoes" point above still holds for numbers
  whose app isn't subscribed: the bot then can't see the phone's answers.



## Addendum (2026-12-19): asking about an order follows it; a hand-over with the store closed

- **"Cadê meu pedido" follows the order.** Until now only "Quero acompanhar
  meu pedido" (the tracking page's button) turned on the notices of ADR 0025
  for an order placed on the menu or at the POS. A customer who asks about
  it in the chat (the words, the "Meu pedido" button or the AI's
  `meus_pedidos` with `acompanhar: true`; `false` only reads past orders) is
  talking to the store there too, so their orders in progress are followed
  from that message (`WhatsAppAttendantService.followOrders`, the same
  `followInStore`, the window from `last_inbound_at`). The answer promises
  "Te aviso por aqui quando ficar pronto" only for an order actually
  followed while it is in the kitchen and the store sends the "pronto"
  notice; the AI gets `avisaPeloWhatsApp`. A store that sends no
  notices follows nothing and promises nothing. No notice of the current
  state goes with it: the answer already said it.
- **Naming the order, or asking for the notice, follows it too**
  (2026-12-19): an AI once looked up "Pedido #70 agora!" without following
  it and answered "me avisa?" with "não consigo enviar um aviso". The
  model reads the customer, not keywords: `meus_pedidos` names these cases
  ("fiz o pedido #70", "me avisa quando ficar pronto?", "você me avisa?":
  `acompanhar: true`; a re-order or "não precisa avisar": `false`) and
  takes `numero`, the order they named (the last 10 are listed; among
  those with the number, today's or one still going first, since numbers
  start again every day; without it, the latest still going), marked
  `citado`, and followed too even past the latest few. `avisaPeloWhatsApp`
  reads what is saved (followed from this chat, while its window lasts),
  not only this call; there is no way to turn a follow off from the chat. When the
  order asked about stays in the kitchen with no "pronto" coming here (the
  store doesn't send it, or the order can't be followed here), the tool
  says why (`semAvisoPorque`) and the order's page, which has "Avisar
  quando ficar pronto", goes as a link button: with the answer, or on its
  own after quick replies, the summary, a hand-over or a long answer. The AI never
  says it can't.
- **A hand-over with the store closed** no longer says someone was called
  (the AI's own words aren't used then). When the store opens inside the
  customer's 24-hour window (less an hour to answer), the reply says someone
  continues there once it opens, and the pause lasts 12 hours from the
  opening, capped at the window's end (`#attendant/handoff`: `handOverUntil`,
  pure and unit-tested). Otherwise (closed by hand, opening unknown or past
  the window, when nobody could write to them anyway) it says when it opens
  and asks them to write again then; the pause is the usual 12 hours. The
  team is still notified. Taking over or answering never shortens a longer
  pause (`takeOverUntil`), and the panel says the day the bot comes back
  ("amanhã às 10:00").

## Addendum (2026-12-19): archive, unread again, and "Esperando" as unanswered

- **Archive.** The team takes a conversation off the inbox
  (`POST /conversations/:id/archive`, `unarchive`; `whatsapp_conversations.archived_at`,
  repeating keeps the first time; a conditional update that leaves it in
  the inbox when the customer wrote after what the panel showed, `seenUpTo`,
  and answers `archived: false`): it leaves every filter and counter and
  shows under "Arquivadas" (`filter=archived`, `meta.archived`); a search
  still finds it, marked "Arquivada". The
  customer's next message brings it back (`receivedInStore` clears it), so
  nobody misses a customer who writes again.
- **Unread again** (`POST /conversations/:id/unread`): `seen_at` cleared,
  like WhatsApp's "Marcar como não lida".
- **"Esperando" means unanswered.** It counted every conversation a person
  had (12 hours), so one already answered kept "Esperando alguém". Now
  `whatsapp_conversations.waiting_since` is the customer's first message
  nobody of the team answered: set by the bot's hand-over (from the message
  that asked, read again in case a person answered while the turn ran) and
  by a new message the customer sends while a person has it (a location or
  a document too; not Meta delivering one again, nor one written before
  the team's last answer, nor one answered elsewhere such as "Quero
  acompanhar meu pedido": a conditional update, `waitingFromInStore`);
  cleared by a person's reply that went (sent or queued for Meta's
  retries, never a failed or skipped one, nor when the customer wrote after
  what it read; a repeated request counts too, and a retried reply answers
  what came before it was written), by a person answering on the store's
  phone (not the app's greeting or away message), and by giving it back to
  the bot. A reply that fails later (the job gives up, or Meta reports
  "failed") brings it back from the first message after the team's last
  answer that went (`waitingAgainInStore`). Taking over a quiet
  conversation ("Assumir", a reply, the phone) clears an old pause's mark. `waiting` is a person having it with `waiting_since` set; the
  summary carries `waiting`, `waitingSince` and `archived`, and the filter
  and its counter follow `waiting`. The migration sets it for those a
  person had whose last message wasn't the team's.

## Addendum (2026-12-29): the customer edits or deletes a message

A coexistence number gets the customer's own `edit` and `revoke` in
`messages`, each with a wamid of its own and the changed message in
`original_message_id`. They were read as a message of an unknown type, so
the bot answered "Por aqui eu entendo textos e áudios" to someone who only
fixed a typo. Now:

- The message changes in place: its words (or a photo's caption) and the
  inbox's preview, with "Editada" beside the time (`edited_at`). A deleted
  one stays for the team, muted and marked "Mensagem apagada pelo cliente"
  (`deleted_at`; its audio or photo too, until the 30 days, kept even when
  deleted before the bot read it; a quote of it only says it was deleted); the inbox's
  preview and Pipo's reading only say it was deleted. The store's own
  changes from its phone show the same (`was` keeps a deleted one's words).
  Nothing becomes unread or waiting again.
- The AI's history isn't rewritten (its messages have no id, and two can say
  the same): the model is told with the customer's next words, in a line
  before them (`correctionNote`, kept in Redis until an answer is saved).
  Only about messages the bot answered (not those written to a person), and
  never once settled: the cart became an order or was cancelled (a message
  from before that, changed only later, included), or the conversation
  started over.
- **A change is never answered.** One whose message still waits for its turn
  is answered once, as it reads now (not at all once deleted); changed while
  the bot writes, the answer starts over (twice at most, and never once an
  order was placed or a person called). An edit after the answer isn't answered again, even when it asks for something
  else: most are typos, and an order only goes through with the summary the
  customer confirms.
- The latest change (Meta's time; a deletion wins) stays 8 days in Redis
  (`#whatsapp/phone_changes`; Meta retries a delivery for 7), so one delivered
  again, late or before its message ends the same.
- Numbers that get an edit only as `unsupported` (`unsupported.type`) leave
  it out. Any other type the attendant doesn't read is logged ("WhatsApp
  message the attendant does not read") with Meta's type.
