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
# Untagged words at or above this corpus-frequency rank are included too.
# The length floor is 4: corpus frequency ranks three-letter noise
# deceptively high, and at three letters it is almost all first names (tom,
# amy, jed), acronyms (ceo, gop, dos) and clipped senses (los → 视线, mes →
# 我). Anything genuinely useful at that length — sun, day, car — is on a
# graded word list and comes in that way instead.
FREQ_FALLBACK_MIN_LETTERS = 4
FREQ_FALLBACK_RANK = 12000
MAX_GLOSS_LEN = 6
WORD_RE = re.compile(r'^[a-z]{2,20}$')
HAN_RE = re.compile(r'^[㐀-䶿一-鿿]+$')
POS_RE = re.compile(
    r'^(n|v|vt|vi|a|ad|adj|adv|prep|conj|pron|art|num|int|interj|aux|na|s|u|c'
    r')\.\s*'
)
SEP_RE = re.compile(r'[,;，；、]')
# ECDICT parenthesises the optional half of a sense: "(使)开始", "一年(生)".
# The parenthesis is what stops the token being pure Han, and dropping it
# leaves the word — without it "commence" glossed as 得学位, to graduate.
PAREN_RE = re.compile(r'[(（][^)）]*[)）]|[(（)）]')

FUNCTION_WORDS_PATH = os.path.join(ROOT, 'src', 'function-words.json')

# Forms whose competing senses are both too common for a fixed gloss to be
# safe. ("may"/"march": lowercase is the auxiliary/verb, not the month.)
AMBIGUOUS = {'march', 'may', 'lives', 'left', 'wont'}

# ECDICT's exchange field invents plurals for the pronouns — s:mes for "me",
# s:hims for "him" — and the curated pronoun glosses then propagate onto
# them. They are not English words.
AMBIGUOUS |= {'mes', 'hims', 'thems', 'yous', 'wes', 'shes', 'hes'}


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

# exchange-field codes that are real surface forms of the same lexeme, mapped
# to the part of speech that form necessarily is. A past tense is a verb no
# matter which sense ECDICT happens to list first, and a plural is a noun.
EXCHANGE_CODES = {
    'p': 'v',  # past tense
    'd': 'v',  # past participle
    'i': 'v',  # -ing form
    '3': 'v',  # third person singular
    's': 'n',  # plural
    'r': 'a',  # comparative
    't': 'a',  # superlative
}

# ECDICT tags each sense line with its part of speech; these collapse to the
# three that inflection tells us about.
POS_FAMILY = {
    'n': 'n',
    'v': 'v',
    'vt': 'v',
    'vi': 'v',
    'a': 'a',
    'adj': 'a',
    'ad': 'ad',
    'adv': 'ad',
}

# A suffix that all but settles a word's class, for the words inflection says
# nothing about. ECDICT orders senses noun-first, which reads "monthly" as
# 月刊 — the magazine. Preferring the class the suffix implies costs nothing
# when the entry has no such line. -ive is absent on purpose: English uses it
# for nouns as freely as adjectives (relative, objective, detective).
SUFFIX_PREFERENCE = (
    ('ly', ('a', 'ad')),
    ('ous', ('a',)),
    ('ful', ('a',)),
    ('less', ('a',)),
    ('ness', ('n',)),
    ('tion', ('n',)),
    ('ment', ('n',)),
    ('ity', ('n',)),
)


def preferred_families(word: str):
    for suffix, families in SUFFIX_PREFERENCE:
        if word.endswith(suffix) and len(word) > len(suffix) + 2:
            return families
    return ()


def curated_glosses():
    """word → gloss for the hand-checked src/gloss-data.ts dictionary."""
    with open(CURATED_PATH, encoding='utf-8') as f:
        source = f.read()
    source = source[: source.index('const GENERATED_GLOSS_ENTRIES')]
    return dict(
        re.findall(r"word: '([a-z]+)',[^}]*?gloss: '([^']+)'", source))


def sense_lines(translation: str):
    """(part-of-speech family, senses) for each usable line of a translation.

    The field stores newlines as literal \\r\\n / \\n escape sequences, and
    marks domain-specific senses with a bracket ([医], [计]) that we skip.
    """
    for line in re.split(r'\\r\\n|\\n|\r|\n', translation or ''):
        line = line.strip()
        if not line or line.startswith('['):
            continue
        tag = POS_RE.match(line)
        family = POS_FAMILY.get(tag.group(1)) if tag else None
        yield family, POS_RE.sub('', line)


def usable_tokens(line: str):
    # Parentheses come off the whole line first: a separator *inside* one
    # ("五官(嘴、鼻、口等)") would otherwise split it into fragments that look
    # like words once the brackets are gone.
    for token in SEP_RE.split(PAREN_RE.sub('', line)):
        token = token.strip()
        if HAN_RE.fullmatch(token) and len(token) <= MAX_GLOSS_LEN:
            yield token


# Frames ECDICT wraps a verb in to spell out a causative, which English says
# in one word: 使失望 is "disappoint", 令人满意 is "satisfy".
CAUSATIVE_PREFIXES = ('使人', '令人', '使')


def candidate(token: str, pos: str):
    """`(gloss, tier)` for one token, or None if it cannot serve as a gloss.

    ECDICT's sense lists mix plain words with glosses that only make sense
    inside a definition, and taking the first token regardless produced
    "reported" → 报告的 (an adjective, for a verb) and "climbing" →
    攀缘而登的. Those are dropped outright in favour of a later token.

    A causative frame is instead *repaired* — 使混乱 → 混乱 — but demoted to
    tier 1, so a plainly worded sense on the same line still wins. That order
    matters: ECDICT lists the causative first even when it is not the usual
    English meaning, and stripping without demoting turned "fix" into 固定
    (make fast) rather than 修理, and "satisfy" into 满意 rather than 满足.
    Repair is what keeps confuse, enable, frighten and a few hundred others,
    whose *only* listed sense is a causative frame.
    """
    tier = 0
    # A causative frame is a verb's, but ECDICT tags the line by whatever the
    # headword is, so "reunification" arrives as a noun reading 使重新统一.
    # Four characters or more is a frame whatever the part of speech; three
    # or fewer is a word in its own right — 使用者, 使命, 使馆.
    if pos == 'v' or len(token) >= 4:
        for prefix in CAUSATIVE_PREFIXES:
            if token.startswith(prefix) and len(token) - len(prefix) >= 2:
                token, tier = token[len(prefix) :], 1
                break
        else:
            if token.startswith('使'):
                return None  # 使 + one character is too clipped to read
    elif token.startswith('使'):
        tier = 1  # 使用者, 使命 — here 使 is the word, not a frame
    if pos in ('v', 'n') and len(token) > 1 and token.endswith('的'):
        return None  # adjectival form standing in for a verb or noun
    if '的' in token[:-1] or '或' in token:
        # A 的 inside the token, or an "or", means a definition rather than a
        # word: 面孔的一部分 ("a part of the face") is how ECDICT opens
        # "feature", and 同等的人 how it opens "coordinate". Demoted rather
        # than dropped, because for some words the definition is all there
        # is — a toddler is 学步的小孩 and nothing shorter.
        tier = 1
    for connective in ('而', '之'):
        # A classical connective marks a definition, not a word — but the
        # word is usually sitting in front of it: 感激之情 is "gratitude".
        head, _, tail = token.partition(connective)
        if tail and len(head) >= 2:
            token, tier = head, 1
        elif tail:
            return None
    if pos == 'v' and len(token) > 4:
        return None  # a phrase, not a verb
    return token, tier


def first_usable(line: str, pos: str):
    """The best token on this line: a plainly worded sense, else a repaired one."""
    fallback = None
    for token in usable_tokens(line):
        found = candidate(token, pos)
        if not found:
            continue
        if found[1] == 0:
            return found[0]
        fallback = fallback or found[0]
    return fallback


def extract_gloss(translation: str, pos: str = None, prefer=()):
    """Short pure-Han sense from an ECDICT translation field.

    ECDICT lists senses part of speech by part of speech, conventionally nouns
    first, and taking the first line regardless is how "looms" ended up as
    织布机 (a weaving machine) instead of "looms into view", and "bred" as
    种类 (a breed) instead of "reared". When the caller knows the part of
    speech — which inflection always does, since a past tense is a verb — only
    the lines for that part of speech are considered. Falling back across
    parts of speech would answer "interested" with 兴趣, the noun; better to
    return nothing and let the word's own entry (a. 感兴趣的) supply it.
    """
    lines = list(sense_lines(translation))
    if pos:
        for family, line in lines:
            if family == pos:
                gloss = first_usable(line, pos)
                if gloss:
                    return gloss
        return None
    for wanted in prefer:
        for family, line in lines:
            if family == wanted:
                gloss = first_usable(line, family)
                if gloss:
                    return gloss
    for family, line in lines:
        gloss = first_usable(line, family)
        if gloss:
            return gloss
    return None


def inflected_forms(exchange: str):
    """(surface form, part of speech) for each inflection of a lexeme."""
    for part in (exchange or '').split('/'):
        if ':' not in part:
            continue
        code, form = part.split(':', 1)
        if code in EXCHANGE_CODES and WORD_RE.fullmatch(form):
            yield form, EXCHANGE_CODES[code]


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

    curated = curated_glosses()
    excluded = function_words() | AMBIGUOUS
    skip = set(curated) | excluded
    print(f'curated words (kept authoritative): {len(curated)}')
    print(f'unglossed by policy (function words + ambiguous): {len(excluded)}')

    # A form's morphology settles its part of speech even when the form has a
    # dictionary entry of its own: "reported" is listed as an adjective
    # (报告的) but is overwhelmingly the past tense of a verb. Collect what
    # every inflection *is* before deciding what any entry means.
    form_pos = {}
    with open(csv_path, newline='', encoding='utf-8') as f:
        for row in csv.DictReader(f):
            for form, pos in inflected_forms(row.get('exchange') or ''):
                form_pos.setdefault(form, pos)
    print(f'inflected forms with a known part of speech: {len(form_pos)}')

    lemmas = []
    with open(csv_path, newline='', encoding='utf-8') as f:
        for row in csv.DictReader(f):
            word = row['word']
            tags = set((row.get('tag') or '').split())
            if not WORD_RE.fullmatch(word):
                continue
            graded = bool(tags & GRADE_TAGS)
            frequent = (
                len(word) >= FREQ_FALLBACK_MIN_LETTERS
                and frequency(row) <= FREQ_FALLBACK_RANK
            )
            if not graded and not frequent:
                continue
            translation = row.get('translation') or ''
            pos = form_pos.get(word)
            prefer = preferred_families(word)
            gloss = extract_gloss(translation, pos, prefer)
            # An entry that lists no sense for what the form actually is —
            # "reported" as an adjective, "climbing" as an adjective — is a
            # worse source than the base verb it inflects, so it waits and
            # only supplies a gloss if nothing else claims the word. That is
            # how "interested" keeps 感兴趣的: nothing else can gloss it,
            # because its verb "interest" offers only the causative 使感兴趣.
            weak = gloss is None
            if weak:
                gloss = extract_gloss(translation, prefer=prefer)
            if gloss is None:
                continue
            # Each inflection is re-extracted against its own part of speech
            # rather than inheriting the lemma's gloss — unless the lemma was
            # corrected by hand, in which case the correction is the point:
            # Chinese does not inflect, so "grew" wants whatever "grow" got.
            # (Only where the shape agrees: a curated 好的 for "fine" must not
            # become the gloss of the verb "fined".)
            override = curated.get(word)
            # A function word's inflections are grammar too: ECDICT lists
            # s:mes for "me", and 我 over "mes" is nobody's idea of English.
            forms = []
            if word in excluded:
                lemmas.append((frequency(row), word, gloss, [], weak))
                continue
            for form, form_part in inflected_forms(row.get('exchange') or ''):
                inherited = (
                    override
                    if override and candidate(override, form_part)
                    else extract_gloss(translation, form_part)
                )
                forms.append((form, inherited))
            lemmas.append((frequency(row), word, gloss,
                           [(f, g) for f, g in forms if g], weak))

    # Frequent lemmas claim surface forms first, so e.g. "saw" belongs to
    # "see" (p:saw) or the lemma "saw", whichever is more frequent.
    lemmas.sort(key=lambda item: (item[0], item[1]))
    taken = dict()
    n_lemma = 0
    for _freq, word, gloss, _forms, weak in lemmas:
        if not weak and word not in taken and word not in skip:
            taken[word] = gloss
            n_lemma += 1
    n_inflected = 0
    for _freq, _word, _gloss, forms, _weak in lemmas:
        for form, gloss in forms:
            if form not in taken and form not in skip:
                taken[form] = gloss
                n_inflected += 1
    # Last resort: entries whose own part of speech does not match the form.
    n_weak = 0
    for _freq, word, gloss, _forms, weak in lemmas:
        if weak and word not in taken and word not in skip:
            taken[word] = gloss
            n_weak += 1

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
    print(f'part-of-speech-mismatched headwords used as fallback: {n_weak}')
    print(f'wrote: {OUT_PATH} ({len(entries)} entries)')


if __name__ == '__main__':
    main()
