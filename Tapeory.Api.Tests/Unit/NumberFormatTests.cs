using System.Globalization;
using Tapeory.Api.Rendering;

namespace Tapeory.Api.Tests.Unit;

public class NumberFormatTests
{
    // The web app's numberFormat.test.ts has the same ones.
    [Theory]
    [InlineData("7", "02", "07")]
    [InlineData("7", "03d", "007")]
    [InlineData("7", "3", "  7")]
    [InlineData("-3", "03", "-03")]
    [InlineData("3.14159", ".2f", "3.14")]
    [InlineData("0.125", ".2f", "0.13")]
    [InlineData("1.005", ".2f", "1.01")]
    [InlineData("2.5", "03", "2.5")]
    [InlineData("0.0000001", ".2f", "0.00")]
    [InlineData("7", "05.1f", "007.0")]
    [InlineData("28", "04X", "001C")]
    [InlineData("28", "x", "1c")]
    [InlineData("28", "A", "AB")]
    [InlineData("28", "a", "ab")]
    [InlineData("0", "A", null)]
    [InlineData("1.5", "A", null)]
    public void Format_WritesANumber(string value, string spec, string? expected) =>
        Assert.Equal(expected, NumberFormat.Parse(spec)!.Format(decimal.Parse(value, CultureInfo.InvariantCulture)));

    [Theory]
    [InlineData("q")]
    [InlineData(".1")]
    [InlineData("099")]
    [InlineData("0 2")]
    [InlineData("2 rooms")]
    public void Parse_RefusesOtherFormats(string spec) => Assert.Null(NumberFormat.Parse(spec));
}
