"""Keep the quiet edges of Kokoro audio proportional to the punctuation."""

import math


def speech_sample_bounds(samples, sample_rate, text, first_word=None, last_word=None):
    ending = text.rstrip().rstrip('"\'”’)]}').rstrip()
    if ending.endswith(('...', '…')):
        pause_ms = 360
    elif ending.endswith(('.', '!', '?')):
        pause_ms = 240
    elif ending.endswith((',', ';', ':', '—')):
        pause_ms = 140
    else:
        pause_ms = 80

    # Keep a little room around consonants and preserve the aligned word interval.
    window = max(1, sample_rate // 100)
    for start in range(0, len(samples), window):
        if max(map(abs, samples[start:start + window])) >= .003:
            break
    else:
        return 0, len(samples)

    for end in range(len(samples), 0, -window):
        if max(map(abs, samples[max(0, end - window):end])) >= .003:
            break

    keep_start = max(0, start - 40 * sample_rate // 1000)
    keep_end = min(len(samples), end + pause_ms * sample_rate // 1000)
    if first_word is not None:
        keep_start = min(keep_start, math.floor(first_word * sample_rate))
    if last_word is not None:
        keep_end = min(len(samples), max(keep_end, math.ceil(last_word * sample_rate)))
    return keep_start, keep_end
