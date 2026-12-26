---
name: video-narration
description: Generate English voiceovers for videos with this repository's local Kokoro voices. Use when asked to narrate, test a voice for, or add English speech to a video using Voice Companion.
---

# Video narration

1. Use the narration supplied in the request or the script file it names. For a video already in progress, use its existing narration script if the source is clear. If the task includes writing the narration, draft it in English. When only recording is requested and the intended text is missing or ambiguous, ask for that text or its path.
2. Pass inline or newly written narration directly as UTF-8 standard input. Pass an existing UTF-8 script by path when it already contains the intended words. Keep scene directions out of the spoken text. Use punctuation to guide intonation, Kokoro phoneme overrides like `[Kokoro](/kˈOkəɹO/)` for specific pronunciations, and `[pause:700ms]` to insert silence. Use `--speed` to adjust the overall reading pace when requested. Keep plain text for captions if the narration contains speech markers.
3. Use Heart US (`af_heart`) by default or Bella US (`af_bella`) when requested. Reuse the selected voice across related videos. From the Voice Companion repository root, run:

   ```powershell
   & .\artifacts\coqui-venv\Scripts\python.exe .\scripts\export-narration.py - 'C:\path\to\narration.wav' --voice af_heart
   ```

   Supply the UTF-8 text to the process via stdin, or replace `-` with the existing script path. Keep one final WAV per narration track. Put it alongside the video project's audio assets when that destination is known and writable, or under `artifacts/narration/` otherwise. If the Python environment or model is missing, follow the Kokoro setup in the repository README. Synthesis then runs locally without the dashboard or an API key.
4. Verify the WAV exists and has a positive duration. If the task includes video editing, import the WAV as the narration track and sync the visuals to it. Otherwise, return the WAV path and the voice used.

## Delivery and emotion

Kokoro has no emotion preset or style-prompt input in this workflow. Use speech rate, punctuation, and pauses to approximate the requested delivery. Keep directions such as “sound excited” outside the spoken text.

- **Energetic or enthusiastic.** Try `--speed 1.05` to `1.15`. When adapting the script is in scope, use short phrases and an occasional exclamation mark where the delivery should lift.
- **Calm or reassuring.** Try `--speed 0.9` to `0.95` and use short pauses between ideas.
- **Serious or suspenseful.** Start around `--speed 0.9` to `1.0`. Put a deliberate pause just before the line that should land, for example `[pause:700ms]`.

These are starting points for the whole track. For a change within one sentence, use punctuation or a pause. For one difficult word, use a phoneme override. For emphasis on a short word, try Kokoro's stress hint, for example `[or](+1)`. Keep the supplied wording when asked to read verbatim. Preview a representative line when audio review is available and adjust if the delivery misses the intended tone.
