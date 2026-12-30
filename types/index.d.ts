export type KnowledgeBase = {
  slug: string
  path: string
  name: string
  description: string
  text: string
  version: number
  /** The moment its code was last read, ISO 8601. Null when the file names none. */
  lastUpdated: string | null
  /** The GitHub repositories it describes, as `owner/name`. */
  repos: string[]
  /** Titles of the sections a chat is given in full from the start. */
  alwaysIncluded: string[]
}

export type View = {
  mode: 'list' | 'read' | 'edit' | 'add' | 'remove'
  slug: string | null
  problem: string | null
}

/** A fingerprint of the text Claude was given of each knowledge base in this chat, by slug. */
export type Given = Record<string, number>

declare module 'claude-code' {
  interface PluginState {
    'knowledge-bases': { bases: Shaped<KnowledgeBase[]>; view: Shaped<View>; included: Shaped<string[]>; given: Shaped<Given>; givenAfter: Shaped<string | null> }
  }
}
