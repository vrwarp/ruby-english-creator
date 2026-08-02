/**
 * An alternate (context-dependent) Chinese gloss for an English word. The
 * alternate applies when the word is immediately preceded by `before` and a
 * space (e.g. "river bank" glosses 河岸 instead of the default 银行).
 */
export interface GlossAlternate {
  gloss: string // alternate Chinese gloss, e.g. "河岸"
  before: string // preceding word (lowercase) that triggers it, e.g. "river"
}

/** An English vocabulary word mapped to the Chinese gloss drawn above it */
export interface GlossEntry {
  word: string // lowercase ASCII word, e.g. "bank"
  gloss: string // default Chinese gloss, e.g. "银行"
  alternates?: GlossAlternate[]
  /**
   * Written with a capital wherever it appears — months, weekdays,
   * nationalities. The font reads a mid-sentence capital as a proper name and
   * leaves it plain (see scripts/inject-gloss-gsub.py), which would silence
   * exactly the words a reader most wants glossed: "on Sunday", "in
   * September". These keep their gloss anywhere.
   */
  capitalised?: boolean
}
