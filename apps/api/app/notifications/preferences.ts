/**
 * A person's notification choices, without I/O: push and e-mail per type
 * (the bell always records everything), only what differs from the
 * template's defaults kept, and stores muted entirely.
 */

export type Channel = 'push' | 'email'
export type Delivery = Record<Channel, boolean>

/** Per notification type, only the channels that differ from its defaults. */
export type ChannelChoices = Record<string, Partial<Delivery>>

/** What the rules read of a template. */
export type ChannelDefaults = { defaults: Delivery }

/** The person's saved choices (null: never saved, the defaults). */
export type SavedChoices = { channels: ChannelChoices; mutedStoreIds: string[] } | null

/** The type's channels for the person: their choice, else the template's default. */
export function channelsFor(
  saved: SavedChoices,
  type: string,
  template: ChannelDefaults
): Delivery {
  const choice = saved?.channels[type]
  return {
    push: choice?.push ?? template.defaults.push,
    email: choice?.email ?? template.defaults.email,
  }
}

/**
 * How a notification reaches the person besides the bell: their channels,
 * or nothing from a store they muted.
 */
export function deliveryFor(
  saved: SavedChoices,
  type: string,
  template: ChannelDefaults,
  storeId: string | null
): Delivery {
  if (storeId && saved?.mutedStoreIds.includes(storeId)) return { push: false, email: false }
  return channelsFor(saved, type, template)
}

/**
 * What to keep of the screen's whole choice: per type the person may
 * receive (`allowed`), only the channels that differ from its defaults, so
 * a later change of a default still reaches everyone who never touched it.
 * Types they can't receive are dropped.
 */
export function choicesToKeep(
  input: Record<string, Delivery>,
  allowed: ReadonlyMap<string, ChannelDefaults>
): ChannelChoices {
  const kept: ChannelChoices = {}
  for (const [type, choice] of Object.entries(input)) {
    const template = allowed.get(type)
    if (!template) continue
    const entry: Partial<Delivery> = {}
    if (choice.push !== template.defaults.push) entry.push = choice.push
    if (choice.email !== template.defaults.email) entry.email = choice.email
    if (Object.keys(entry).length) kept[type] = entry
  }
  return kept
}

/** The muted stores to keep: each once, and only stores the person works in. */
export function mutedToKeep(input: string[], mine: ReadonlySet<string>) {
  return [...new Set(input)].filter((id) => mine.has(id))
}
