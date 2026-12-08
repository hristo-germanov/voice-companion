# Run the app locally on Windows

Launcher verified on 2026-11-12 (cold startup, repeated startup, and launch from a different working directory). Run commands in PowerShell. The workspace is `C:\Work\Codex\Text to speach`.

For daily operation after startup, see the [User guide](user-guide.md). For settings and default-mode caveats, see [Configuration](configuration.md).

## What runs

| Component | Address | Purpose |
| --- | --- | --- |
| Angular frontend | http://localhost:4200/ | Settings, history, and speech controls |
| .NET API | http://127.0.0.1:17832 | Local database and speech service |
| Health check | http://127.0.0.1:17832/api/health | Reports API health and Bulgarian voice readiness |

The one-command launcher runs both services in the background and reuses existing healthy instances. Manual startup in two terminals is also available below.

## Prerequisites

- Windows, PowerShell, and the .NET 11 SDK, which includes the ASP.NET Core 11 runtime.
- Node.js 24 LTS (24.15.0 or later in the 24.x line) and npm. See [Angular version compatibility](https://angular.dev/reference/versions) for other supported Node.js versions.
- Kokoro is the default engine, with Heart US and Bella US. Install Python 3.10 and run `powershell -File scripts/setup-kokoro.ps1` from the repository root once. It creates an isolated environment and downloads the model (several GB including GPU dependencies). Use `-CpuOnly` for CPU-only PyTorch. After setup, synthesis runs offline. The API starts and warms the Python worker automatically; the first load can take around 15 seconds on the tested machine, while subsequent requests reuse it.

For a portable setup, place the extracted .NET SDK in `artifacts/toolchain/dotnet` and Node.js in `artifacts/toolchain/node`. The Windows launcher checks these directories before looking on `PATH`.

## Optional offline Bulgarian voices

From the repository root, run:

```powershell
.\scripts\setup-bulgarian.ps1
```

Setup creates an isolated Python environment under `artifacts/bulgarian-venv`. It reuses the Kokoro environment's Python installation if available, or uses Python 3.10 through the Windows Python launcher. It verifies the pinned `bgmtts` package and model downloads, then checks that both voices generate audio. The Bulgarian model files total about 30 MB. Python packages are downloaded separately. Internet access is needed for the initial download or to repair missing files. Synthesis runs on the CPU without an account or API key. [Model and license](https://brainplusplus.bg/glas-bg/developers/)

After setup, [restart the running API](#stop-and-restart). Once the health endpoint reports `bulgarianStatus: ready`, choose **Local AI voices** in the dashboard and try Bulgarian in **Paste text**. See [Choose a speech engine](user-guide.md#choose-a-speech-engine) for language and voice controls.

## One-command startup

From the repository root:

```powershell
.\start.cmd
# Start without opening a browser:
.\start.cmd -NoBrowser
# Or invoke PowerShell directly from any working directory:
powershell.exe -NoProfile -ExecutionPolicy Bypass -File 'C:\Work\Codex\Text to speach\scripts\start-app.ps1'
```

You can also double-click `start.cmd` in File Explorer. The launcher creates local configuration with a private capture token if missing, builds missing or changed API output, installs missing or outdated frontend dependencies, and waits for both services before opening the dashboard. Existing configuration and history are preserved. Voice model setup runs separately.

Services run in hidden background processes and keep running after the launcher closes. Startup logs are under `artifacts/launcher/`. If a port is occupied by an unresponsive service, the launcher reports the conflict instead of starting a duplicate. Running it again reuses healthy services; restart a running API manually after backend changes. Closing the browser does not stop audio services. Use the verified-PID instructions under Stop and restart to stop background services.

## Normal startup (manual)

Terminal 1: run the existing API build directly. This avoids SDK startup overhead and was the successful API launch method in the verified session.

```powershell
Set-Location 'C:\Work\Codex\Text to speach\apps\api'
& '.\bin\Debug\net11.0\ChatGPTVoiceCompanion.Api.exe'
```

Wait for `Now listening on: http://127.0.0.1:17832`. Run from `apps\api` so the API loads the correct configuration and SQLite database (`apps\api\app.db`). If the executable is missing or backend code has changed, build it using the instructions below first.

Terminal 2: start the frontend development server.

```powershell
Set-Location 'C:\Work\Codex\Text to speach\apps\web'
npm.cmd start -- --host localhost --port 4200
```

Wait for the build to finish and for the local URL to appear. Open http://localhost:4200/ in your browser. Keep port 4200: the API allows this frontend origin, and the frontend uses the API at port 17832.

## First setup or backend changes

On a fresh clone, create the API configuration once. Existing local configuration should be preserved:

```powershell
Set-Location 'C:\Work\Codex\Text to speach'
if (-not (Test-Path '.\apps\api\appsettings.json')) {
  Copy-Item '.\apps\api\appsettings.example.json' '.\apps\api\appsettings.json'
}
```

Edit `Api:ApiKey` in the new `apps/api/appsettings.json` to a private token and use the same token in extension Options. The example uses `change-me` as a placeholder. `appsettings.json`, SQLite data, logs, dependencies, and build outputs are ignored by Git. See [GitHub preparation](github.md).

Install frontend dependencies only if they are missing or the lockfile has changed:

```powershell
Set-Location 'C:\Work\Codex\Text to speach\apps\web'
npm.cmd ci
```

Stop the API before rebuilding, then restore and build:

```powershell
Set-Location 'C:\Work\Codex\Text to speach'
$env:DOTNET_CLI_HOME = Join-Path (Get-Location).Path '.dotnet'
$env:DOTNET_SKIP_FIRST_TIME_EXPERIENCE = '1'
$env:DOTNET_CLI_TELEMETRY_OPTOUT = '1'
dotnet restore .\apps\api\ChatGPTVoiceCompanion.Api.csproj
dotnet build .\apps\api\ChatGPTVoiceCompanion.Api.csproj --no-restore
```

Start both services using the normal startup commands after successful installation/build.

The repository also provides these API launch scripts:

```powershell
Set-Location 'C:\Work\Codex\Text to speach'
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\run-api-fast.ps1
# Alternative for missing restore/build output:
powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\scripts\run-api-bootstrap.ps1
```

Run only one API launch command. The fast script uses `dotnet run --no-restore --no-build`. Bootstrap restores/builds only when output is missing; it does not detect stale binaries after source changes. Use the explicit build above after backend edits. During the verified session, `dotnet run` remained busy without opening the API port; launching the existing executable directly succeeded.

## Verify startup

Run in another PowerShell terminal:

```powershell
Invoke-RestMethod 'http://127.0.0.1:17832/api/health' -TimeoutSec 10
(Invoke-WebRequest 'http://localhost:4200/' -UseBasicParsing -TimeoutSec 10).StatusCode
```

Expected: health status `ok` and frontend HTTP status `200`. The API prints request and startup logs in its terminal; Angular prints build errors in its terminal. For a speech check, open the frontend, select a configured speech mode/voice, and play an existing history item. Confirm audible playback and tracker updates.

## Stop and restart

Press `Ctrl+C` in each service terminal. Restart using the normal startup commands. Frontend edits reload automatically; backend edits require stopping, rebuilding, and restarting the API. Avoid rebuilding the frontend for ordinary development.

If you started the API with `start.cmd`, wait for playback to finish. In Windows Task Manager under **Details**, find `ChatGPTVoiceCompanion.Api.exe` and use **Open file location** to verify it is under this repository's `artifacts/launcher/api` folder. Choose **End process tree** to stop the API and its voice workers, then run `.\start.cmd` again. The launcher can reuse the dashboard.

For an agent running services in tool sessions, retain the session IDs and stop only the processes it started. If a process must be stopped by PID, verify its identity and command line first; do not terminate every Node or .NET process on the machine.

## Troubleshooting

- **Frontend says the API is unavailable:** check the health URL and API terminal. Start the API from `apps\api`, then refresh the frontend.
- **API script stays busy without a listening message:** stop that attempt with `Ctrl+C`, then launch the built executable directly. Do not leave duplicate startup attempts running.
- **Port is occupied:** check the existing service before starting another. If Angular offers another port, stop and resolve port 4200 instead; another port would require configuration changes.
- **Build reports a locked executable:** stop the running API, build, and restart.
- **Missing executable/assets:** perform first setup/build above, or use the bootstrap script.
- **Kokoro unavailable:** run the setup script, check that `artifacts/coqui-venv/Scripts/python.exe` and the model files under `artifacts/kokoro-model-files` exist, and restart the API. Keep loopback port 17835 available. Paths and port can be overridden with `Speech:KokoroPythonPath`, `Speech:KokoroWorkerPath`, and `Speech:KokoroPort`.
- **Bulgarian voices unavailable.** Check `bulgarianStatus` in the health response. For `not-installed`, run setup. For `loading`, wait for the worker. For `failed`, check the API startup log, make sure loopback port 17836 is available, and rerun setup to verify the local model files. Restart the API after setup.

## Browser capture (optional)

The web app and API can run independently of browser capture. To capture chat messages, load `apps\extension` as an unpacked extension in Chrome/Edge and configure its backend port and API key to match the local API configuration. See [extension setup](../apps/extension/README.md). Do not copy the API key into documentation or logs.
