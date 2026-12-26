"""Opt-in playback regression check for Windows with a working audio output."""

import argparse
import array
from contextlib import contextmanager
import json
import os
from pathlib import Path
import socket
import subprocess
import sys
import tempfile
import time
import wave
from urllib.error import URLError
from urllib.request import ProxyHandler, Request, build_opener


ROOT = Path(__file__).resolve().parents[1]
DEFAULT_API = ROOT / 'apps/api/bin/Debug/net11.0/ChatGPTVoiceCompanion.Api.dll'
STARTUP_BUDGET = 2.0
BUFFERING_DEADLINE = 4.0
PASSAGE = ('The morning train rolled into the station just as the rain began. '
           'Travelers folded their umbrellas and gathered their bags. '
           'Across the platform, a station worker checked the timetable and waved to the driver. ')
TEXT = ' '.join((PASSAGE * 25).split()[:650]).rstrip('.') + '.'
BULGARIAN_PASSAGE = ('Сутрешният влак пристигна на гарата точно когато заваля. '
                     'Пътниците затвориха чадърите си и събраха багажа си. '
                     'На отсрещния перон служител провери разписанието и махна на машиниста. ')
BULGARIAN_TEXT = ' '.join((BULGARIAN_PASSAGE * 25).split()[:650]).rstrip('.') + '.'


def wait_for(check, deadline, failure):
    while (remaining := deadline - time.monotonic()) > 0:
        if check(min(remaining, 1.0)) and time.monotonic() <= deadline:
            return
        time.sleep(min(0.05, max(0, deadline - time.monotonic())))
    raise AssertionError(failure)


@contextmanager
def isolated_api(api_dll, directory, *, voice=None, routing=False, missing_bulgarian=False):
    with socket.socket() as api_socket, socket.socket() as worker_socket, socket.socket() as bulgarian_socket:
        api_socket.bind(('127.0.0.1', 0))
        worker_socket.bind(('127.0.0.1', 0))
        bulgarian_socket.bind(('127.0.0.1', 0))
        api_port = api_socket.getsockname()[1]
        worker_port = worker_socket.getsockname()[1]
        bulgarian_port = bulgarian_socket.getsockname()[1]
    base = f'http://127.0.0.1:{api_port}'
    opener = build_opener(ProxyHandler({}))

    def api(path, timeout=5.0, body=None, method=None):
        data = None if body is None else json.dumps(body).encode('utf-8')
        request = Request(base + '/api/' + path, data=data, headers={'Content-Type': 'application/json'}, method=method)
        with opener.open(request, timeout=timeout) as response:
            payload = response.read()
            return json.loads(payload) if payload else None

    stub = ROOT / 'tests/playback_startup_worker.py'
    kokoro_python = ROOT / 'artifacts/coqui-venv/Scripts/python.exe' if voice == 'kokoro' else sys.executable
    kokoro_worker = ROOT / 'scripts/kokoro-worker.py' if voice == 'kokoro' else stub
    bulgarian_python = ROOT / 'artifacts/bulgarian-venv/Scripts/python.exe' if voice == 'bulgarian' else sys.executable
    bulgarian_worker = ROOT / 'scripts/bulgarian-worker.py' if voice == 'bulgarian' else stub
    bulgarian_model = directory / 'missing-bulgarian-model'
    if voice == 'bulgarian':
        bulgarian_model = ROOT / 'artifacts/bulgarian-model-files'
    elif routing and not missing_bulgarian:
        bulgarian_model = directory
    command = ['dotnet', str(api_dll), f'--Kestrel:Endpoints:Http:Url={base}',
               '--ConnectionStrings:AppDb=Data Source=playback-test.db', '--Speech:Mode=kokoro',
               '--Speech:KokoroVoice=af_heart', '--Speech:KokoroSpeed=1',
               f'--Speech:KokoroPort={worker_port}', f'--Speech:KokoroPythonPath={kokoro_python}',
               f'--Speech:KokoroWorkerPath={kokoro_worker}', f'--Speech:BulgarianPort={bulgarian_port}',
               f'--Speech:BulgarianPythonPath={bulgarian_python}', f'--Speech:BulgarianWorkerPath={bulgarian_worker}',
               f'--Speech:BulgarianModelPath={bulgarian_model}', '--Logging:LogLevel:Default=Warning']
    log_path = directory / 'api.log'
    with log_path.open('a', encoding='utf-8') as log:
        process = subprocess.Popen(command, cwd=directory, stdout=log, stderr=subprocess.STDOUT,
                                   env={**os.environ, 'TEMP': str(directory), 'TMP': str(directory),
                                        'PLAYBACK_TEST_ROUTING': '1' if routing else '0'})
        try:
            def healthy(timeout):
                if process.poll() is not None:
                    raise AssertionError(f'Test API exited with code {process.returncode}.')
                try:
                    return api('health', timeout)['status'] == 'ok'
                except (URLError, TimeoutError):
                    return False

            wait_for(healthy, time.monotonic() + 30, 'The isolated test API did not start.')
            yield api
        finally:
            if process.poll() is None:
                subprocess.run(['taskkill', '/PID', str(process.pid), '/T', '/F'],
                               stdout=subprocess.DEVNULL, check=True, timeout=10)
                process.wait(timeout=5)


def speech_event(api, message_id, timeout):
    event = api('speech/diagnostics', timeout)['latestEvent']
    return event if event and event['messageId'] == message_id else None


def playback_status(api, message_id, timeout):
    event = speech_event(api, message_id, timeout)
    if event and event['status'] in ('failed', 'skipped'):
        raise AssertionError(f"Playback {event['status']}: {event['error']}")
    return event['status'] if event else None


def wait_until_idle(api):
    wait_for(lambda timeout: api('speech/tracker', timeout)['currentMessageId'] is None,
             time.monotonic() + 5, 'The playback queue did not become idle.')


def wav_quiet_edges(path):
    with wave.open(str(path), 'rb') as wav:
        frames = array.array('h', wav.readframes(wav.getnframes()))
        frame_size = wav.getframerate() // 100

    # Measure quiet leading and trailing 10 ms windows in a 16-bit mono Kokoro WAV.
    windows = range(0, len(frames), frame_size)
    voiced = [i for i, start in enumerate(windows)
              if sum(sample * sample for sample in frames[start:start + frame_size]) > frame_size * 140 ** 2]
    assert voiced, f'No speech signal in {path.name}.'
    return voiced[0] / 100, (len(windows) - 1 - voiced[-1]) / 100


def check_kokoro_cadence(api, directory):
    tracker = api('speech/tracker')
    opening_sentence = PASSAGE.split('. ', 1)[0] + '.'
    assert tracker['currentSegmentText'].strip() == opening_sentence, 'Kokoro split the opening sentence mid-phrase.'
    first = next(directory.glob('speech-buffer-*/0000.wav'), None)
    assert first is not None, 'The opening English audio buffer is missing.'
    second = first.with_name('0001.wav')
    with wave.open(str(first), 'rb') as wav:
        first_duration = wav.getnframes() / wav.getframerate()
    wait_for(lambda timeout: api('speech/tracker', timeout)['bufferedSeconds'] > first_duration,
             time.monotonic() + 10, 'The next English segment did not buffer.')
    _, trailing = wav_quiet_edges(first)
    leading, _ = wav_quiet_edges(second)
    assert trailing + leading <= .5, f'Kokoro inserted {trailing + leading:.2f}s of silence between segments.'
    print(f'Kokoro preserved the opening sentence with {trailing + leading:.2f}s of quiet audio at the next boundary.')


def check_startup(api_dll, directory, voice):
    with isolated_api(api_dll, directory, voice=voice) as api:
        if voice:
            warmup_text = 'Подготвяме звука за четене.' if voice == 'bulgarian' else 'Warming up the playback device.'
            warmup = api('speech/text', body={'text': warmup_text})['messageId']
            wait_for(lambda timeout: playback_status(api, warmup, timeout) == 'completed',
                     time.monotonic() + 100, f'{voice} and the audio device did not warm up.')
            wait_until_idle(api)

        budget = STARTUP_BUDGET if voice else BUFFERING_DEADLINE
        text = BULGARIAN_TEXT if voice == 'bulgarian' else TEXT
        started = time.monotonic()
        message_id = api('speech/text', budget, {'text': text})['messageId']

        def first_audio(timeout):
            tracker = api('speech/tracker', timeout)
            if tracker['currentMessageId'] != str(message_id) or tracker['positionSeconds'] <= 0:
                return False
            if voice:
                assert tracker['currentMode'] == voice, f"Expected {voice}, got {tracker['currentMode']}."
                return True
            # The worker leaves the second chunk unfinished until after the assertion.
            return (tracker['currentSegmentIndex'] == 1 and tracker['totalSegments'] > 1
                    and not tracker['isFullyBuffered'] and (directory / 'later-part-requested').exists())

        expectation = f'with warmed {voice}' if voice else 'while a later chunk was generating'
        try:
            wait_for(first_audio, started + budget,
                     f'{len(text.split())}-word passage did not start within {budget:.1f}s {expectation}.')
        except AssertionError:
            playback_status(api, message_id, 1)
            raise
        elapsed = time.monotonic() - started
        if not voice:
            (directory / 'release-later-part').touch()
        print(f'Playback started in {elapsed:.3f}s {expectation} ({len(text.split())} words).')
        if voice == 'kokoro':
            check_kokoro_cadence(api, directory)


def wait_for_audio(api, message_id, mode, *, after=0.0):
    def playback_advanced(timeout):
        tracker = api('speech/tracker', timeout)
        if tracker['currentMessageId'] != str(message_id) or tracker['positionSeconds'] <= after:
            playback_status(api, message_id, timeout)
            return False
        actual = tracker['currentMode']
        assert actual == mode, f'Expected {mode} playback, got {actual}.'
        return True

    wait_for(playback_advanced, time.monotonic() + 5, f'{mode} playback did not advance beyond {after:.2f}s.')


def check_routing(api_dll, directory):
    english = 'This example should be read in English.'
    bulgarian = 'Днес четем на български.'

    def play(api, text):
        return api('speech/text', body={'text': text})['messageId']

    def save(api, key, value):
        api('settings', body={'key': key, 'value': value}, method='PUT')

    def check_request(engine, text, voice, speed):
        request = json.loads((directory / f'{engine}-request.json').read_text(encoding='utf-8'))
        assert request == {'text': text, 'voice': voice, 'speed': speed}, f'Unexpected {engine} worker request: {request}'

    with isolated_api(api_dll, directory, routing=True) as api:
        wait_for(lambda timeout: api('health', timeout)['bulgarianStatus'] == 'ready',
                 time.monotonic() + 10, 'The Bulgarian worker did not report readiness.')
        wait_for_audio(api, play(api, english), 'kokoro')
        check_request('kokoro', english, 'af_heart', 1.0)
        api('speech/stop', method='POST')
        wait_until_idle(api)

        active = play(api, bulgarian)
        wait_for_audio(api, active, 'bulgarian')
        check_request('bulgarian', bulgarian, 'woman', 1.0)
        api('speech/pause', method='POST')
        tracker = api('speech/tracker')
        assert tracker['isPaused'] and tracker['isFullyBuffered'] and tracker['currentWord'] is None, tracker
        assert tracker['bufferedSeconds'] == 3, tracker
        sought = api('speech/seek', body={'seconds': 1.5})
        assert abs(sought['positionSeconds'] - 1.5) < 0.02 and sought['isPaused'], sought
        api('speech/resume', method='POST')
        wait_for_audio(api, active, 'bulgarian', after=1.6)
        api('speech/stop', method='POST')
        wait_until_idle(api)

        api('speech/pause', method='POST')
        pending = play(api, bulgarian)

        def prefetched(timeout):
            return any(item['messageId'] == str(pending) and item['status'] == 'ready' and item['voice'] == 'woman'
                       for item in api('speech/queue', timeout))

        wait_for(prefetched, time.monotonic() + 5, 'The queued Bulgarian reading was not prefetched.')
        save(api, 'speech.kokoro.language', 'en')
        api('speech/resume', method='POST')
        wait_for_audio(api, pending, 'kokoro')
        check_request('kokoro', bulgarian, 'af_heart', 1.0)
        api('speech/stop', method='POST')
        wait_until_idle(api)

        save(api, 'speech.kokoro.language', 'bg')
        save(api, 'speech.bulgarian.voice', 'man')
        save(api, 'speech.kokoro.speed', '1.25')

    with isolated_api(api_dll, directory, routing=True) as api:
        settings = {setting['key']: setting['value'] for setting in api('settings')}
        assert settings['speech.kokoro.language'] == 'bg' and settings['speech.bulgarian.voice'] == 'man', settings
        assert settings['speech.kokoro.speed'] == '1.25', settings
        wait_for_audio(api, play(api, english), 'bulgarian')
        check_request('bulgarian', english, 'man', 1.25)

    with isolated_api(api_dll, directory, routing=True, missing_bulgarian=True) as api:
        assert api('health')['bulgarianStatus'] == 'not-installed'
        save(api, 'speech.kokoro.language', 'auto')
        missing = play(api, bulgarian)

        def expect_setup_error(timeout):
            event = speech_event(api, missing, timeout)
            if not event or not event['endedAt']:
                return False
            assert event['status'] == 'failed' and 'scripts/setup-bulgarian.ps1' in event['error'], event
            return True

        wait_for(expect_setup_error, time.monotonic() + 5, 'Missing Bulgarian files did not report setup instructions.')
        wait_for_audio(api, play(api, english), 'kokoro')
        check_request('kokoro', english, 'af_heart', 1.25)

    print('Local speech routing, saved overrides, buffering, playback controls, and recovery checks passed.')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--api-dll', type=Path, default=DEFAULT_API, help='Path to a freshly built API DLL.')
    engine = parser.add_mutually_exclusive_group()
    engine.add_argument('--real-voice', dest='voice', action='store_const', const='kokoro',
                        help='Measure startup using the local Kokoro model.')
    engine.add_argument('--bulgarian', dest='voice', action='store_const', const='bulgarian',
                        help='Measure startup and automatic routing using the local Bulgarian model.')
    engine.add_argument('--routing', action='store_true',
                        help='Check routing, settings, and playback using silent workers instead of voice models.')
    args = parser.parse_args()
    if sys.platform != 'win32':
        parser.error('The playback check requires Windows audio.')
    if not args.api_dll.is_file():
        parser.error(f'Build the API first. Missing file: {args.api_dll}')

    temporary = tempfile.TemporaryDirectory(prefix='playback-startup-')
    directory = Path(temporary.name)
    try:
        if args.routing:
            check_routing(args.api_dll.resolve(), directory)
        else:
            check_startup(args.api_dll.resolve(), directory, args.voice)
    except (AssertionError, URLError, TimeoutError, subprocess.SubprocessError) as error:
        print(f'FAIL: {error}', file=sys.stderr)
        log_path = directory / 'api.log'
        if log_path.is_file():
            print(log_path.read_text(encoding='utf-8', errors='replace'), file=sys.stderr)
        return 1
    finally:
        # Windows can briefly keep the worker's loaded libraries locked after taskkill.
        deadline = time.monotonic() + 5
        while True:
            try:
                temporary.cleanup()
                break
            except OSError as error:
                if error.winerror not in (5, 32, 267) or time.monotonic() >= deadline:
                    raise
                time.sleep(0.1)
    return 0


if __name__ == '__main__':
    sys.exit(main())
