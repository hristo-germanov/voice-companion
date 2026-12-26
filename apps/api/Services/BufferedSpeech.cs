namespace ChatGPTVoiceCompanion.Services;

internal sealed record SpeechTextPart(string Text, int Start);
public sealed record SpeechWordTiming(int Start, int Length, double StartSeconds, double EndSeconds);
public sealed record BufferedAudioChunk(string Path, double DurationSeconds, IReadOnlyList<SpeechWordTiming> Words);

internal sealed class BufferedSpeech : IAsyncDisposable
{
    private readonly CancellationTokenSource _cancellation;
    private readonly TaskCompletionSource<BufferedAudioChunk>[] _chunks;
    private readonly object _gate = new();
    private int _readyCount;
    private double _bufferedSeconds;
    public IReadOnlyList<SpeechTextPart> Parts { get; }
    public string Voice { get; }
    public double Speed { get; }
    public string DirectoryPath { get; } = System.IO.Path.Combine(System.IO.Path.GetTempPath(), $"speech-buffer-{Guid.NewGuid():N}");
    public Task Completion { get; }
    public int ReadyCount { get { lock (_gate) return _readyCount; } }
    public double BufferedSeconds { get { lock (_gate) return _bufferedSeconds; } }
    public bool IsComplete => ReadyCount == Parts.Count;
    public string Status => Completion.IsFaulted ? "failed" : IsComplete ? "ready" : "buffering";

    public BufferedSpeech(string text, string voice, double speed,
        Func<SpeechTextPart, string, CancellationToken, Task<BufferedAudioChunk>> generate, CancellationToken ct,
        bool preserveEnglishPhrases = true)
    {
        Voice = voice; Speed = speed;
        Parts = SpeechTextParts.Split(text, preserveEnglishPhrases);
        _cancellation = CancellationTokenSource.CreateLinkedTokenSource(ct);
        _chunks = Parts.Select(_ => new TaskCompletionSource<BufferedAudioChunk>(TaskCreationOptions.RunContinuationsAsynchronously)).ToArray();
        System.IO.Directory.CreateDirectory(DirectoryPath);
        Completion = GenerateAsync(generate);
        // Observe failures even when a queued item is removed before playback starts.
        _ = Completion.ContinueWith(task => _ = task.Exception, TaskContinuationOptions.OnlyOnFaulted);
    }

    private async Task GenerateAsync(Func<SpeechTextPart, string, CancellationToken, Task<BufferedAudioChunk>> generate)
    {
        try
        {
            if (Parts.Count == 0) throw new InvalidOperationException("Text contains no readable words.");
            for (var i = 0; i < Parts.Count; i++)
            {
                var audio = await generate(Parts[i], System.IO.Path.Combine(DirectoryPath, $"{i:D4}.wav"), _cancellation.Token);
                lock (_gate) { _readyCount++; _bufferedSeconds += audio.DurationSeconds; }
                _chunks[i].TrySetResult(audio);
            }
        }
        catch (Exception error)
        {
            foreach (var chunk in _chunks)
            {
                chunk.TrySetException(error);
                _ = chunk.Task.ContinueWith(task => _ = task.Exception, TaskContinuationOptions.OnlyOnFaulted);
            }
            throw;
        }
    }

    public Task<BufferedAudioChunk> GetAsync(int index, CancellationToken ct) => _chunks[index].Task.WaitAsync(ct);
    public BufferedAudioChunk? ReadyChunk(int index) => _chunks[index].Task.IsCompletedSuccessfully ? _chunks[index].Task.Result : null;

    public (int Index, double Offset) Locate(double seconds)
    {
        var position = Math.Clamp(seconds, 0, Math.Max(0, BufferedSeconds - .001));
        for (var i = 0; i < ReadyCount; i++)
        {
            var chunk = ReadyChunk(i);
            if (chunk is null) break;
            if (position < chunk.DurationSeconds) return (i, position);
            position -= chunk.DurationSeconds;
        }
        return (0, 0);
    }

    public double StartSeconds(int index) => Enumerable.Range(0, index).Sum(i => ReadyChunk(i)?.DurationSeconds ?? 0);

    public async ValueTask DisposeAsync()
    {
        _cancellation.Cancel();
        try { await Completion; } catch { }
        _cancellation.Dispose();
        try { System.IO.Directory.Delete(DirectoryPath, recursive: true); } catch (IOException) { }
    }
}

internal static class SpeechTextParts
{
    private const int BulgarianPartLimit = 200;
    private const int EnglishStartupTarget = 80;
    private const int EnglishStartupLimit = 160;
    private const int EnglishPartTarget = 240;
    private const int EnglishPartLimit = 320;

    public static List<SpeechTextPart> Split(string text, bool preserveEnglishPhrases = true)
    {
        var parts = new List<SpeechTextPart>();
        for (var offset = 0; offset < text.Length;)
        {
            var first = parts.Count == 0;
            var target = preserveEnglishPhrases ? (first ? EnglishStartupTarget : EnglishPartTarget)
                : Math.Min(BulgarianPartLimit, 40 + parts.Count * 16);
            var limit = preserveEnglishPhrases ? (first ? EnglishStartupLimit : EnglishPartLimit)
                : Math.Min(BulgarianPartLimit, target + 16);
            var end = Math.Min(text.Length, offset + target);
            if (end < text.Length)
            {
                var minimum = offset + target / 2;
                var maximum = Math.Min(text.Length, offset + limit);
                end = maximum == text.Length ? maximum :
                    FindPunctuationBreak(text, minimum, end, maximum) ?? FindWordBreak(text, offset, minimum, end);
                if (char.IsHighSurrogate(text[end - 1])) end--;
            }
            var piece = text[offset..end];
            if (piece.Any(char.IsLetterOrDigit)) parts.Add(new SpeechTextPart(piece, offset));
            offset = end;
        }
        return parts;
    }

    private static int? FindPunctuationBreak(string text, int minimum, int target, int maximum)
    {
        int? best = null;
        var bestPriority = 0;
        for (var index = minimum; index <= maximum; index++)
        {
            var previous = text[index - 1];
            var priority = previous == '\n' ? 2 : 0;
            if (char.IsWhiteSpace(text[index]))
            {
                var punctuation = index - 1;
                while (punctuation > 0 && text[punctuation] is '"' or '”' or '\'' or '’' or ')' or ']') punctuation--;
                priority = Math.Max(priority, text[punctuation] switch
                {
                    '.' or '!' or '?' or '…' => 2,
                    ',' or ';' or ':' or '—' => 1,
                    _ => 0
                });
            }
            if (priority > bestPriority ||
                (priority == bestPriority && best is int previousBest && Math.Abs(index - target) < Math.Abs(previousBest - target)))
            {
                best = index;
                bestPriority = priority;
            }
        }
        return best;
    }

    private static int FindWordBreak(string text, int offset, int minimum, int target)
    {
        var boundary = target;
        while (boundary > minimum && !char.IsWhiteSpace(text[boundary - 1])) boundary--;
        if (boundary == minimum) return target;

        var wordEnd = boundary;
        while (wordEnd > offset && char.IsWhiteSpace(text[wordEnd - 1])) wordEnd--;
        var wordStart = wordEnd;
        while (wordStart > offset && !char.IsWhiteSpace(text[wordStart - 1])) wordStart--;
        var word = text.AsSpan(wordStart, wordEnd - wordStart);
        return wordStart >= minimum && (word.Equals("and", StringComparison.OrdinalIgnoreCase) ||
            word.Equals("or", StringComparison.OrdinalIgnoreCase) || word.Equals("but", StringComparison.OrdinalIgnoreCase))
            ? wordStart : boundary;
    }
}
