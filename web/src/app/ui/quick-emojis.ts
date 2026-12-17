import { Injectable, computed, signal } from '@angular/core';

/** Emojis always offered in the quick bar, in this order. */
export const QUICK_EMOJIS = ['🚩', '✅', '⚠️', '📞', '❌', '🐞', '⌛', '🔄'] as const;

export const EMOJI_STORAGE_KEY = 'friendly-mindmap.quick-emojis';
export const MAX_CUSTOM_EMOJIS = 12;

export const EMOJI_CATEGORIES: { id: string; emojis: readonly string[] }[] = [
  {
    id: 'smileys',
    emojis: '😀 😃 😄 😁 😆 😅 😂 🤣 🙂 😉 😊 😍 🥰 😘 😎 🤩 🥳 🤔 🤨 😐 😴 😮 😢 😭 😡 🥺 😱 🤯 🙄 😬'.split(' '),
  },
  {
    id: 'people',
    emojis: '👍 👎 👌 ✌️ 🤞 🤝 👏 🙌 🙏 💪 👀 🧠 👋 ☝️ 👉 👈 ✍️ 🤷 🙋 👥'.split(' '),
  },
  {
    id: 'symbols',
    emojis: '✅ ❌ ⚠️ ❗ ❓ ⭐ 🚩 🏁 🔥 💡 🎯 📌 🔒 🔓 🔔 🔕 ➕ ➖ ✔️ ✖️ 🔄 ⏳ ⌛ ⏰ 🆕 🆗 ⛔ 🚫 💯 ♻️'.split(' '),
  },
  {
    id: 'hearts',
    emojis: '❤️ 🧡 💛 💚 💙 💜 🖤 🤍 💔 🔴 🟠 🟡 🟢 🔵 🟣 ⚫ ⚪ 🟥 🟩 🟦'.split(' '),
  },
  {
    id: 'objects',
    emojis: '📞 📅 📝 📎 🔗 💬 📚 📈 📉 📊 💼 🗂️ 📁 📧 🔧 🛠️ 🧪 💻 🖥️ 📱 🔍 🔑 💰 🏷️ 📦 🛍️ 🗑️ 🧾 📣'.split(' '),
  },
  {
    id: 'nature',
    emojis: '🐞 🐛 🦋 🐝 🐢 🐶 🐱 🐭 🦊 🐻 🐼 🦁 🐸 🐵 🦄 🌱 🌳 🌸 🌞 🌙 ⚡ 🌈 ☔ ❄️ 🌊'.split(' '),
  },
  {
    id: 'food',
    emojis: '🍎 🍌 🍇 🍓 🍕 🍔 🍟 🌮 🍣 🍰 🍪 ☕ 🍺 🍷 🥗 🥑 🍞 🧀 🍫 🥤'.split(' '),
  },
  {
    id: 'travel',
    emojis: '🚀 ✈️ 🚗 🚲 🚆 🏠 🏢 🏖️ ⛰️ 🗺️ 🧭 🎉 🎁 🏆 🎮 🎵 🎬 ⚽ 🎨 🎲'.split(' '),
  },
];

/** Lowercase search terms per emoji, so the picker can filter by keyword ("mouse" -> mouse face). */
export const EMOJI_KEYWORDS: Readonly<Record<string, readonly string[]>> = {
  '🐭': ['mouse', 'mice', 'face', 'animal'],
  '🛍️': ['shopping', 'bag', 'bags', 'shop', 'store'],
  '🐞': ['bug', 'insect', 'beetle', 'ladybug'],
  '🚩': ['flag', 'red', 'marker'],
  '✅': ['check', 'done', 'ok', 'yes', 'tick'],
  '⚠️': ['warning', 'caution', 'alert'],
  '📞': ['phone', 'call', 'telephone'],
  '❌': ['cross', 'no', 'cancel', 'wrong'],
  '⌛': ['hourglass', 'time', 'wait', 'slow'],
  '🔄': ['refresh', 'reload', 'sync', 'repeat'],
  '🔥': ['fire', 'hot', 'flame', 'lit'],
  '💡': ['idea', 'light', 'bulb', 'tip'],
  '⭐': ['star', 'favorite'],
  '❤️': ['heart', 'love', 'red'],
  '👍': ['thumbs', 'like', 'ok', 'yes', 'approve'],
  '👎': ['thumbs', 'dislike', 'no'],
  '🙏': ['thanks', 'please', 'pray'],
  '💪': ['strong', 'muscle', 'power'],
  '👀': ['eyes', 'look', 'watch', 'see'],
  '🧠': ['brain', 'think', 'smart'],
  '🎯': ['target', 'goal', 'bullseye'],
  '📌': ['pin', 'pushpin'],
  '🔒': ['lock', 'locked', 'private', 'secure'],
  '🔓': ['unlock', 'open', 'public'],
  '🔔': ['bell', 'notification', 'reminder'],
  '⏰': ['alarm', 'clock', 'time'],
  '💯': ['hundred', 'score', 'perfect'],
  '🚀': ['rocket', 'launch', 'fast', 'space'],
  '✈️': ['plane', 'airplane', 'flight', 'travel'],
  '🚗': ['car', 'auto', 'drive'],
  '🏠': ['home', 'house'],
  '🏢': ['office', 'building', 'work'],
  '🎉': ['party', 'celebrate', 'confetti'],
  '🎁': ['gift', 'present'],
  '🏆': ['trophy', 'win', 'cup'],
  '🎮': ['game', 'gaming', 'controller'],
  '🎵': ['music', 'note', 'song'],
  '🎬': ['movie', 'film', 'clapper'],
  '⚽': ['soccer', 'football', 'ball'],
  '🎨': ['art', 'paint', 'palette'],
  '🎲': ['dice', 'game', 'random'],
  '🍎': ['apple', 'fruit'],
  '🍕': ['pizza', 'food'],
  '🍔': ['burger', 'food'],
  '☕': ['coffee', 'drink', 'cafe'],
  '🍺': ['beer', 'drink'],
  '📝': ['note', 'memo', 'write', 'pencil'],
  '📎': ['paperclip', 'attach'],
  '🔗': ['link', 'chain'],
  '💬': ['chat', 'comment', 'speech', 'bubble'],
  '📚': ['books', 'library', 'read'],
  '📊': ['chart', 'stats', 'graph', 'bar'],
  '💼': ['briefcase', 'work', 'business'],
  '📁': ['folder', 'files'],
  '📧': ['email', 'mail', 'envelope'],
  '🔧': ['wrench', 'tool', 'fix', 'repair'],
  '🛠️': ['tools', 'hammer', 'repair'],
  '💻': ['computer', 'laptop', 'pc'],
  '📱': ['phone', 'mobile', 'cell'],
  '🔍': ['search', 'find', 'magnifier'],
  '🔑': ['key', 'password', 'access'],
  '💰': ['money', 'cash', 'rich'],
  '🏷️': ['label', 'tag', 'price'],
  '📦': ['box', 'package', 'parcel'],
  '🗑️': ['trash', 'delete', 'bin'],
  '📣': ['announcement', 'megaphone', 'loud'],
  '🐶': ['dog', 'puppy', 'pet'],
  '🐱': ['cat', 'kitten', 'pet'],
  '🦊': ['fox', 'animal'],
  '🐻': ['bear', 'animal'],
  '🐼': ['panda', 'animal'],
  '🦁': ['lion', 'animal'],
  '🐸': ['frog', 'animal'],
  '🐵': ['monkey', 'animal'],
  '🦄': ['unicorn', 'magic', 'animal'],
  '🌱': ['plant', 'seedling', 'grow'],
  '🌳': ['tree', 'nature'],
  '🌸': ['flower', 'blossom', 'nature'],
  '🌞': ['sun', 'sunny', 'weather'],
  '🌙': ['moon', 'night'],
  '⚡': ['lightning', 'bolt', 'zap', 'energy'],
  '🌈': ['rainbow'],
  '❄️': ['snow', 'snowflake', 'cold', 'winter'],
  '🌊': ['wave', 'ocean', 'sea', 'water'],
};

/** Categories filtered by a keyword query; the emoji itself always matches its own text. */
export function filterEmojis(query: string): { id: string; emojis: string[] }[] {
  const q = query.trim().toLowerCase();
  if (!q) return EMOJI_CATEGORIES.map((c) => ({ id: c.id, emojis: [...c.emojis] }));
  return EMOJI_CATEGORIES.map((c) => ({
    id: c.id,
    emojis: c.emojis.filter(
      (e) => e.toLowerCase().includes(q) || (EMOJI_KEYWORDS[e] ?? []).some((k) => k.includes(q) || q.includes(k)),
    ),
  })).filter((c) => c.emojis.length > 0);
}

const EMOJI_START = /^(\p{Extended_Pictographic}|\p{Regional_Indicator}|[#*0-9]\uFE0F?\u20E3)/u;

/** The first emoji in `text` (with its modifiers and joiners), or null when it does not start with one. */
export function firstEmoji(text: string): string | null {
  const input = text.trim();
  if (!input) return null;
  const Segmenter = (Intl as unknown as { Segmenter?: new (l?: string, o?: { granularity: 'grapheme' }) => { segment(s: string): Iterable<{ segment: string }> } }).Segmenter;
  const first = Segmenter ? [...new Segmenter(undefined, { granularity: 'grapheme' }).segment(input)][0]?.segment : Array.from(input)[0];
  return first && EMOJI_START.test(first) ? first : null;
}

function readCustom(): string[] {
  try {
    const raw = typeof localStorage === 'undefined' ? null : localStorage.getItem(EMOJI_STORAGE_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((e): e is string => typeof e === 'string' && firstEmoji(e) === e).slice(-MAX_CUSTOM_EMOJIS);
  } catch {
    return [];
  }
}

/** The quick emoji list: the fixed set, then whatever the user picked, kept in the browser. */
@Injectable({ providedIn: 'root' })
export class QuickEmojis {
  private readonly picked = signal<string[]>(readCustom());
  readonly custom = this.picked.asReadonly();
  readonly all = computed<string[]>(() => [...QUICK_EMOJIS, ...this.picked()]);

  /** Appends a picked emoji after the fixed ones; emojis already in the list stay where they are. */
  remember(emoji: string): void {
    if (this.all().includes(emoji)) return;
    this.picked.update((list) => [...list, emoji].slice(-MAX_CUSTOM_EMOJIS));
    this.persist();
  }

  /** Replaces the custom quick-bar emojis (validated, deduped, capped) and persists the order. */
  setCustom(list: string[]): void {
    const clean = [...new Set(list.filter((e) => typeof e === 'string' && firstEmoji(e) === e))].slice(0, MAX_CUSTOM_EMOJIS);
    this.picked.set(clean);
    this.persist();
  }

  private persist(): void {
    try {
      if (typeof localStorage !== 'undefined') localStorage.setItem(EMOJI_STORAGE_KEY, JSON.stringify(this.picked()));
    } catch {
      // Private mode or full storage: the list lasts for this visit only.
    }
  }
}
