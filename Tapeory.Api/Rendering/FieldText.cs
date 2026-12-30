using System.Globalization;
using System.Text.RegularExpressions;

namespace Tapeory.Api.Rendering;

/// <summary>A text with the names of fields in double braces, "Port {{port}}", where "{{port:02}}"
/// gives a number format, "{{port=12}}" a default, and "{{port:02=12}}" both. Mirrors the web app's
/// fieldText.ts, so that the editor shows what will print — keep the two in sync.</summary>
public static partial class FieldText
{
    [GeneratedRegex(@"\{\{\s*([^{}\s:=](?:[^{}:=]*[^{}\s:=])?)\s*(?::\s*([^{}=]*?)\s*)?(?:=([^{}]*))?\}\}")]
    private static partial Regex Placeholder();

    /// <summary>Not one with more digits than a number here can hold: that is printed as it is.</summary>
    [GeneratedRegex(@"^\s*-?[0-9]{1,15}(\.[0-9]+)?\s*$")]
    private static partial Regex Number();

    /// <summary>The names in a text, each once, in their order.</summary>
    public static List<string> NamesIn(string text) =>
        [.. Placeholder().Matches(text).Where(IsField).Select(match => match.Groups[1].Value).Distinct()];

    /// <summary>Puts the values in the places of their names, the default for a field
    /// without one, and nothing if there is none either.</summary>
    public static string Fill(string text, IReadOnlyDictionary<string, string> fieldValues) =>
        Placeholder().Replace(text, match =>
            !IsField(match) ? match.Value : Formatted(
                fieldValues.TryGetValue(match.Groups[1].Value, out var value) && value.Length > 0 ? value : match.Groups[3].Value.Trim(),
                match.Groups[2].Value));

    /// <summary>Not with an unknown format: the text stays as it is, for everyone to see.</summary>
    private static bool IsField(Match match) => NumberFormat.Parse(match.Groups[2].Value) is not null;

    /// <summary>A format is for numbers; anything else is printed as it is.</summary>
    private static string Formatted(string value, string format) =>
        format.Length > 0 && Number().IsMatch(value)
            ? NumberFormat.Parse(format)?.Format(decimal.Parse(value, CultureInfo.InvariantCulture)) ?? value
            : value;
}
