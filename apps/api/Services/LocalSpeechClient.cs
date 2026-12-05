using System.Diagnostics;
using System.Net.Http.Json;
using System.Text;
using System.Text.Json;
using ChatGPTVoiceCompanion.Options;
using Microsoft.Extensions.Options;

namespace ChatGPTVoiceCompanion.Services;

public sealed class LocalSpeechClient : IHostedService, IDisposable
{
    internal const string HttpClientName = "LocalSpeech";

    private readonly Worker _kokoro;
    private readonly Worker _bulgarian;

    public LocalSpeechClient(IOptions<SpeechOptions> options, IHostEnvironment environment,
        IHttpClientFactory http, ILogger<LocalSpeechClient> logger)
    {
        var speech = options.Value;
        var root = environment.ContentRootPath;
        _kokoro = new Worker("Kokoro", root, speech.KokoroPythonPath, speech.KokoroWorkerPath, speech.KokoroPort, http, logger);
        _bulgarian = new Worker("Bulgarian", root, speech.BulgarianPythonPath, speech.BulgarianWorkerPath, speech.BulgarianPort,
            http, logger, Path.GetFullPath(speech.BulgarianModelPath, root));
    }

    public Task StartAsync(CancellationToken ct)
    {
        _kokoro.Start(ct);
        _bulgarian.Start(ct);
        return Task.CompletedTask;
    }

    public static bool IsBulgarianVoice(string voice) => voice is "woman" or "man";

    public string BulgarianStatus => _bulgarian.Status;

    public Task<BufferedAudioChunk> GenerateAsync(string text, string voice, double speed, string path, CancellationToken ct) =>
        (IsBulgarianVoice(voice) ? _bulgarian : _kokoro).GenerateAsync(text, voice, speed, path, ct);

    public Task StopAsync(CancellationToken ct)
    {
        Dispose();
        return Task.CompletedTask;
    }

    public void Dispose()
    {
        _bulgarian.Dispose();
        _kokoro.Dispose();
    }

    private sealed class Worker(string name, string root, string pythonPath, string workerPath, int port,
        IHttpClientFactory http, ILogger logger, string? modelPath = null) : IDisposable
    {
        private const string BulgarianSetup = "Run scripts/setup-bulgarian.ps1 and restart Voice Companion.";

        private readonly string _pythonPath = Path.GetFullPath(pythonPath, root);
        private readonly string _token = Guid.NewGuid().ToString("N");
        private Process? _process;
        private Task? _ready;

        public string Status => _ready switch
        {
            null => "not-installed",
            { IsCompletedSuccessfully: true } when IsRunning() => "ready",
            { IsCompleted: true } => "failed",
            _ => "loading"
        };

        public void Start(CancellationToken ct)
        {
            if (modelPath is null || (File.Exists(_pythonPath) && Directory.Exists(modelPath)))
                _ready = WarmAsync(ct);
        }

        private async Task WarmAsync(CancellationToken ct)
        {
            try
            {
                await StartProcessAsync(ct);
            }
            catch (Exception error) when (!ct.IsCancellationRequested)
            {
                logger.LogWarning(error, "{Engine} speech worker could not start.", name);
                throw new InvalidOperationException(modelPath is null
                    ? "Kokoro could not load. Check the local model files and Python environment."
                    : $"Bulgarian speech could not load. {BulgarianSetup}", error);
            }
        }

        private async Task StartProcessAsync(CancellationToken ct)
        {
            var start = new ProcessStartInfo(_pythonPath)
            {
                WorkingDirectory = root,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                UseShellExecute = false,
                CreateNoWindow = true
            };
            start.ArgumentList.Add("-u");
            start.ArgumentList.Add(Path.GetFullPath(workerPath, root));
            start.ArgumentList.Add(port.ToString(System.Globalization.CultureInfo.InvariantCulture));
            if (modelPath is not null) start.ArgumentList.Add(modelPath);
            start.Environment[$"{name.ToUpperInvariant()}_TOKEN"] = _token;

            var process = Process.Start(start) ?? throw new InvalidOperationException($"Could not start {name} speech.");
            _process = process;
            _ = DrainErrorsAsync(process.StandardError);
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(ct);
            timeout.CancelAfter(TimeSpan.FromSeconds(90));
            if (await process.StandardOutput.ReadLineAsync(timeout.Token) != "READY")
                throw new InvalidOperationException($"{name} exited before reporting readiness.");
            logger.LogInformation("{Engine} speech is ready.", name);
        }

        private async Task DrainErrorsAsync(StreamReader errors)
        {
            try
            {
                while (await errors.ReadLineAsync() is { } line)
                    logger.LogDebug("{Engine}: {Details}", name, line);
            }
            catch (ObjectDisposedException) { }
        }

        public async Task<BufferedAudioChunk> GenerateAsync(string text, string voice, double speed, string path, CancellationToken ct)
        {
            await (_ready ?? throw new InvalidOperationException(modelPath is null
                ? "Kokoro has not started."
                : $"Bulgarian voices are not installed. {BulgarianSetup}")).WaitAsync(ct);
            if (!IsRunning()) throw new InvalidOperationException($"{name} speech stopped. Restart Voice Companion.");
            using var request = new HttpRequestMessage(HttpMethod.Post, $"http://127.0.0.1:{port}/synthesize");
            request.Headers.Add($"X-{name}-Token", _token);
            // BaseHTTPRequestHandler needs Content-Length on the JSON request.
            request.Content = new StringContent(JsonSerializer.Serialize(new { text, voice, speed }), Encoding.UTF8, "application/json");
            using var client = http.CreateClient(HttpClientName);
            using var response = await client.SendAsync(request, ct);
            if (!response.IsSuccessStatusCode)
                throw new InvalidOperationException($"{name} speech could not generate audio ({(int)response.StatusCode}).");
            var audio = await response.Content.ReadFromJsonAsync<AudioResponse>(cancellationToken: ct)
                ?? throw new InvalidOperationException($"{name} speech returned no audio.");
            await File.WriteAllBytesAsync(path, Convert.FromBase64String(audio.Audio), ct);
            return new BufferedAudioChunk(path, audio.DurationSeconds, audio.Words);
        }

        private bool IsRunning()
        {
            try { return _process is { HasExited: false }; }
            catch (InvalidOperationException) { return false; }
        }

        public void Dispose()
        {
            if (Interlocked.Exchange(ref _process, null) is not { } process) return;
            try { if (!process.HasExited) process.Kill(entireProcessTree: true); }
            catch (InvalidOperationException) { }
            process.Dispose();
        }
    }

    private sealed record AudioResponse(string Audio, double DurationSeconds, SpeechWordTiming[] Words);
}
