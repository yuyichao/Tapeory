using System.Text.RegularExpressions;

namespace Tapeory.Api.Rendering;

/// <summary>A text with fields in double braces: "Port {{port}}", also in a calculation, with a number
/// format or with a default: "{{port+24:02}}", "{{port=12}}". See <see cref="Expression"/>. Mirrors the web
/// app's fieldText.ts, so that the editor shows what will print — keep the two in sync.</summary>
public static partial class FieldText
{
    [GeneratedRegex(@"\{\{(?!\{)([^{}]*)(\}\})?")]
    private static partial Regex Placeholder();

    /// <summary>The names in a text, each once, in their order.</summary>
    public static List<string> NamesIn(string text) => [.. Expressions(text).SelectMany(expression => expression.Names).Distinct()];

    /// <summary>Works out what is in double braces. What can't be stays as it is, for everyone to see;
    /// <see cref="Errors"/> has the reasons.</summary>
    public static string Fill(string text, IReadOnlyDictionary<string, string> fieldValues) => Fill(text, fieldValues, null);

    /// <summary>Why a text can't be printed with these values.</summary>
    public static List<string> Errors(string text, IReadOnlyDictionary<string, string> fieldValues)
    {
        var errors = new List<string>();
        Fill(text, fieldValues, errors);
        return errors;
    }

    /// <summary>Why the label can't be printed with these values: one message for each thing in double braces.</summary>
    public static List<string> Errors(RenderableDocument document, IReadOnlyDictionary<string, string> fieldValues) =>
    [
        .. document.Objects.OfType<RenderableDynamicField>()
            .Where(field => !field.Hidden && field.Template is not null)
            .SelectMany(field => Errors(field.Template!, fieldValues))
            .Distinct()
    ];

    /// <summary>A field without a value has the first default that is given for it in the text, and prints
    /// nothing if there is none either.</summary>
    private static string Fill(string text, IReadOnlyDictionary<string, string> fieldValues, List<string>? errors)
    {
        var defaults = new Dictionary<string, string>();
        foreach (var expression in Expressions(text))
        {
            if (expression.Default is not null) defaults.TryAdd(expression.Names[0], expression.Default);
        }

        return Placeholder().Replace(text, match =>
        {
            try
            {
                return Parse(match).Print(name =>
                    fieldValues.TryGetValue(name, out var value) && value.Length > 0 ? value : defaults.GetValueOrDefault(name, ""));
            }
            catch (ExpressionException e)
            {
                errors?.Add($"{match.Value}: {e.Message}");
                return match.Value;
            }
        });
    }

    private static Expression Parse(Match match) =>
        match.Groups[2].Success ? new Expression(match.Groups[1].Value) : throw new ExpressionException("The closing }} is missing.");

    private static IEnumerable<Expression> Expressions(string text)
    {
        foreach (Match match in Placeholder().Matches(text))
        {
            Expression expression;
            try
            {
                expression = Parse(match);
            }
            catch (ExpressionException)
            {
                continue;
            }

            yield return expression;
        }
    }
}
