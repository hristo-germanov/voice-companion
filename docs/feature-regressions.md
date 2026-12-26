# Feature regression checklist

Use this list when changing capture, speech, the reader, or history. Run the checks for the affected rows and preserve the documented behavior for existing users and saved data.

| Feature | Behavior to preserve | Automated checks |
| --- | --- | --- |
| Pasted text | Trim input and accept 1–50,000 characters. **Play now** replaces the active recording and saves progress. **Add to queue** preserves active playback. Success saves the text and clears the editor. Failure keeps the draft. **New text** is the primary action above the reader and opens and focuses the editor. | Angular, .NET |
| Browser capture | Capture visible prompts and replies, keep source IDs stable as replies stream, and suppress duplicate DOM updates. Preserve list and code text without duplicating nested elements. Forward only while capture is enabled, using the configured loopback port and token. | Extension, .NET |
| Automatic assistant reading | Store prompt and reply history independently of automatic reading. When enabled, wait for the quiet window and queue the latest changed assistant text once. | .NET |
| Local AI startup and buffering | A roughly 650-word passage starts while later audio is still being generated. With the selected model warmed, the performance check allows two seconds from submission to audio-device progress. English Kokoro playback keeps the opening sentence intact and limits excess silence at the next audio boundary. | .NET, Python, Windows playback |
| Waiting queue | Keep recordings in order and show whether waiting audio is preparing or ready. Remove one recording or clear waiting recordings without stopping the active one. Start the next recording automatically when the current one finishes or is skipped. | Angular, .NET for queue state. Verify automatic transitions with Windows audio. |
| Playback and reader | Pause, resume, stop, skip to the next recording, and replay finished text. Follow the current word using Kokoro timings. Keep the seek scale fixed once full audio duration is available and support relative seeks. | Angular, .NET, Python. Verify physical playback and controls with Windows audio. |
| History and saved progress | Keep pasted text and captures in separate views. Resume unfinished recordings from saved audio time. Restart or replay from zero. Keep existing text and progress through startup schema upgrades. Confirm deletion and remove associated queue entries and speech events. | Angular, .NET |
| Voices and settings | Default to Kokoro Heart US for English and the female voice for Bulgarian. Route mostly Bulgarian Cyrillic text automatically, respect explicit language overrides, and regenerate prefetched audio if settings change. An unavailable Bulgarian worker leaves English usable and displays setup guidance. | Angular, .NET, Python, Windows playback |
| Health and diagnostics | Expose API health, show connection failures and playback errors, and clear error details without changing the stored playback outcome. | Angular, .NET, Windows playback |
| Windows launcher | Start or reuse the API and dashboard, and keep them available after the launcher closes. | Manual launcher check |

## Run the automated checks

From the repository root with frontend dependencies installed:

```powershell
npm.cmd --prefix apps/web test -- --watch=false
node --test tests/extension-capture.test.cjs
dotnet run --project tests/ManualSpeech.Tests
python -m unittest discover -s tests
```

The extension tests run the shipped scripts against synthetic ChatGPT markup. The .NET checks use in-memory SQLite. The Python unit tests cover Kokoro word timing and the authenticated Bulgarian worker protocol, including WAV output metadata, invalid requests, and recovery from synthesis errors. They use a stub model and need no downloads.

On Windows with an active audio device, build the API and run the buffering and routing checks. They use isolated API processes, temporary databases, and silent WAV fixtures. The routing check verifies language overrides, the selected voice and speed, settings after an API restart, invalidation of prefetched audio, pause, seek, resume, and recovery when the Bulgarian model is absent. The optional real-voice runs require the corresponding installed models and play synthetic passages aloud.

```powershell
dotnet build apps/api/ChatGPTVoiceCompanion.Api.csproj
python tests/check_playback_startup.py
python tests/check_playback_startup.py --routing
python tests/check_playback_startup.py --real-voice
python tests/check_playback_startup.py --bulgarian
```

Pass `--api-dll <path>` to use a different build. The performance budget covers an idle queue with a warmed model at 1× speed. Model loading and the browser capture quiet window are outside the measured interval.

## Manual checks

- Run the launcher twice and verify that both calls leave the same healthy API and dashboard running. Use `-NoBrowser` for a terminal-only check. [Run locally](local-run.md)
- Load the extension in Chrome or Edge, capture a synthetic exchange on ChatGPT, and verify that the reply appears once and plays after the quiet window. Disable forwarding in extension Options and verify that a new exchange stays out of history. [Connect browser capture](user-guide.md#connect-browser-capture)
- With two recordings queued, verify audible pause and resume, then skip to the next recording. Once a longer recording is fully buffered, seek forward and back. Stop it, restart the API, and resume from the saved point. Verify Windows Local and Cloud speech separately when those modes are configured. [Playback controls](user-guide.md#playback-controls)
- Install the Bulgarian model, wait for the worker to become ready, and queue an English and a Bulgarian recording with **Automatic** selected. Listen for pronunciation, long pauses, and the transition between recordings. Try both Bulgarian voices and check that word highlighting appears for English Kokoro playback. [Bulgarian setup](local-run.md#optional-offline-bulgarian-voices)

The **Read user prompts** preference is stored and prompts can be played from history. Automatic prompt playback remains a known limitation because the stability worker enqueues only assistant replies. [Capture path](architecture.md#capture-path)
