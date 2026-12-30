using System.Text.RegularExpressions;

namespace Tapeory.Api.Rendering;

/// <summary>A text with the names of fields in double braces, "Port {{port}}", or "{{port:12}}" with a
/// default. Mirrors the web app's
/// fieldText.ts, so that the editor shows what will print — keep the two in sync.</summary>
public static partial class FieldText
{
    [GeneratedRegex(@"\{\{\s*([^{}\s:](?:[^{}:]*[^{}\s:])?)\s*(?::([^{}]*))?\}\}")]
    private static partial Regex Placeholder();

    /// <summary>The names in a text, each once, in their order.</summary>
    public static List<string> NamesIn(string text) =>
        [.. Placeholder().Matches(text).Select(match => match.Groups[1].Value).Distinct()];

    /// <summary>Puts the values in the places of their names, the default for a field
    /// without one, and nothing if there is none either.</summary>
    public static string Fill(string text, IReadOnlyDictionary<string, string> fieldValues) =>
        Placeholder().Replace(text, match =>
            fieldValues.TryGetValue(match.Groups[1].Value, out var value) && value.Length > 0 ? value : match.Groups[2].Value.Trim());
}
