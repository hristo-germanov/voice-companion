using System.Text;

namespace ChatGPTVoiceCompanion.Services;

internal static class LocalSpeechLanguage
{
    public static bool UsesBulgarian(string text, string? language) => language?.Trim().ToLowerInvariant() switch
    {
        "en" => false,
        "bg" => true,
        _ => HasMostlyBulgarianLetters(text)
    };

    private static bool HasMostlyBulgarianLetters(string text)
    {
        var bulgarianLetters = 0;
        var otherLetters = 0;
        foreach (var character in text.EnumerateRunes())
        {
            var letter = Rune.ToLowerInvariant(character).Value;
            if (letter is (>= 'а' and <= 'я' and not 'ы' and not 'э') or 'ѝ')
                bulgarianLetters++;
            else if (Rune.IsLetter(character))
                otherLetters++;
        }
        return bulgarianLetters > otherLetters;
    }
}
