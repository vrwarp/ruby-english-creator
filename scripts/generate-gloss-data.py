#!/usr/bin/env python3
"""
Generate src/gloss-generated.json — the bulk English → Chinese vocabulary for
the English gloss font — from ECDICT (github.com/skywind3000/ECDICT, MIT).

Selection: entries tagged `zk` (中考, China's grade-9 exam list), `gk`
(高考, high school), or `cet4` (college band 4 — needed because everyday
words like "solution" and "community" carry only that tag), plus a
frequency fallback: untagged words of 3+ letters whose COCA/BNC rank is
within FREQ_FALLBACK_RANK (calibrated so "substitution", rank ~10.7k, is in
while deep-vocabulary corpus noise like "squall"/"volition", rank ~19-20k,
stays out). The exam lists omit many common derivations
("substitute" is tagged, "substitution" is not — ECDICT's `exchange` field
covers inflections, never derivations), and the fallback sweeps those in.
Together these approximate a 9th-grade English reading vocabulary, expanded
with their inflected forms from the `exchange` field (GSUB cannot stem, so
every surface form needs an entry).

Gloss extraction from the `translation` field: take the first sense line,
strip the part-of-speech prefix, split on Chinese/ASCII separators, and keep
the first token that is pure Han and at most MAX_GLOSS_LEN characters. Lines
with domain markers ([医], [计], …) and glosses with Latin letters or
ellipses (在...里) are skipped — which conveniently filters out most
prepositions that have no stable standalone gloss.

The curated dictionary in src/gloss-data.ts always wins: it is loaded here
and its words are excluded from the generated output, along with the closed-
class function words listed in src/function-words.json (grammar, not
vocabulary — see that file) and a few forms whose competing senses are both
too common to guess at.

Output order is corpus frequency (most useful first), not alphabetical: a
size-capped build takes a prefix of the vocabulary, so the order is what
decides which words survive in a smaller font.

Usage:
    python3 scripts/generate-gloss-data.py [path/to/ecdict.csv]

Downloads ecdict.csv (~66 MB) to data/english/ecdict.csv via curl when the
file is missing. The output src/gloss-generated.json is committed; the raw
CSV is gitignored.
"""

import csv
import json
import os
import re
import subprocess
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_CSV = os.path.join(ROOT, 'data', 'english', 'ecdict.csv')
OUT_PATH = os.path.join(ROOT, 'src', 'gloss-generated.json')
CURATED_PATH = os.path.join(ROOT, 'src', 'gloss-data.ts')
ECDICT_URL = (
    'https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.csv'
)

GRADE_TAGS = {'zk', 'gk', 'cet4'}
# Untagged words at or above this corpus-frequency rank are included too;
# they must have 3+ letters (two-letter corpus noise like "el"/"da" ranks
# deceptively high).
FREQ_FALLBACK_RANK = 12000
MAX_GLOSS_LEN = 6
WORD_RE = re.compile(r'^[a-z]{2,20}$')
HAN_RE = re.compile(r'^[㐀-䶿一-鿿]+$')
POS_RE = re.compile(
    r'^(?:n|v|vt|vi|a|ad|adj|adv|prep|conj|pron|art|num|int|interj|aux|na|s|u|c'
    r')\.\s*'
)
SEP_RE = re.compile(r'[,;，；、]')

FUNCTION_WORDS_PATH = os.path.join(ROOT, 'src', 'function-words.json')

# Forms whose competing senses are both too common for a fixed gloss to be
# safe. ("may"/"march": lowercase is the auxiliary/verb, not the month.)
AMBIGUOUS = {'march', 'may', 'lives', 'left', 'wont'}


def function_words():
    """The closed-class words that stay unglossed — see the file's own
    _comment for why. Shared with test/gloss.test.ts so the vocabulary cannot
    reacquire them on a regeneration."""
    with open(FUNCTION_WORDS_PATH, encoding='utf-8') as f:
        classes = json.load(f)
    return {
        word
        for name, words in classes.items()
        if not name.startswith('_')
        for word in words
    }

# exchange-field codes that are real surface forms of the same lexeme
EXCHANGE_CODES = {'p', 'd', 'i', '3', 's', 'r', 't'}


def curated_words():
    """Words already present in the curated src/gloss-data.ts dictionary."""
    with open(CURATED_PATH, encoding='utf-8') as f:
        return set(re.findall(r"word: '([a-z]+)'", f.read()))


def extract_gloss(translation: str):
    """First short pure-Han sense from an ECDICT translation field."""
    if not translation:
        return None
    # The field stores newlines as literal \r\n / \n escape sequences.
    for line in re.split(r'\\r\\n|\\n|\r|\n', translation):
        line = line.strip()
        if not line or line.startswith('['):
            continue
        line = POS_RE.sub('', line)
        for token in SEP_RE.split(line):
            token = token.strip()
            if HAN_RE.fullmatch(token) and len(token) <= MAX_GLOSS_LEN:
                return token
    return None


def inflected_forms(exchange: str):
    for part in (exchange or '').split('/'):
        if ':' not in part:
            continue
        code, form = part.split(':', 1)
        if code in EXCHANGE_CODES and WORD_RE.fullmatch(form):
            yield form


def frequency(row):
    for key in ('frq', 'bnc'):
        value = row.get(key) or ''
        if value.isdigit() and int(value) > 0:
            return int(value)
    return 10**9


def main():
    csv_path = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_CSV
    if not os.path.exists(csv_path):
        print(f'{csv_path} missing; downloading ECDICT (~66 MB)...',
              file=sys.stderr)
        os.makedirs(os.path.dirname(csv_path), exist_ok=True)
        subprocess.run(['curl', '-sSL', '-o', csv_path, ECDICT_URL],
                       check=True)

    curated = curated_words()
    excluded = function_words() | AMBIGUOUS
    skip = curated | excluded
    print(f'curated words (kept authoritative): {len(curated)}')
    print(f'unglossed by policy (function words + ambiguous): {len(excluded)}')

    lemmas = []
    with open(csv_path, newline='', encoding='utf-8') as f:
        for row in csv.DictReader(f):
            word = row['word']
            tags = set((row.get('tag') or '').split())
            if not WORD_RE.fullmatch(word):
                continue
            graded = bool(tags & GRADE_TAGS)
            frequent = len(word) >= 3 and frequency(row) <= FREQ_FALLBACK_RANK
            if not graded and not frequent:
                continue
            gloss = extract_gloss(row.get('translation') or '')
            if gloss is None:
                continue
            lemmas.append((frequency(row), word, gloss,
                           list(inflected_forms(row.get('exchange') or ''))))

    # Frequent lemmas claim surface forms first, so e.g. "saw" belongs to
    # "see" (p:saw) or the lemma "saw", whichever is more frequent.
    lemmas.sort(key=lambda item: (item[0], item[1]))
    taken = dict()
    n_lemma = 0
    for _freq, word, gloss, _forms in lemmas:
        if word not in taken and word not in skip:
            taken[word] = gloss
            n_lemma += 1
    n_inflected = 0
    for _freq, _word, gloss, forms in lemmas:
        for form in forms:
            if form not in taken and form not in skip:
                taken[form] = gloss
                n_inflected += 1

    # Emitted most-useful-first, not alphabetically: `taken` was filled in
    # corpus-frequency order (lemmas, then their inflected forms), and the
    # size-capped builds (index.ts --limit) take a prefix of this list, so the
    # order decides which words a smaller font keeps.
    entries = [{'word': w, 'gloss': g} for w, g in taken.items()]
    with open(OUT_PATH, 'w', encoding='utf-8') as f:
        json.dump(entries, f, ensure_ascii=False, indent=2)
        f.write('\n')
    print(f'zk/gk lemmas with usable gloss: {n_lemma}')
    print(f'inflected forms added: {n_inflected}')
    print(f'wrote: {OUT_PATH} ({len(entries)} entries)')


if __name__ == '__main__':
    main()
