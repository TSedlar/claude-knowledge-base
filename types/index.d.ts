export type KnowledgeBase = {
  slug: string
  path: string
  name: string
  description: string
  text: string
  version: number
}

export type View = {
  mode: 'list' | 'read' | 'edit' | 'add' | 'remove'
  slug: string | null
  problem: string | null
}

/** The version of each knowledge base Claude was given in this chat, by slug. */
export type Given = Record<string, number>

declare module 'claude-code' {
  interface PluginState {
    'knowledge-bases': { bases: Shaped<KnowledgeBase[]>; view: Shaped<View>; included: Shaped<string[]>; given: Shaped<Given>; givenAfter: Shaped<string | null> }
  }
}
