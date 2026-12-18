import { describe, expect, it } from 'vitest'
import { parseBadges, parseIrcLine, splitTwitchEmotes, toChatEvent, twitchEmoteUrl } from './twitch-irc.ts'

// Shaped like the examples in https://dev.twitch.tv/docs/chat/irc/ and the tag reference.
const PRIVMSG =
  '@badge-info=subscriber/8;badges=moderator/1,subscriber/6;color=#0D4200;display-name=Ronni;emotes=25:0-4,12-16/1902:6-10;id=b34ccfc7-4977-403a-8a94-33c6bac34fb8;mod=1;tmi-sent-ts=1507246572675;user-id=1337 :ronni!ronni@ronni.tmi.twitch.tv PRIVMSG #ronni :Kappa Keepo Kappa'

describe('parseIrcLine', () => {
  it('splits tags, prefix, command and params', () => {
    const line = parseIrcLine(PRIVMSG)!
    expect(line.command).toBe('PRIVMSG')
    expect(line.prefix).toBe('ronni!ronni@ronni.tmi.twitch.tv')
    expect(line.params).toEqual(['#ronni', 'Kappa Keepo Kappa'])
    expect(line.tags['display-name']).toBe('Ronni')
  })

  it('reads PING and unescapes tag values', () => {
    expect(parseIrcLine('PING :tmi.twitch.tv')).toMatchObject({ command: 'PING', params: ['tmi.twitch.tv'] })
    const line = parseIrcLine('@system-msg=a\\sb\\:c\\\\d :tmi.twitch.tv USERNOTICE #x')!
    expect(line.tags['system-msg']).toBe('a b;c\\d')
  })

  it('returns null for an empty line', () => {
    expect(parseIrcLine('')).toBeNull()
  })
})

describe('splitTwitchEmotes', () => {
  it('cuts emotes out of the text in order', () => {
    expect(splitTwitchEmotes('Kappa Keepo Kappa', '25:0-4,12-16/1902:6-10')).toEqual([
      { type: 'emote', text: 'Kappa', url: twitchEmoteUrl('25') },
      { type: 'text', text: ' ' },
      { type: 'emote', text: 'Keepo', url: twitchEmoteUrl('1902') },
      { type: 'text', text: ' ' },
      { type: 'emote', text: 'Kappa', url: twitchEmoteUrl('25') },
    ])
  })

  it('counts code points, so CJK and emoji before an emote do not shift it', () => {
    // "加油😀 Kappa": 加 油 😀 space = 4 code points, Kappa at 4-8.
    expect(splitTwitchEmotes('加油😀 Kappa', '25:4-8')).toEqual([
      { type: 'text', text: '加油😀 ' },
      { type: 'emote', text: 'Kappa', url: twitchEmoteUrl('25') },
    ])
  })

  it('ignores ranges past the end of the text', () => {
    expect(splitTwitchEmotes('hi', '25:0-9')).toEqual([{ type: 'text', text: 'hi' }])
  })
})

describe('toChatEvent', () => {
  it('turns a PRIVMSG into a message', () => {
    const e = toChatEvent(parseIrcLine(PRIVMSG)!)
    expect(e?.type).toBe('message')
    if (e?.type !== 'message') return
    expect(e.message).toMatchObject({
      id: 'b34ccfc7-4977-403a-8a94-33c6bac34fb8',
      platform: 'twitch',
      at: 1507246572675,
      author: { id: '1337', name: 'Ronni', color: '#0D4200' },
    })
    expect(e.message.author.badges.map((b) => b.id)).toEqual(['moderator', 'subscriber'])
    expect(e.message.parts).toHaveLength(5)
  })

  it('marks /me lines and bits', () => {
    const e = toChatEvent(parseIrcLine('@bits=100;color=;display-name= :fan!fan@fan.tmi.twitch.tv PRIVMSG #x :\u0001ACTION cheers\u0001')!)
    if (e?.type !== 'message') throw new Error('expected a message')
    expect(e.message.action).toBe(true)
    expect(e.message.parts).toEqual([{ type: 'text', text: 'cheers' }])
    expect(e.message.paid).toEqual({ label: '100 bits' })
    expect(e.message.author.name).toBe('fan')
    expect(e.message.author.color).toBeUndefined()
  })

  it('turns CLEARMSG and CLEARCHAT into deletes and clears', () => {
    expect(toChatEvent(parseIrcLine('@login=x;target-msg-id=abc :tmi.twitch.tv CLEARMSG #x :bad')!)).toEqual({ type: 'delete', id: 'abc' })
    expect(toChatEvent(parseIrcLine('@ban-duration=60;target-user-id=42 :tmi.twitch.tv CLEARCHAT #x :someone')!)).toEqual({
      type: 'clear',
      authorId: '42',
    })
    expect(toChatEvent(parseIrcLine('@room-id=1 :tmi.twitch.tv CLEARCHAT #x')!)).toEqual({ type: 'clear' })
  })

  it('ignores lines the view does not need', () => {
    expect(toChatEvent(parseIrcLine(':tmi.twitch.tv 001 justinfan123 :Welcome, GLHF!')!)).toBeNull()
  })
})

describe('parseBadges', () => {
  it('keeps known badge sets and drops the rest', () => {
    expect(parseBadges('broadcaster/1,glhf-pledge/1,vip/1').map((b) => b.id)).toEqual(['broadcaster', 'vip'])
    expect(parseBadges(undefined)).toEqual([])
  })
})
