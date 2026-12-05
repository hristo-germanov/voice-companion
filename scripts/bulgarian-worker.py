"""Run the offline Bulgarian speech model for the app's buffered player."""

import base64
import contextlib
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
import io
import json
import os
import sys
import threading


SAMPLE_RATE = 24000
VOICES = ('woman', 'man')


def load_model(model_dir):
    os.environ['HF_HUB_OFFLINE'] = '1'
    with contextlib.redirect_stdout(sys.stderr):
        from bgmtts import TTS

        model = TTS(model_dir=model_dir, threads=2)
        for voice in VOICES:
            audio = model.synth('Готово за четене.', voice=voice, end_pause=0)
            if not audio.size or not audio.any():
                raise RuntimeError(f'The Bulgarian {voice} voice did not generate audio.')
    return model


def create_server(port, model, token):
    import soundfile as sf

    generation_lock = threading.Lock()

    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *args):
            pass

        def do_POST(self):
            if self.path != '/synthesize' or self.headers.get('X-Bulgarian-Token') != token:
                self.send_error(403)
                return
            try:
                try:
                    text, voice, speed = self.read_request()
                except (ValueError, KeyError, TypeError):
                    self.send_error(400, 'Invalid Bulgarian speech request')
                    return

                with generation_lock:
                    audio = model.synth(text, voice=voice, speed=speed, end_pause=sentence_pause(text))
                if not audio.size:
                    raise RuntimeError('No readable audio was generated')
                buffer = io.BytesIO()
                sf.write(buffer, audio, SAMPLE_RATE, format='WAV', subtype='PCM_16')
                result = json.dumps({'audio': base64.b64encode(buffer.getvalue()).decode('ascii'),
                                     'durationSeconds': audio.size / SAMPLE_RATE, 'words': []}).encode('utf-8')
                self.send_response(200)
                self.send_header('Content-Type', 'application/json')
                self.send_header('Content-Length', str(len(result)))
                self.end_headers()
                self.wfile.write(result)
            except (BrokenPipeError, ConnectionResetError):
                pass
            except Exception:
                self.send_error(500, 'Bulgarian speech generation failed')

        def read_request(self):
            length = int(self.headers.get('Content-Length', 0))
            if not 0 < length <= 250000:
                raise ValueError('Invalid request size')
            request = json.loads(self.rfile.read(length))
            text, voice, speed = request['text'], request['voice'], request['speed']
            if (not isinstance(text, str) or not text.strip() or len(text) > 50000 or voice not in VOICES
                    or type(speed) not in (int, float) or not 0.5 <= speed <= 2):
                raise ValueError('Invalid text, voice or speed')
            return text, voice, speed

    return ThreadingHTTPServer(('127.0.0.1', port), Handler)


def sentence_pause(text):
    # A size-based split in the player should not insert a full sentence pause.
    tail = text.rstrip(' \t\r\n"\'»“”)]')
    return 0.22 if tail.endswith(('.', '!', '?', '…')) else 0


if __name__ == '__main__':
    model = load_model(sys.argv[2])
    if sys.argv[1] == '--check':
        print('Both Bulgarian voices generated audio offline.')
    else:
        with create_server(int(sys.argv[1]), model, os.environ['BULGARIAN_TOKEN']) as server:
            print('READY', flush=True)
            server.serve_forever()
