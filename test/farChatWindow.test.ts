import { describe, expect, it } from 'vitest'
import { farChatWindow } from '../src/renderer/src/state/farChatWindow'

describe('another dashboard’s chat opened docked or in a window (desktop#1476 review)', () => {
  it('carries its lineage root, which its window keys the saved Pinned place by', () => {
    expect(farChatWindow({ host: 'http://far', id: 'tip', profile: 'work', title: 'Plans', lineageRoot: 'root' })).toEqual({
      id: 'tip',
      profile: 'work',
      title: 'Plans',
      host: 'http://far',
      lineageRoot: 'root'
    })
  })

  it('leaves it out when the chat is its own root, or has none', () => {
    expect(farChatWindow({ host: 'http://far', id: 'a', lineageRoot: 'a' })).not.toHaveProperty('lineageRoot')
    expect(farChatWindow({ host: 'http://far', id: 'a' })).not.toHaveProperty('lineageRoot')
  })
})
