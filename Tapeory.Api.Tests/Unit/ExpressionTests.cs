using Tapeory.Api.Rendering;

namespace Tapeory.Api.Tests.Unit;

public class ExpressionTests
{
    private static readonly Dictionary<string, string> Values = new()
    {
        ["n"] = "7", ["side"] = "L", ["big"] = "28", ["low"] = "-3", ["port"] = "07", ["the room"] = "4", ["serial-no"] = "12", ["1"] = "9",
        ["none"] = "", ["long"] = "1234567890123456789", ["id"] = "123456789012345"
    };

    // The web app's expression.test.ts has the same ones.
    [Theory]
    [InlineData("Port {{n}}", "Port 7")]
    [InlineData("{{n:02}}/{{big:03}}", "07/028")]
    [InlineData("{{ n : 02 }}", "07")]
    [InlineData("{{n:}}", "7")]
    [InlineData("{{low:03}}", "-03")]
    [InlineData("{{n/2:.2f}}", "3.50")]
    [InlineData("{{n/3}}", "2.3333333333333")]
    [InlineData("{{side}}{{n:A}}", "LG")]
    [InlineData("{{(n-1)//4+1}}.{{(n-1)%4+1}}", "2.3")]
    [InlineData("{{-n+2*(big-n)}}", "35")]
    [InlineData("{{low//2}} {{low%2}}", "-2 1")]
    [InlineData("{{0.1+0.2}} {{.5*n}}", "0.3 3.5")]
    [InlineData("{{port}} {{port+1}} {{port+24:03}}", "07 8 031")]
    [InlineData("{{the room}} {{the room*2}}", "4 8")]
    [InlineData("{{`serial-no`}} {{`serial-no`+1:03}} {{`1`}} {{1}}", "12 013 9 1")]
    [InlineData("{{none}}{{none+1}}{{none:02}}|", "|")]
    [InlineData("{{long}} {{id+1}}", "1234567890123456789 123456789012346")]
    [InlineData("{n} {{{n}}} {{{{n}}}}", "{n} {7} {{7}}")]
    [InlineData("no names }}", "no names }}")]
    public void FieldText_WorksOutWhatIsInDoubleBraces(string text, string expected)
    {
        Assert.Empty(FieldText.Errors(text, Values));
        Assert.Equal(expected, FieldText.Fill(text, Values));
    }

    [Theory]
    [InlineData("{{n", "The closing }}")]
    [InlineData("{{n}", "The closing }}")]
    [InlineData("{{a{n}b}}", "The closing }}")]
    [InlineData("{{}}", "This can't be worked out")]
    [InlineData("{{n+}}", "This can't be worked out")]
    [InlineData("{{2 n}}", "This can't be worked out")]
    [InlineData("{{(n}}", "This can't be worked out")]
    [InlineData("{{n!}}", "This can't be worked out")]
    [InlineData("{{n.x}}", "This can't be worked out")]
    [InlineData("{{:02}}", "This can't be worked out")]
    [InlineData("{{` `}}", "This can't be worked out")]
    [InlineData("{{n+1=5}}", "A default is only possible")]
    [InlineData("{{n:q}}", "Unknown format \"q\"")]
    [InlineData("{{n:.1}}", "Unknown format \".1\"")]
    [InlineData("{{n:B 204}}", "Unknown format \"B 204\"")]
    [InlineData("{{side+1}}", "\"L\" is not a number")]
    [InlineData("{{side:02}}", "\"L\" is not a number")]
    [InlineData("{{long:020}}", "\"1234567890123456789\" is not a number")]
    [InlineData("{{id*10}}", "is not a number")]
    [InlineData("{{12345678901234567}}", "is not a number")]
    [InlineData("{{n/0}}", "Division by zero")]
    [InlineData("{{n-7:A}}", "Only whole numbers from 1")]
    public void FieldText_SaysWhatIsWrong(string text, string message)
    {
        Assert.Contains(message, Assert.Single(FieldText.Errors(text, Values)));
        Assert.StartsWith("{{", FieldText.Fill(text, Values));
    }

    [Theory]
    [InlineData("(", ")")]
    [InlineData("-", "")]
    public void FieldText_RefusesEndlessNesting(string before, string after)
    {
        var text = "{{" + string.Concat(Enumerable.Repeat(before, 100_000)) + "n" + string.Concat(Enumerable.Repeat(after, 100_000)) + "}}";
        Assert.Single(FieldText.Errors(text, Values));
    }

    [Fact]
    public void FieldText_UsesADefaultForAFieldEverywhereInTheText()
    {
        const string text = "{{port+1}} {{port=12}} {{port:03=5}} {{ room = B: 204 }}{{empty=}}{{other}}";

        Assert.Equal(["port", "room", "empty", "other"], FieldText.NamesIn(text));
        Assert.Equal("13 12 012 B: 204", FieldText.Fill(text, new Dictionary<string, string> { ["port"] = "" }));
        Assert.Equal("4 3 003 B: 204", FieldText.Fill(text, new Dictionary<string, string> { ["port"] = "3" }));
    }
}
