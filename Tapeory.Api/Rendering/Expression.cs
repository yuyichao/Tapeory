using System.Globalization;
using System.Text.RegularExpressions;

namespace Tapeory.Api.Rendering;

/// <summary>What is wrong with an expression, for the one who wrote it.</summary>
public sealed class ExpressionException(string message) : Exception(message);

/// <summary>What is in double braces: an expression with + - * / // % and parentheses (// and % round down,
/// as in Python), a number format after a colon, and a default after an equals sign. Mirrors the web app's
/// expression.ts — keep the two in sync.</summary>
public sealed partial class Expression
{
    /// <summary>More digits than this can't be calculated with exactly.</summary>
    private const double TooLarge = 1e15;

    private const int MaxDepth = 50;

    private delegate object Calculation(Func<string, string> valueOf);

    private readonly string _source;
    private readonly List<(char Kind, string Text)> _tokens = [];
    private readonly Calculation _calculation;
    private readonly NumberFormat? _format;
    private int _position;
    private int _depth;

    /// <summary>The names in it, each once, in their order.</summary>
    public IReadOnlyList<string> Names { get; }

    /// <summary>What to print without a value; only with a single name.</summary>
    public string? Default { get; }

    [GeneratedRegex(@"\G\s*(?:([0-9]+(?:\.[0-9]+)?|\.[0-9]+)|([\p{L}_][\p{L}\p{N}_]*(?: [\p{L}\p{N}_]+)*)|`([^`{}]+)`|(//|[-+*/%()]))")]
    private static partial Regex Token();

    [GeneratedRegex(@"^\s*(?::([^=]*))?(?:=(.*))?\z", RegexOptions.Singleline)]
    private static partial Regex Rest();

    [GeneratedRegex(@"^\s*-?(?:[0-9]{1,15}(?:\.[0-9]+)?|\.[0-9]+)\s*\z")]
    private static partial Regex Number();

    /// <param name="source">What is between the braces.</param>
    /// <exception cref="ExpressionException">It isn't an expression.</exception>
    public Expression(string source)
    {
        _source = source.Trim();
        var names = new List<string>();
        var end = 0;

        for (var match = Token().Match(source); match.Success; match = Token().Match(source, end))
        {
            end = match.Index + match.Length;

            if (match.Groups[1].Success)
            {
                _tokens.Add(('1', match.Groups[1].Value));
            }
            else if (match.Groups[4].Success)
            {
                _tokens.Add(('+', match.Groups[4].Value));
            }
            else
            {
                var name = (match.Groups[2].Success ? match.Groups[2] : match.Groups[3]).Value.Trim();
                if (name.Length == 0) throw Syntax();
                names.Add(name);
                _tokens.Add(('n', name));
            }
        }

        var rest = Rest().Match(source[end..]);
        if (!rest.Success || _tokens.Count == 0) throw Syntax();

        _calculation = Sum();
        if (_position < _tokens.Count) throw Syntax();

        var format = rest.Groups[1].Value.Trim();
        if (format.Length > 0)
        {
            _format = NumberFormat.Parse(format)
                ?? throw new ExpressionException($"Unknown format \"{format}\". Use for example 02, .1f, A or X.");
        }

        Names = [.. names.Distinct()];
        if (rest.Groups[2].Success)
        {
            Default = _tokens is [('n', _)]
                ? rest.Groups[2].Value.Trim()
                : throw new ExpressionException("A default is only possible for a field alone, not here.");
        }
    }

    /// <summary>What it prints: nothing if one of its names has no value.</summary>
    /// <exception cref="ExpressionException">It can't be worked out with these values.</exception>
    public string Print(Func<string, string> valueOf)
    {
        if (Names.Any(name => valueOf(name).Length == 0)) return "";

        var value = _calculation(valueOf);
        if (_format is null && value is string text) return text;

        // By its digits: a conversion takes over the binary rounding.
        var number = decimal.Parse(ToNumber(value).ToString("R", CultureInfo.InvariantCulture), NumberStyles.Float, CultureInfo.InvariantCulture);
        return (_format ?? new NumberFormat(false, 0, null, "")).Format(number)
            ?? throw new ExpressionException($"Only whole numbers from 1 can be letters, not {number.ToString(CultureInfo.InvariantCulture)}.");
    }

    private ExpressionException Syntax() => new($"This can't be worked out: {_source}");

    private static double ToNumber(object value)
    {
        var number = value is double calculated ? calculated
            : Number().IsMatch((string)value) ? double.Parse((string)value, CultureInfo.InvariantCulture)
            : double.NaN;
        return Math.Abs(number) < TooLarge
            ? number
            : throw new ExpressionException(
                $"\"{(value is double d ? d.ToString(CultureInfo.InvariantCulture) : value)}\" is not a number of up to 15 digits, so it can't be formatted or calculated with.");
    }

    /// <summary>Hides binary rounding: 0.1 + 0.2 is 0.3 on a label.</summary>
    private static double Tidy(double value) =>
        double.IsInteger(value) || !double.IsFinite(value)
            ? value
            : double.Parse(value.ToString("G14", CultureInfo.InvariantCulture), CultureInfo.InvariantCulture);

    private string? Next(params ReadOnlySpan<string> operators)
    {
        if (_position >= _tokens.Count || _tokens[_position] is not ('+', var text) || !operators.Contains(text)) return null;
        _position++;
        return text;
    }

    private Calculation Operand()
    {
        if (++_depth > MaxDepth) throw Syntax();

        Calculation result;
        if (Next("-", "+") is { } sign)
        {
            var value = Operand();
            result = valueOf => sign == "-" ? -ToNumber(value(valueOf)) : ToNumber(value(valueOf));
        }
        else if (Next("(") is not null)
        {
            result = Sum();
            if (Next(")") is null) throw Syntax();
        }
        else
        {
            if (_position >= _tokens.Count || _tokens[_position] is ('+', _)) throw Syntax();
            var (kind, text) = _tokens[_position++];
            result = kind == '1' ? _ => double.Parse(text, CultureInfo.InvariantCulture) : valueOf => valueOf(text);
        }

        _depth--;
        return result;
    }

    private Calculation Product() => Chain(Operand, ["*", "/", "//", "%"], (operation, a, b) =>
    {
        if (operation == "*") return a * b;
        if (b == 0) throw new ExpressionException($"Division by zero: {_source}");
        return operation switch
        {
            "/" => a / b,
            "//" => Math.Floor(Tidy(a / b)),
            _ => a - b * Math.Floor(Tidy(a / b))
        };
    });

    private Calculation Sum() => Chain(Product, ["+", "-"], (operation, a, b) => operation == "+" ? a + b : a - b);

    private Calculation Chain(Func<Calculation> part, string[] operators, Func<string, double, double, double> apply)
    {
        var first = part();
        var others = new List<(string Operation, Calculation Value)>();
        while (Next(operators) is { } operation) others.Add((operation, part()));
        if (others.Count == 0) return first;

        return valueOf => others.Aggregate(
            ToNumber(first(valueOf)),
            (left, other) => ToNumber(Tidy(apply(other.Operation, left, ToNumber(other.Value(valueOf))))));
    }
}
