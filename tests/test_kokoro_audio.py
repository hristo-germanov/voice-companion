import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
from kokoro_audio import speech_sample_bounds


class KokoroPauseTests(unittest.TestCase):
    def test_long_silence_at_a_wrapped_phrase_is_shorter_than_a_sentence_pause(self):
        samples = [.1] * 200 + [0.] * 800
        self.assertEqual(speech_sample_bounds(samples, 1000, 'just as the', 0, .2), (0, 280))
        self.assertEqual(speech_sample_bounds(samples, 1000, '“The rain began.”', 0, .2), (0, 440))
        self.assertEqual(speech_sample_bounds(samples, 1000, 'After the rain,', 0, .2), (0, 340))

    def test_quiet_edges_are_trimmed_without_cutting_aligned_words(self):
        samples = [0.] * 300 + [.1] * 200 + [.001] * 150 + [0.] * 350
        self.assertEqual(speech_sample_bounds(samples, 1000, 'a quiet ending', .24, .65), (240, 650))

    def test_internal_silence_and_short_tails_are_untouched(self):
        samples = [.1] * 100 + [0.] * 700 + [.1] * 100 + [0.] * 70
        self.assertEqual(speech_sample_bounds(samples, 1000, 'First. Then second.', 0, .9), (0, len(samples)))
        self.assertEqual(speech_sample_bounds([0.] * 1000, 1000, 'silent'), (0, 1000))


if __name__ == '__main__':
    unittest.main()
