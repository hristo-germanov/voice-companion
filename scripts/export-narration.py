"""Export English narration with the companion's local Kokoro voices."""

import argparse
import contextlib
import os
from pathlib import Path
import sys
from tempfile import NamedTemporaryFile


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('script', type=Path, help='UTF-8 text file containing the English narration')
    parser.add_argument('output', type=Path, help='Destination WAV file')
    parser.add_argument('--voice', choices=('af_heart', 'af_bella'), default='af_heart')
    args = parser.parse_args()

    if args.output.suffix.lower() != '.wav':
        parser.error('The output filename must end in .wav.')
    if args.script.resolve() == args.output.resolve():
        parser.error('The script and output must be different files.')

    try:
        narration = args.script.read_text(encoding='utf-8-sig').strip()
    except (OSError, UnicodeError) as error:
        parser.error(f'Cannot read the narration script: {error}')
    if not narration:
        parser.error('The narration script is empty.')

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
            with sf.SoundFile(temporary_path, mode='w', samplerate=24000, channels=1, subtype='PCM_16') as wav:
                for part in pipeline(narration, voice=str(voice)):
                    if part.audio is not None:
                        wav.write(part.audio.detach().cpu().numpy())
                if wav.frames == 0:
                    parser.error('No readable audio was generated.')
            temporary_path.replace(output)
        finally:
            temporary_path.unlink(missing_ok=True)
    print(output)


if __name__ == '__main__':
    main()
