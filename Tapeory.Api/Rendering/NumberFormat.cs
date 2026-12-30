using System.Globalization;
using System.Text.RegularExpressions;

namespace Tapeory.Api.Rendering;

/// <summary>How to write a number: a format as in Python's f-strings (02, .1f, 04X), and letters (A).
/// Mirrors the web app's numberFormat.ts — keep the two in sync.</summary>
public sealed partial record NumberFormat(bool Zeros, int Width, int? Decimals, string Type)
{
    private const int MaxWidth = 50;

    [GeneratedRegex(@"^(0+$|0?)([0-9]{0,9})(?:\.([0-9])f|([dAaXx]))?$")]
    private static partial Regex Spec();

    /// <summary>Null if it isn't a format.</summary>
    public static NumberFormat? Parse(string spec)
    {
        if (Spec().Match(spec) is not { Success: true } match) return null;

        var zeros = match.Groups[1].Value;
        var digits = match.Groups[2].Value;
        var width = digits.Length > 0 ? int.Parse(digits, CultureInfo.InvariantCulture) : zeros.Length;
        if (width > MaxWidth) return null;

        int? decimals = match.Groups[3].Success ? int.Parse(match.Groups[3].Value, CultureInfo.InvariantCulture) : null;
        return new NumberFormat(zeros.Length > 0, width, decimals, match.Groups[4].Value);
    }

    /// <summary>Null for a number that can't be letters.</summary>
    public string? Format(decimal value)
    {
        var size = Math.Abs(value);
        string text;
        switch (Type)
        {
            case "A" or "a":
                if (value < 1 || value != decimal.Truncate(value)) return null;
                text = Letters((long)value);
                if (Type == "a") text = text.ToLowerInvariant();
                break;
            case "X" or "x":
                text = ((long)size).ToString(Type, CultureInfo.InvariantCulture);
                break;
            default:
                text = Decimals is { } decimals
                    ? decimal.Round(size, decimals, MidpointRounding.AwayFromZero).ToString($"F{decimals}", CultureInfo.InvariantCulture)
                    : size.ToString("0.############################", CultureInfo.InvariantCulture);
                break;
        }

        var sign = value < 0 ? "-" : "";
        return Zeros ? sign + text.PadLeft(Math.Max(Width - sign.Length, 0), '0') : (sign + text).PadLeft(Width);
    }

    /// <summary>1 → A, 26 → Z, 27 → AA.</summary>
    private static string Letters(long value)
    {
        var result = "";
        for (var n = value; n > 0; n = (n - 1) / 26) result = (char)('A' + (n - 1) % 26) + result;
        return result;
    }
}
