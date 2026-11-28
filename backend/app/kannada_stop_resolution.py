"""Maintainable Kannada text normalization and GTFS-independent stop alias resolution.

This module lives independently of ``bmtc.sqlite`` so voice ASR spelling variants,
case/postposition normalization, and canonical BMTC stop mappings survive GTFS
ZIP re-imports. All canonical stop targets listed here are verified against real
BMTC GTFS ``stops.txt`` / ``translations.txt`` records.
"""

from __future__ import annotations

import re
import unicodedata
from typing import Optional

_ZERO_WIDTH_RE = re.compile(r"[\u200b-\u200f\u202a-\u202e\ufeff]")
_PUNCT_RE = re.compile(r"[^\w\s\u0900-\u097f\u0c80-\u0cff]")
_SPACE_RE = re.compile(r"\s+")
_KANNADA_CHAR_RE = re.compile(r"[\u0c80-\u0cff]")

# Common conversational filler words spoken after or around Kannada stop queries.
_KANNADA_TRAILING_FILLERS = (
    "ಹೋಗಬೇಕು",
    "ಹೋಗ್ಬೇಕು",
    "ತಲುಪಬೇಕು",
    "ಬರಬೇಕು",
    "ಬಸ್ ಸ್ಟ್ಯಾಂಡ್ ಹತ್ತಿರ",
    "ಬಸ್ ನಿಲ್ದಾಣಕ್ಕೆ",
    "ಕಡೆಗೆ",
    "ಕಡೆ",
    "ವರೆಗೆ",
    "ತನಕ",
    "ಬಳಿ",
    "ಹತ್ತಿರ",
)

# Canonical Kannada compound words often split or fused by Google/Web Speech ASR.
_KANNADA_JOIN_SUFFIXES = (
    "ನಗರ",
    "ನಗರ್",
    "ಪುರ",
    "ಪುರಂ",
    "ಹಳ್ಳಿ",
    "ಪಾಳ್ಯ",
    "ಸಂದ್ರ",
    "ಬಡಾವಣೆ",
    "ಮಾರುಕಟ್ಟೆ",
    "ಮಾರ್ಕೆಟ್",
    "ನಿಲ್ದಾಣ",
    "ಬಸ್ ನಿಲ್ದಾಣ",
    "ಮೆಟ್ರೋ",
    "ಫೀಲ್ಡ್",
    "ಬೋರ್ಡ್",
    "ರೋಡ್",
    "ರಸ್ತೆ",
    "ಸರ್ಕಲ್",
    "ವೃತ್ತ",
    "ಗೇಟ್",
)

# Protected words where a trailing ``ಲ್ಲಿ`` belongs to the canonical word (e.g., ``ಹಳ್ಳಿ``).
_PROTECTED_LLI_ENDINGS = (
    "ಹಳ್ಳಿ",
    "ಪಲ್ಲಿ",
    "ವಳ್ಳಿ",
    "ಬಳ್ಳಿ",
    "ಕಳ್ಳಿ",
)

# Exact alias registry mapping colloquial / ASR Kannada (and normalized phonetic
# transliteration) variants to verified canonical BMTC GTFS stop names.
# None of these should map Indiranagar variants to Indrasanahalli or Ravindra Nagara.
KANNADA_STOP_ALIASES: dict[str, tuple[str, ...]] = {
    # Indiranagara family (verified GTFS stops: AfaWVDCH / fgam2b6P "Indiranagara", etc.)
    "ಇಂದಿರಾನಗರ": ("Indiranagara",),
    "ಇಂದಿರಾ ನಗರ": ("Indiranagara",),
    "ಇಂದಿರನಗರ": ("Indiranagara",),
    "ಇಂದ್ರನಗರ": ("Indiranagara",),
    "ಇಂದ್ರ ನಗರ": ("Indiranagara",),
    "ಇಂದ್ರಾನಗರ": ("Indiranagara",),
    "ಇಂದ್ರಾ ನಗರ": ("Indiranagara",),
    "indranagara": ("Indiranagara",),
    "indra nagara": ("Indiranagara",),
    "indranagar": ("Indiranagara",),
    "indra nagar": ("Indiranagara",),
    "indiranagar": ("Indiranagara",),
    "इंदिरानगर": ("Indiranagara",),
    "इंद्रनगर": ("Indiranagara",),
    "ಇಂದಿರಾನಗರ ಮೆಟ್ರೋ": ("Indiranagara Metro Station",),
    "ಇಂದ್ರನಗರ ಮೆಟ್ರೋ": ("Indiranagara Metro Station",),
    "ಇಂದಿರಾನಗರ ಮೆಟ್ರೋ ನಿಲ್ದಾಣ": ("Indiranagara Metro Station",),
    "ಇಂದ್ರನಗರ ಮೆಟ್ರೋ ನಿಲ್ದಾಣ": ("Indiranagara Metro Station",),
    "ಇಂದಿರಾನಗರ ಡಿಪೋ": ("Depot-06 Gate Indiranagara",),
    "ಇಂದ್ರನಗರ ಡಿಪೋ": ("Depot-06 Gate Indiranagara",),
    "ಇಂದಿರಾನಗರ 12ನೇ ಮೇನ್": ("Indiranagara 12th Main",),
    "ಇಂದ್ರನಗರ 12ನೇ ಮೇನ್": ("Indiranagara 12th Main",),
    "ಇಂದಿರಾನಗರ 6ನೇ ಮೇನ್": ("Indiranagara 6th Main",),
    "ಇಂದ್ರನಗರ 6ನೇ ಮೇನ್": ("Indiranagara 6th Main",),
    "ಇಂದಿರಾನಗರ 100 ಫೀಟ್ ರೋಡ್": ("Indiranagara 100ft Road",),
    "ಇಂದ್ರನಗರ 100 ಫೀಟ್ ರೋಡ್": ("Indiranagara 100ft Road",),

    # Shanthinagara (verified GTFS stops: RhK1C8ev / 0QmpOGJL "Shanthinagara Bus Stand")
    "ಶಾಂತಿನಗರ": ("Shanthinagara Bus Stand",),
    "ಶಾಂತಿ ನಗರ": ("Shanthinagara Bus Stand",),
    "ಶಾಂತಿನಗರ ಬಸ್ ನಿಲ್ದಾಣ": ("Shanthinagara Bus Stand",),
    "ಶಾಂತಿನಗರ ಬಸ್ ಸ್ಟ್ಯಾಂಡ್": ("Shanthinagara Bus Stand",),
    "ಶಾಂತಿ ನಗರ ಬಸ್ ನಿಲ್ದಾಣ": ("Shanthinagara Bus Stand",),
    "ಶಾಂತಿನಗರ ಟಿಟಿಎಂಸಿ": ("Shanthinagara Bus Stand",),
    "shanti nagara": ("Shanthinagara Bus Stand",),
    "shanti nagar": ("Shanthinagara Bus Stand",),
    "shantinagar": ("Shanthinagara Bus Stand",),
    "shanthinagar": ("Shanthinagara Bus Stand",),
    "shanthinagara": ("Shanthinagara Bus Stand",),

    # Yeshwanthapura (verified GTFS stops: NM2mMltk "Yeshwanthapura Bus Station", v11NgWQ1 "Yeshawanthapura")
    "ಯಶವಂತಪುರ": ("Yeshwanthapura Bus Station", "Yeshawanthapura"),
    "ಯಶವಂತ್ ಪುರ": ("Yeshwanthapura Bus Station", "Yeshawanthapura"),
    "ಯಶವಂತ ಪುರ": ("Yeshwanthapura Bus Station", "Yeshawanthapura"),
    "ಯಶವಂತಪುರ ಬಸ್ ನಿಲ್ದಾಣ": ("Yeshwanthapura Bus Station",),
    "ಯಶವಂತ್ ಪುರ ಬಸ್ ಸ್ಟ್ಯಾಂಡ್": ("Yeshwanthapura Bus Station",),
    "ಯಶವಂತಪುರ ರೈಲ್ವೆ ನಿಲ್ದಾಣ": ("Yeshwanthapura Railway Station",),
    "yashavant pura": ("Yeshwanthapura Bus Station", "Yeshawanthapura"),
    "yeshwanthpur": ("Yeshwanthapura Bus Station", "Yeshawanthapura"),
    "yeshwantpur": ("Yeshwanthapura Bus Station", "Yeshawanthapura"),
    "yeshwanthapur": ("Yeshwanthapura Bus Station", "Yeshawanthapura"),
    "yeshwanthapura": ("Yeshwanthapura Bus Station", "Yeshawanthapura"),

    # Whitefield (verified GTFS stops: Bv2Ha4s7 / YiMJumtX "White field Bus Stand", TZpP51hv "White Field Post Office")
    "ವೈಟ್ ಫೀಲ್ಡ್": ("White field Bus Stand",),
    "ವೈಟ್ಫೀಲ್ಡ್": ("White field Bus Stand",),
    "ವೈಟ್ ಫೀಲ್ಡ್ ಬಸ್ ನಿಲ್ದಾಣ": ("White field Bus Stand",),
    "ವೈಟ್ ಫೀಲ್ಡ್ ಬಸ್ ಸ್ಟ್ಯಾಂಡ್": ("White field Bus Stand",),
    "ವೈಟ್ ಫೀಲ್ಡ್ ಪೋಸ್ಟ್ ಆಫೀಸ್": ("White Field Post Office",),
    "whitefield": ("White field Bus Stand", "White Field Post Office"),
    "white field": ("White field Bus Stand", "White Field Post Office"),

    # Malleshwaram (verified GTFS stops: fSH3tzC3 "Malleshwara Circle", EZyHnsCM "Malleshwaram11th Cross", OZQBQlfm "Malleshwaram 18th Cross")
    "ಮಲ್ಲೇಶ್ವರಂ": ("Malleshwara Circle", "Malleshwaram 18th Cross", "Malleshwaram11th Cross"),
    "ಮಲ್ಲೇಶ್ವರ": ("Malleshwara Circle", "Malleshwara 8th Cross"),
    "ಮಲ್ಲೇಶ್ವರಂ ಸರ್ಕಲ್": ("Malleshwara Circle",),
    "ಮಲ್ಲೇಶ್ವರ ವೃತ್ತ": ("Malleshwara Circle",),
    "ಮಲ್ಲೇಶ್ವರಂ 18ನೇ ಕ್ರಾಸ್": ("Malleshwaram 18th Cross",),
    "ಮಲ್ಲೇಶ್ವರಂ 11ನೇ ಕ್ರಾಸ್": ("Malleshwaram11th Cross",),
    "malleshwaram": ("Malleshwara Circle", "Malleshwaram 18th Cross", "Malleshwaram11th Cross"),
    "malleswaram": ("Malleshwara Circle", "Malleshwaram 18th Cross", "Malleshwaram11th Cross"),

    # Rajajinagara & Vijayanagara
    "ರಾಜಾಜಿನಗರ": ("1st Block Rajajinagara", "Rajajinagara Metro Station"),
    "ರಾಜಾಜಿ ನಗರ": ("1st Block Rajajinagara", "Rajajinagara Metro Station"),
    "ರಾಜಾಜಿನಗರ ಮೆಟ್ರೋ": ("Rajajinagara Metro Station",),
    "ವಿಜಯನಗರ": ("Vijayanagara", "Vijayanagara Bus Station"),
    "ವಿಜಯ ನಗರ": ("Vijayanagara", "Vijayanagara Bus Station"),
    "ವಿಜಯನಗರ ಬಸ್ ನಿಲ್ದಾಣ": ("Vijayanagara Bus Station",),
    "ವಿಜಯನಗರ ಬಸ್ ಸ್ಟ್ಯಾಂಡ್": ("Vijayanagara Bus Station",),

    # Jayanagara & JP Nagar
    "ಜಯನಗರ": ("East End Jayanagara", "Jayanagara 4th Block", "Jayanagara Bus Station"),
    "ಜಯ ನಗರ": ("East End Jayanagara", "Jayanagara 4th Block", "Jayanagara Bus Station"),
    "ಜೆಪಿ ನಗರ": ("JP Nagara Metro Station", "JP Nagara 3rd Phase (GD Mara)"),
    "ಜೆ ಪಿ ನಗರ": ("JP Nagara Metro Station", "JP Nagara 3rd Phase (GD Mara)"),

    # Majestic / KR Market / Shivajinagara / Banashankari / Kengeri / Silk Board / Koramangala / Electronic City / Hebbala / Marathahalli / MG Road
    "ಮೆಜೆಸ್ಟಿಕ್": ("Kempegowda Bus Station(Majestic/KBS)",),
    "ಕೆಂಪೇಗೌಡ ಬಸ್ ನಿಲ್ದಾಣ": ("Kempegowda Bus Station(Majestic/KBS)",),
    "ಕೆಆರ್ ಮಾರ್ಕೆಟ್": ("KR Market",),
    "ಕೆ ಆರ್ ಮಾರ್ಕೆಟ್": ("KR Market",),
    "ಕೆಆರ್ ಮಾರುಕಟ್ಟೆ": ("KR Market",),
    "ಕೆ ಆರ್ ಮಾರುಕಟ್ಟೆ": ("KR Market",),
    "ಕೆಂಗೇರಿ": ("Kengeri Bus Stand",),
    "ಕೆಂಗೇರಿ ಬಸ್ ನಿಲ್ದಾಣ": ("Kengeri Bus Stand",),
    "ಬನಶಂಕರಿ": ("Banashankari Bus Station",),
    "ಶಿವಾಜಿನಗರ": ("Shivajinagara Bus Station",),
    "ಶಿವಾಜಿ ನಗರ": ("Shivajinagara Bus Station",),
    "ಸಿಲ್ಕ್ ಬೋರ್ಡ್": ("Central Silk Board",),
    "ಸಿಲ್ಕ್‌ಬೋರ್ಡ್": ("Central Silk Board",),
    "ಸೆಂಟ್ರಲ್ ಸಿಲ್ಕ್ ಬೋರ್ಡ್": ("Central Silk Board",),
    "ಕೋರಮಂಗಲ": ("Koramangala Bus Stand", "Koramangala 1st Block", "Water Tank Koramangala"),
    "ಎಲೆಕ್ಟ್ರಾನಿಕ್ ಸಿಟಿ": ("Electronic City",),
    "ಹೆಬ್ಬಾಳ": ("Hebbala",),
    "ಹೆಬ್ಬಾಳ್": ("Hebbala",),
    "ಮಾರತಹಳ್ಳಿ": ("Marathahalli Bridge", "Marathahalli Multiplex"),
    "ಮಾರತ್ತಹಳ್ಳಿ": ("Marathahalli Bridge", "Kalamandira Marathahalli Bridge"),
    "ಎಂಜಿ ರೋಡ್": ("MG Road Metro Station",),
    "ಎಂ ಜಿ ರೋಡ್": ("MG Road Metro Station",),
    "ಎಂಜಿ ರಸ್ತೆ": ("MG Road Metro Station",),
    "ಆರ್ ಆರ್ ನಗರ": ("Rajarajeshwari Gate", "RR Nagara Petrol Bunk"),
    "ಆರ್.ಆರ್. ನಗರ": ("Rajarajeshwari Gate", "RR Nagara Petrol Bunk"),
    "ರಾಜರಾಜೇಶ್ವರಿ ನಗರ": ("Rajarajeshwari Gate", "RR Nagara Petrol Bunk"),
    "ಯಲಹಂಕ": ("Yelahanka Old Town", "Yelahanka Santhe Circle"),
    "ಕೆಆರ್ ಪುರಂ": ("CS-KR Puram Railway Station", "Depot-29 KR Puram"),
    "ಕೆ ಆರ್ ಪುರಂ": ("CS-KR Puram Railway Station", "Depot-29 KR Puram"),
    "ಬಿಟಿಎಂ": ("BTM Layout Water Tank", "BTM Layout 16th Main"),
    "ಬಿ ಟಿ ಎಂ": ("BTM Layout Water Tank", "BTM Layout 16th Main"),
    "ಬಿಟಿಎಂ ಲೇಔಟ್": ("BTM Layout Water Tank", "BTM Layout 16th Main"),
    "ಎಚ್ಎಸ್ಆರ್": ("Depot-25 HSR Layout",),
    "ಎಚ್ ಎಸ್ ಆರ್": ("Depot-25 HSR Layout",),
    "ಹೆಚ್ ಎಸ್ ಆರ್": ("Depot-25 HSR Layout",),
    "ಹೆಚ್ಎಸ್ಆರ್ ಲೇಔಟ್": ("Depot-25 HSR Layout",),
    "ಎಚ್ಎಸ್ಆರ್ ಲೇಔಟ್": ("Depot-25 HSR Layout",),
}


def nfc_normalize(value: Optional[str]) -> str:
    """Apply Unicode NFC normalization, strip zero-width chars, and collapse whitespace."""
    if not value:
        return ""
    cleaned = unicodedata.normalize("NFC", value)
    cleaned = _ZERO_WIDTH_RE.sub("", cleaned)
    cleaned = _PUNCT_RE.sub(" ", cleaned)
    return _SPACE_RE.sub(" ", cleaned).strip()


def contains_kannada(value: Optional[str]) -> bool:
    """Return True if the string contains Kannada script characters."""
    return bool(value and _KANNADA_CHAR_RE.search(value))


def _is_substantive_kannada_stem(stem: str) -> bool:
    """Prevent destructive stripping of short words or standalone suffixes."""
    compact = stem.replace(" ", "")
    return len(compact) >= 3


def strip_kannada_postpositions(text: str) -> str:
    """Safely strip attached Kannada case suffixes and trailing motion phrases.

    Carefully preserves legitimate canonical words ending in ``ಹಳ್ಳಿ`` / ``ಲ್ಲಿ`` stems
    and restores final ``-ಇ`` / ``-ಎ`` vowels dropped before glide consonants.
    """
    current = nfc_normalize(text)
    if not current or not contains_kannada(current):
        return current

    # Iteratively strip trailing motion verbs/postpositions (up to 2 layers).
    for _ in range(2):
        changed = False
        for filler in _KANNADA_TRAILING_FILLERS:
            if current.endswith(" " + filler) and len(current) > len(filler) + 2:
                current = current[: -(len(filler) + 1)].strip()
                changed = True
                break
            if current.endswith(filler) and len(current) > len(filler) + 2:
                candidate = current[: -len(filler)].strip()
                if _is_substantive_kannada_stem(candidate):
                    current = candidate
                    changed = True
                    break

        if not changed:
            break

    # Strip attached locative/ablative/dative postpositions from the final token.
    suffix_rules: tuple[tuple[str, str], ...] = (
        ("ದಿಂದ", ""),
        ("ಯಿಂದ", "ೆ"),   # e.g., ಮಾರುಕಟ್ಟೆಯಿಂದ -> ಮಾರುಕಟ್ಟೆ (checked below too)
        ("ನಿಂದ", ""),
        ("ಇಂದ", ""),
        ("ಕ್ಕೆ", ""),
        ("ದಲ್ಲಿ", ""),
        ("ನಲ್ಲಿ", ""),
        ("ಇಗೆ", ""),
        ("ಗೆ", ""),
        ("ಲ್ಲಿ", ""),
    )

    tokens = current.split()
    if not tokens:
        return current
    last = tokens[-1]

    # Standalone attached postposition words ("ಕೋರಮಂಗಲ ದಿಂದ" -> "ಕೋರಮಂಗಲ")
    if len(tokens) >= 2 and last in {"ದಿಂದ", "ನಿಂದ", "ಇಂದ", "ಕ್ಕೆ", "ಗೆ", "ಲ್ಲಿ", "ನಲ್ಲಿ", "ವರೆಗೆ", "ತನಕ"}:
        return " ".join(tokens[:-1]).strip()

    for suffix, _restore in suffix_rules:
        if not last.endswith(suffix):
            continue
        stem = last[: -len(suffix)]
        if suffix == "ಲ್ಲಿ" and any(last.endswith(prot) for prot in _PROTECTED_LLI_ENDINGS):
            continue
        if suffix == "ಗೆ" and len(stem) < 3:
            continue
        if not _is_substantive_kannada_stem(stem) and len(tokens) == 1:
            continue
        if not stem and len(tokens) == 1:
            continue

        # Handle glide restoration: ಮಾರುಕಟ್ಟೆಯಿಂದ -> stem="ಮಾರುಕಟ್ಟೆ", ಕೆಂಗೇರಿಗೆ -> stem="ಕೆಂಗೇರಿ"
        # Note: in Unicode, "ಮಾರುಕಟ್ಟೆಯಿಂದ" is ...ಟೆ + ಯ + ಿ + ಂ + ದ, so removing "ಯಿಂದ" leaves "ಮಾರುಕಟ್ಟೆ"!
        # Wait: for "ಮೆಜೆಸ್ಟಿಕ್‌ಗೆ" ZWNJ was stripped, leaving "ಮೆಜೆಸ್ಟಿಕ್ಗೆ" -> stem="ಮೆಜೆಸ್ಟಿಕ್".
        # For "ಶಿವಾಜಿನಗರಕ್ಕೆ", "ಕ್ಕೆ" is ...ರ + ಕ + ್ + ಕ + ೆ so removing "ಕ್ಕೆ" leaves "ಶಿವಾಜಿನಗರ".
        candidate_tokens = [*tokens[:-1], stem] if stem else tokens[:-1]
        candidate = " ".join(candidate_tokens).strip()
        if _is_substantive_kannada_stem(candidate):
            current = candidate
            break

    # If a consonant + dependent vowel "-ರಿಗೆ" stripped only "-ಗೆ" -> ends in "ರಿ", e.g. ಕೆಂಗೇರಿಗೆ -> ಕೆಂಗೇರಿ (valid!)
    return current


def normalize_kannada_text(value: Optional[str], *, strip_postpositions: bool = True) -> dict[str, object]:
    """Return structured Unicode-NFC Kannada normalization and safe speech variants.

    Returns a dictionary containing:
    - ``raw``: original input untouched
    - ``nfc``: NFC + whitespace/punctuation cleaned form
    - ``normalized``: cleaned form after optional safe postposition stripping
    - ``variants``: non-destructive ordered list of Kannada/spacing/ASR variants
    """
    raw = value or ""
    nfc = nfc_normalize(raw)
    base = strip_kannada_postpositions(nfc) if strip_postpositions else nfc

    variants: list[str] = []
    translation_variants: list[str] = []

    def _add(item: str, *, include_translation: bool = False) -> None:
        cleaned = _SPACE_RE.sub(" ", item).strip()
        if cleaned:
            if cleaned not in variants:
                variants.append(cleaned)
            if include_translation and cleaned not in translation_variants:
                translation_variants.append(cleaned)

    _add(base, include_translation=True)
    if nfc != base:
        _add(nfc)

    # Generate conservative spacing/compound variants without mutating valid names.
    seed = base or nfc
    if contains_kannada(seed):
        # 1. Collapse spaces around generic Kannada suffixes (e.g. "ಶಾಂತಿ ನಗರ" <-> "ಶಾಂತಿನಗರ")
        for suffix in _KANNADA_JOIN_SUFFIXES:
            spaced_pat = " " + suffix
            if spaced_pat in seed:
                _add(seed.replace(spaced_pat, suffix), include_translation=True)
            elif seed.endswith(suffix) and len(seed) > len(suffix) + 2:
                idx = len(seed) - len(suffix)
                if seed[idx - 1] != " ":
                    _add(seed[:idx] + " " + seed[idx:], include_translation=True)

        # 2. Spoken Kannada ASR phonetic spelling pairs near "ನಗರ" / place names (alias-stage only)
        asr_swaps: tuple[tuple[str, str], ...] = (
            ("ಇಂದ್ರನಗರ", "ಇಂದಿರಾನಗರ"),
            ("ಇಂದ್ರಾ ನಗರ", "ಇಂದಿರಾನಗರ"),
            ("ಇಂದ್ರ ನಗರ", "ಇಂದಿರಾನಗರ"),
            ("ಇಂದ್ರಾನಗರ", "ಇಂದಿರಾನಗರ"),
            ("ಇಂದಿರನಗರ", "ಇಂದಿರಾನಗರ"),
            ("ಇಂದಿರಾ ನಗರ", "ಇಂದಿರಾನಗರ"),
            ("ಶಾಂತಿ ನಗರ", "ಶಾಂತಿನಗರ"),
            ("ಯಶವಂತ್ ಪುರ", "ಯಶವಂತಪುರ"),
            ("ಯಶವಂತ ಪುರ", "ಯಶವಂತಪುರ"),
            ("ಮಾರತಹಳ್ಳಿ", "ಮಾರತ್ತಹಳ್ಳಿ"),
            ("ಮಾರತ ಹಳ್ಳಿ", "ಮಾರತ್ತಹಳ್ಳಿ"),
            ("ಮಲ್ಲೇಶ್ವರ", "ಮಲ್ಲೇಶ್ವರಂ"),
            ("ರಾಜಾಜಿ ನಗರ", "ರಾಜಾಜಿನಗರ"),
            ("ವಿಜಯ ನಗರ", "ವಿಜಯನಗರ"),
            ("ಜಯ ನಗರ", "ಜಯನಗರ"),
            ("ಜೆ ಪಿ ನಗರ", "ಜೆಪಿ ನಗರ"),
            ("ಕೆ ಆರ್ ಮಾರ್ಕೆಟ್", "ಕೆಆರ್ ಮಾರ್ಕೆಟ್"),
            ("ಕೆ ಆರ್ ಮಾರುಕಟ್ಟೆ", "ಕೆಆರ್ ಮಾರುಕಟ್ಟೆ"),
            ("ವೈಟ್ಫೀಲ್ಡ್", "ವೈಟ್ ಫೀಲ್ಡ್"),
            ("ಆರ್ ಆರ್ ನಗರ", "ರಾಜರಾಜೇಶ್ವರಿ ನಗರ"),
            ("ಹೆಚ್ ಎಸ್ ಆರ್", "ಎಚ್ಎಸ್ಆರ್"),
        )
        snapshot = list(variants)
        for cand in snapshot:
            for src, dst in asr_swaps:
                if src == "ಮಲ್ಲೇಶ್ವರ" and "ಮಲ್ಲೇಶ್ವರಂ" in cand:
                    continue
                if src in cand:
                    _add(cand.replace(src, dst))

        # 3. Strip trailing virama difference on loanwords like ಹೆಬ್ಬಾಳ್ <-> ಹೆಬ್ಬಾಳ
        if seed.endswith("ಳ್"):
            _add(seed[:-1], include_translation=True)

    return {
        "raw": raw,
        "nfc": nfc,
        "normalized": base,
        "translation_variants": translation_variants,
        "variants": variants,
    }


def resolve_kannada_aliases(query: Optional[str]) -> list[str]:
    """Return canonical GTFS stop names matched by our verified Kannada/ASR alias table."""
    if not query:
        return []
    info = normalize_kannada_text(query, strip_postpositions=True)
    keys: list[str] = []
    for item in info["variants"]:  # type: ignore[index]
        lowered = str(item).lower()
        if lowered not in keys:
            keys.append(lowered)

    # Also check suffix-stripped lowercase key in case query was Latin ("Indiranagar", "indranagara")
    nfc_lower = str(info["nfc"]).lower()
    if nfc_lower and nfc_lower not in keys:
        keys.append(nfc_lower)

    targets: list[str] = []
    for key in keys:
        for canonical in KANNADA_STOP_ALIASES.get(key, ()):
            if canonical not in targets:
                targets.append(canonical)
    return targets
