import base64
from http.client import HTTPConnection
import importlib.util
import io
import json
from pathlib import Path
import sys
import threading
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch
import wave


WORKER_FILE = Path(__file__).resolve().parents[1] / 'scripts/bulgarian-worker.py'
SPEC = importlib.util.spec_from_file_location('bulgarian_worker', WORKER_FILE)
worker = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(worker)


class BulgarianWorkerTests(unittest.TestCase):
    def setUp(self):
        self.model = Mock()
        self.model.synth.return_value = SimpleNamespace(size=2400)
        soundfile = SimpleNamespace(write=self.write_wav)
        with patch.dict(sys.modules, {'soundfile': soundfile}):
            server = worker.create_server(0, self.model, 'local-test-token')
        thread = threading.Thread(target=server.serve_forever, kwargs={'poll_interval': 0.01}, daemon=True)
        thread.start()
        self.addCleanup(server.server_close)
        self.addCleanup(thread.join, 2)
        self.addCleanup(server.shutdown)
        self.address = server.server_address

    @staticmethod
    def write_wav(buffer, audio, sample_rate, *, format, subtype):
        if (format, subtype) != ('WAV', 'PCM_16'):
            raise AssertionError('Expected PCM WAV')
        with wave.open(buffer, 'wb') as output:
            output.setparams((1, 2, sample_rate, 0, 'NONE', 'not compressed'))
            output.writeframes(b'\x01\x00' * audio.size)

    def request(self, text='Здравейте!', voice='woman', speed=1, token='local-test-token', path='/synthesize'):
        connection = HTTPConnection(*self.address, timeout=3)
        try:
            body = json.dumps({'text': text, 'voice': voice, 'speed': speed}, ensure_ascii=False).encode('utf-8')
            connection.request('POST', path, body=body, headers={'X-Bulgarian-Token': token})
            response = connection.getresponse()
            return response.status, response.read()
        finally:
            connection.close()

    def test_worker_returns_wav_and_duration_for_each_voice(self):
        for voice in worker.VOICES:
            with self.subTest(voice=voice):
                text = 'Тя каза „Здравей!“ '
                status, body = self.request(text=text, voice=voice, speed=1.25)
                self.assertEqual(status, 200)
                audio = json.loads(body)
                self.model.synth.assert_called_with(text, voice=voice, speed=1.25, end_pause=0.22)
                self.assertEqual(audio['words'], [])
                with wave.open(io.BytesIO(base64.b64decode(audio['audio'])), 'rb') as wav:
                    self.assertEqual((wav.getnchannels(), wav.getsampwidth(), wav.getframerate()), (1, 2, 24000))
                    self.assertAlmostEqual(audio['durationSeconds'], wav.getnframes() / wav.getframerate())

    def test_no_sentence_pause_for_mid_sentence_chunks(self):
        text = 'Днес по обяд '
        status, _ = self.request(text=text)
        self.assertEqual(status, 200)
        self.model.synth.assert_called_once_with(text, voice='woman', speed=1, end_pause=0)

    def test_invalid_requests_never_reach_the_model(self):
        cases = [
            ({'token': 'incorrect'}, 403),
            ({'path': '/wrong'}, 403),
            ({'text': '   '}, 400),
            ({'text': 'а' * 50001}, 400),
            ({'voice': 'af_heart'}, 400),
            ({'speed': 2.01}, 400),
            ({'speed': float('nan')}, 400),
            ({'speed': True}, 400),
        ]
        for arguments, expected in cases:
            with self.subTest(arguments=list(arguments), expected=expected):
                self.assertEqual(self.request(**arguments)[0], expected)
        self.model.synth.assert_not_called()

    def test_synthesis_error_avoids_exposing_submitted_text_and_worker_recovers(self):
        text = 'Поверителен текст.'
        self.model.synth.side_effect = ValueError(text)
        status, response = self.request(text=text)
        self.assertEqual(status, 500)
        self.assertNotIn(text, response.decode('utf-8'))
        self.model.synth.side_effect = None
        self.assertEqual(self.request()[0], 200)
