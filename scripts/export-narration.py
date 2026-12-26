"""Export English narration with the companion's local Kokoro voices."""

import argparse
import contextlib
import os
from pathlib import Path
import re
import sys
from tempfile import NamedTemporaryFile


SAMPLE_RATE = 24000
PAUSE_MARKER = re.compile(r'\[pause:([0-9]{1,5})ms\]')


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('script', help='UTF-8 narration file, or - to read the text from standard input')
    parser.add_argument('output', type=Path, help='Destination WAV file')
    parser.add_argument('--voice', choices=('af_heart', 'af_bella'), default='af_heart')
    parser.add_argument('--speed', type=float, default=1.0, help='Speech rate multiplier from 0.5 to 2')
    args = parser.parse_args()

    if args.output.suffix.lower() != '.wav':
        parser.error('The output filename must end in .wav.')
    if not 0.5 <= args.speed <= 2:
        parser.error('Speech rate must be between 0.5 and 2.')
    script = None if args.script == '-' else Path(args.script)
    if script is not None and script.resolve() == args.output.resolve():
        parser.error('The script and output must be different files.')

    try:
        data = sys.stdin.buffer.read() if script is None else script.read_bytes()
        narration = data.decode('utf-8-sig').strip()
    except (OSError, UnicodeError) as error:
        parser.error(f'Cannot read the narration script: {error}')
    parts = PAUSE_MARKER.split(narration)
    if not any(text.strip() for text in parts[::2]):
        parser.error('The narration script is empty.')
    pauses = [int(value) for value in parts[1::2]]
    if any(not 1 <= value <= 30000 for value in pauses):
        parser.error('Pause duration must be between 1 and 30000 milliseconds.')

    artifacts = Path(__file__).resolve().parents[1] / 'artifacts'
    model_dir = artifacts / 'kokoro-model-files'
    config = model_dir / 'config.json'
    weights = model_dir / 'kokoro-v1_0.pth'
    voice = model_dir / f'{args.voice}.pt'
    if not all(path.is_file() for path in (config, weights, voice)):
        parser.error('Kokoro model files are missing. Run scripts/setup-kokoro.ps1 first.')

    os.environ['HF_HOME'] = str(artifacts / 'coqui-hf-cache')
    os.environ['HF_HUB_OFFLINE'] = '1'
    with contextlib.redirect_stdout(sys.stderr):
        try:
            from kokoro import KModel, KPipeline
            import soundfile as sf
            import torch
        except ImportError as error:
            parser.error(f'Use the Kokoro Python environment from scripts/setup-kokoro.ps1: {error}')

        device = 'cuda' if torch.cuda.is_available() else 'cpu'
        torch.set_num_threads(4 if device == 'cuda' else min(8, os.cpu_count() or 1))
        repo_id = 'hexgrad/Kokoro-82M'
        model = KModel(repo_id=repo_id, config=str(config), model=str(weights)).to(device).eval()
        pipeline = KPipeline(lang_code='a', model=model, repo_id=repo_id)

        output = args.output.resolve()
        output.parent.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(dir=output.parent, suffix='.wav', delete=False) as temporary:
            temporary_path = Path(temporary.name)
        try:
            with sf.SoundFile(temporary_path, mode='w', samplerate=SAMPLE_RATE, channels=1, subtype='PCM_16') as wav:
                speech_frames = 0
                for index, text in enumerate(parts[::2]):
                    if index:
                        silence_frames = pauses[index - 1] * SAMPLE_RATE // 1000
                        wav.buffer_write(bytes(silence_frames * 2), dtype='int16')
                    if not text.strip():
                        continue
                    for part in pipeline(text.strip(), voice=str(voice), speed=args.speed):
                        if part.audio is not None:
                            samples = part.audio.detach().cpu().numpy()
                            wav.write(samples)
                            speech_frames += samples.size
                if speech_frames == 0:
                    parser.error('No readable audio was generated.')
            temporary_path.replace(output)
        finally:
            temporary_path.unlink(missing_ok=True)
    print(output)


if __name__ == '__main__':
    main()
