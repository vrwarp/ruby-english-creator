import type { GlossEntry } from './types.js'

/**
 * Worship / faith overlay.
 *
 * Church English is a register, not a vocabulary: the words are ordinary
 * English words carrying senses a general dictionary does not lead with.
 * "Rest" is 安息, not 休息; "the Word" is 话语, not 词语; "grace" is 恩典,
 * not 优雅. Glossing a hymn sheet from the general dictionary produces
 * fluent nonsense, and glossing a news article from the church one is worse
 * — a story about a judge becomes a story about judgement day.
 *
 * So the register is a separate layer. src/gloss-data.ts holds the everyday
 * sense of each of these words, and this overlay replaces them:
 *
 *   npm run build:font -- --overlay worship
 *
 * Words with no everyday competitor (jesus, hallelujah, apostle, psalm) are
 * not here — they live in the main dictionary, where they do no harm.
 */
export const WORSHIP_OVERLAY: GlossEntry[] = [
  // --- the fruit of the Spirit and its neighbours ---
  { word: 'grace', gloss: '恩典' },
  { word: 'faith', gloss: '信心' },
  { word: 'faithful', gloss: '信实' },
  { word: 'faithfulness', gloss: '信实' },
  { word: 'hope', gloss: '盼望' },
  { word: 'joy', gloss: '喜乐' },
  { word: 'peace', gloss: '平安' },
  { word: 'patience', gloss: '忍耐' },
  { word: 'kindness', gloss: '恩慈' },
  { word: 'goodness', gloss: '良善' },
  { word: 'gentleness', gloss: '温柔' },
  { word: 'compassion', gloss: '怜恤' },
  { word: 'humble', gloss: '谦卑' },
  { word: 'humility', gloss: '谦卑' },

  // --- God and the Spirit ---
  { word: 'spirit', gloss: '圣灵' },
  { word: 'holy', gloss: '圣洁' },
  { word: 'holiness', gloss: '圣洁' },
  { word: 'mighty', gloss: '全能' },
  { word: 'king', gloss: '王' },
  { word: 'kingdom', gloss: '国度' },
  { word: 'throne', gloss: '宝座' },
  { word: 'crown', gloss: '冠冕' },
  { word: 'power', gloss: '能力' },
  { word: 'glorious', gloss: '荣美' },

  // --- worship itself ---
  { word: 'worship', gloss: '敬拜' },
  { word: 'praise', gloss: '赞美' },
  { word: 'pray', gloss: '祷告' },
  { word: 'prayer', gloss: '祷告' },
  { word: 'exalt', gloss: '高举' },
  { word: 'honor', gloss: '尊崇' },
  { word: 'honour', gloss: '尊崇' },
  { word: 'worthy', gloss: '配得' },
  { word: 'wonderful', gloss: '奇妙' },
  { word: 'amazing', gloss: '奇异' },
  { word: 'offering', gloss: '奉献' },
  { word: 'testimony', gloss: '见证' },
  { word: 'witness', gloss: '见证人' },

  // --- salvation ---
  { word: 'salvation', gloss: '救恩' },
  { word: 'cross', gloss: '十字架' },
  { word: 'blessed', gloss: '蒙福' },
  { word: 'forgive', gloss: '饶恕' },
  { word: 'forgiveness', gloss: '赦免' },
  { word: 'righteous', gloss: '公义' },
  { word: 'righteousness', gloss: '公义' },
  { word: 'judge', gloss: '审判' },
  { word: 'judgment', gloss: '审判' },
  { word: 'judgement', gloss: '审判' },
  { word: 'heal', gloss: '医治' },
  { word: 'healing', gloss: '医治' },
  { word: 'risen', gloss: '复活' },
  { word: 'miracle', gloss: '神迹' },
  { word: 'covenant', gloss: '圣约' },
  { word: 'creator', gloss: '创造主' },

  // --- the life ---
  { word: 'word', gloss: '话语' },
  { word: 'words', gloss: '话语' },
  { word: 'truth', gloss: '真理' },
  { word: 'trust', gloss: '信靠' },
  { word: 'obey', gloss: '顺服' },
  { word: 'serve', gloss: '服事' },
  { word: 'rest', gloss: '安息' },
  { word: 'church', gloss: '教会' },
  { word: 'temple', gloss: '圣殿' },
  // ECDICT leads "arise" with 站立, to stand; the call to rise is 起来.
  { word: 'arise', gloss: '起来' },
  { word: 'arises', gloss: '起来' },
  { word: 'arose', gloss: '起来' },
  { word: 'arisen', gloss: '起来' },
]
