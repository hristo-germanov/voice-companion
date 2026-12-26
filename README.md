# ChatGPT Voice Companion

A Windows companion that captures messages from ChatGPT in Chrome or Edge, stores them locally, and reads replies aloud. An Angular dashboard controls playback, speech settings, history, and diagnostics.

## Quick launch

Double-click `start.cmd` in the repository root, or run:

```powershell
.\start.cmd
```

The launcher starts the API and dashboard in the background, opens http://localhost:4200/, and reuses services that are already running. It builds the API when needed and installs missing or updated frontend dependencies. Logs are saved under `artifacts/launcher/`. Closing the launcher window leaves the services running.

For a terminal-only launch, use `.\start.cmd -NoBrowser`. Install the prerequisites and Kokoro model once as described in the [local run guide](docs/local-run.md).

For browser capture, load `apps/extension` as an unpacked extension and set its API key to match `Api:ApiKey` in `apps/api/appsettings.json`. See the [user guide](docs/user-guide.md).

## Documentation

- [Run locally](docs/local-run.md): prerequisites, startup commands, health checks, rebuilds, and shutdown.
- [Changelog](CHANGELOG.md) for release notes.
- [User guide](docs/user-guide.md): extension setup, speech modes, playback controls, and troubleshooting.
- [Configuration](docs/configuration.md): ports, persisted settings, defaults, and data storage.
- [Architecture](docs/architecture.md): components, message flow, persistence, and implementation limits.
- [API reference](docs/api.md): endpoints, payloads, responses, and capture authentication.
- [Development guide](docs/development.md): source map, change workflow, checks, and maintenance.
- [Feature regression checklist](docs/feature-regressions.md): current playback, capture, and history behavior with test commands.
- [Database lifecycle](docs/migrations.md): schema creation and migration constraints.
- [GitHub preparation](docs/github.md): excluded local files, fresh-clone setup, and publishing commands.

## Speech modes

| Mode | Requires | Text processing |
| --- | --- | --- |
| Local | Installed Windows speech voices | On this computer |
| Local AI voices (default) | Kokoro Heart / Bella for English, optional female and male Bulgarian voices | On this computer |
| Cloud | Configured API key, network, Windows audio | OpenAI speech endpoint |

Heart US is the default English voice. Run `powershell -File scripts/setup-kokoro.ps1` once for the English model (`-CpuOnly` on a machine without CUDA). For Bulgarian, follow the [one-time setup](docs/local-run.md#optional-offline-bulgarian-voices). **Automatic** picks the Bulgarian voice for mostly Bulgarian Cyrillic text. Use **More voice settings** to select a language or voice. Local speech uses downloaded models without an API key or usage charges.

## Export English narration for video

Run this command from the repository root with a UTF-8 text file containing the English narration:

```powershell
& .\artifacts\coqui-venv\Scripts\python.exe .\scripts\export-narration.py .\narration.txt .\artifacts\narration.wav
```

The script uses Heart US (`af_heart`) by default. Append `--voice af_bella` for Bella US. It uses the installed Kokoro model locally and runs without the dashboard or API. If Kokoro is missing, run `powershell -File scripts/setup-kokoro.ps1` once first.

On success, the script prints the absolute path to the mono, 24 kHz, 16-bit PCM WAV. It creates missing output directories and replaces an existing WAV at the destination after successful synthesis.

For inline narration, use `-` in place of `narration.txt` and send UTF-8 text through standard input. The video agent can then import the resulting WAV directly. Use the same `--voice` value for consistent narration across videos.

Use punctuation to guide intonation and `--speed 0.9` for a slower reading. Add `[pause:700ms]` to insert 700 ms of silence between spoken segments, in addition to the voice's natural timing. Pause markers accept 1 to 30,000 milliseconds. For a particular word or phrase, Kokoro accepts phoneme overrides such as `[Kokoro](/kˈOkəɹO/)`. See [Kokoro's pronunciation examples](https://huggingface.co/spaces/hexgrad/Kokoro-TTS/blob/main/app.py).

In Codex, use [`$video-narration`](.agents/skills/video-narration/SKILL.md) with the narration text or its file path and, if applicable, the video project's path. The skill locates the script, runs the export, and places the WAV with the video's audio assets when that destination is available.

## Repository layout

| Path | Contents |
| --- | --- |
| `apps/web/` | Angular 22 dashboard |
| `apps/api/` | ASP.NET Core API targeting .NET 11; SQLite and speech workers |
| `apps/extension/` | Manifest V3 browser capture extension |
| `packages/shared/`, `packages/ui/` | Shared-package areas |
| `scripts/` | Fast API launch and bootstrap scripts |
| `tests/` | API, extension, word-alignment, and Windows playback regressions |
| `docs/` | Application and development documentation |
| `AGENTS.md` | Contributor roles and ownership rules |

`docs/spec.txt` and `docs/session-state.md` contain historical planning notes and may differ from the implementation.
