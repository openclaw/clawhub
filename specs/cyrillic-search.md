# Cyrillic skill search

A query containing Cyrillic letters must reach the same matching stages as an
ASCII query. Retain Cyrillic in both the non-CJK fast path and non-CJK runs in
mixed input. Preserve CJK segmentation and require every eligible token.
Do not transliterate names, reinterpret slugs or relax visibility filters.

When deploying, refresh existing search projections derived from the first
token of localized display names and mixed-script values. Check both a
previously indexed skill and a newly published skill by name and prefix.
