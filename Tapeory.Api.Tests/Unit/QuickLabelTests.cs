using SkiaSharp;
using Tapeory.Api.PrintJobs;
using Tapeory.Api.Printing;
using Tapeory.Api.Rendering;

namespace Tapeory.Api.Tests.Unit;

public sealed class QuickLabelTests
{
    private static QuickLabelRequest Request(string? text, decimal height = 12, string? media = "tze-12") =>
        new(text, height, media, FontFamily: "Inter");

    private static QuickLabelLayout LayOut(QuickLabelRequest request, string? model = "PT-P750W")
    {
        var (layout, error) = QuickLabel.LayOut(request, model is null ? null : BrotherCatalog.Find(model));
        Assert.Null(error);
        return layout!;
    }

    private static string Error(QuickLabelRequest request) =>
        QuickLabel.LayOut(request, BrotherCatalog.Find("PT-P750W")).Error!;

    /// <summary>The printed part of the label in mm: what a print of it leaves blank on each side.</summary>
    private static (float Left, float Top, float Right, float Bottom) Margins(QuickLabelLayout layout)
    {
        const float dpi = 360;
        using var bitmap = new LabelRenderer().RenderBitmap(
            LabelDocumentParser.Parse(layout.EditorJson), layout.FieldValues, _ => null, dpi, dpi);
        var (left, top, right, bottom) = (bitmap.Width, bitmap.Height, -1, -1);

        for (var y = 0; y < bitmap.Height; y++)
        {
            for (var x = 0; x < bitmap.Width; x++)
            {
                if (bitmap.GetPixel(x, y).Red < 128)
                {
                    (left, top, right, bottom) = (Math.Min(left, x), Math.Min(top, y), Math.Max(right, x), Math.Max(bottom, y));
                }
            }
        }

        Assert.True(right >= 0, "The label is blank.");
        const float mm = 25.4f / dpi;
        return (left * mm, top * mm, (bitmap.Width - 1 - right) * mm, (bitmap.Height - 1 - bottom) * mm);
    }

    [Theory]
    [InlineData(6, "PT-P750W")]
    [InlineData(12, "PT-P750W")]
    [InlineData(24, "PT-P750W")]
    [InlineData(24, "PT-P950NW")]
    [InlineData(36, "PT-P950NW")]
    [InlineData(24, null)]
    public void TheTextFillsThePartOfTheTapeThatPrints(int tape, string? model)
    {
        var layout = LayOut(Request("Ågy", tape, $"tze-{tape}"), model);
        var margins = Margins(layout);
        var printable = model switch
        {
            "PT-P950NW" => tape == 36 ? 32.0f : 22.6f,
            _ => tape switch { 6 => 4.5f, 12 => 9.9f, _ => 18.1f }
        };
        var blank = (tape - printable) / 2;

        Assert.True(margins.Top >= blank - 0.15f, $"{margins.Top} mm at the top, but {blank} mm don't print");
        Assert.True(margins.Bottom >= blank - 0.15f, $"{margins.Bottom} mm at the bottom, but {blank} mm don't print");
        Assert.True(tape - margins.Top - margins.Bottom > printable * 0.7f, "The text could be larger.");
    }

    [Fact]
    public void TheLabelIsAsLongAsTheText()
    {
        var shortLabel = LayOut(Request("Port 1"));
        var longLabel = LayOut(Request("Port 1 to the switch in rack 12"));
        var margins = Margins(longLabel);

        Assert.True(longLabel.WidthMm > 3 * shortLabel.WidthMm);
        Assert.Equal(longLabel.FontSize, shortLabel.FontSize);
        Assert.InRange(margins.Left, 0.5f, 2.5f);
        Assert.InRange(margins.Right, 0.5f, 2.5f);
    }

    [Fact]
    public void TwoLinesShareTheHeight()
    {
        var one = LayOut(Request("Pump"));
        var two = LayOut(Request("Pump\r\nLaser"));

        Assert.InRange(two.FontSize, one.FontSize / 2 - 0.1m, one.FontSize / 2 + 0.1m);
        Assert.Equal("Pump\nLaser", two.FieldValues["text"]);
    }

    [Fact]
    public void AFixedLengthShrinksTheText_AndAFontSizeIsKeptIfItFits()
    {
        var natural = LayOut(Request("Coolant supply"));
        var squeezed = LayOut(Request("Coolant supply") with { WidthMm = 30 });
        var roomy = LayOut(Request("Coolant supply") with { WidthMm = 200 });
        var small = LayOut(Request("Coolant supply") with { FontSize = 10 });
        var tooLarge = LayOut(Request("Coolant supply") with { FontSize = 72 });

        Assert.Equal(30, squeezed.WidthMm);
        Assert.True(squeezed.FontSize < natural.FontSize);
        Assert.InRange(Margins(squeezed).Left, 0.5f, 3f);
        Assert.Equal((200m, natural.FontSize), (roomy.WidthMm, roomy.FontSize));
        Assert.Equal(10, small.FontSize);
        Assert.True(small.WidthMm < natural.WidthMm);
        Assert.Equal(natural.FontSize, tooLarge.FontSize);
    }

    [Fact]
    public void AShortTextGetsALabelThePrinterCanCut()
    {
        Assert.Equal(5, LayOut(Request("i", 3.5m, "tze-3.5")).WidthMm);
        Assert.Equal(13, LayOut(Request("i", 12, "DK-22214"), "QL-820NWB").WidthMm);
    }

    [Fact]
    public void ThePrinterTakesItForTheTapeOrRollItIsFor()
    {
        // 29 mm high and about 90 mm long, like the die-cut DK-11201.
        var layout = LayOut(Request("Rack 7", 29, "DK-22210") with { WidthMm = 90 }, "QL-820NWB");
        var document = LabelDocumentParser.Parse(layout.EditorJson);
        var (media, _) = BrotherCatalog.MediaForLabel(BrotherCatalog.Find("QL-820NWB"), document.WidthMm, document.HeightMm, document.Media);

        Assert.Equal("dk-29", media.Id);
    }

    [Fact]
    public void WhatCantBePrintedIsRefused()
    {
        Assert.Contains("Enter a text", Error(Request(null)));
        Assert.Contains("Enter a text", Error(Request(" \n ")));
        Assert.Contains("characters or fewer", Error(Request(new string('x', 2001))));
        Assert.Contains("tape width", Error(Request("x", 0)));
        Assert.Contains("between 5 and 1000 mm", Error(Request("x") with { WidthMm = 2 }));
        Assert.Contains("between 5 and 1000 mm", Error(Request("x") with { WidthMm = 1001 }));
        Assert.Contains("font size", Error(Request("x") with { FontSize = 0 }));
        Assert.Contains("doesn't fit", Error(Request(string.Join('\n', Enumerable.Repeat("x", 200)))));
        Assert.Contains("at most 1000 mm", Error(Request(new string('x', 500))));
    }

    [Fact]
    public void CharactersWithoutAFontAreNamed()
    {
        Assert.Equal("", LayOut(Request("Ω 50\nµm")).MissingCharacters);
        Assert.Equal("\uE123", LayOut(Request("A\uE123")).MissingCharacters);
    }

    [Fact]
    public void SeveralTextsShareOneLayout_ThatSuitsTheLongestAndTheOneWithMostLines()
    {
        var model = BrotherCatalog.Find("PT-P750W");
        string?[] texts = ["1", "Cooling water return", " ", null, "a\nb"];
        var (all, error) = QuickLabel.LayOut(Request(null), model, texts);
        var longest = LayOut(Request("Cooling water return\nb"));

        Assert.Null(error);
        Assert.Equal(longest.WidthMm, all!.WidthMm);
        Assert.Equal(longest.FontSize, all.FontSize);
        Assert.Equal("Enter a text to print.", QuickLabel.LayOut(Request("x"), model, [" ", null]).Error);
        Assert.Contains("At most", QuickLabel.LayOut(Request("x"), model, new string[QuickLabel.MaxTexts + 1]).Error);
    }

    [Fact]
    public void CharactersNoFontHas_AreFoundInEveryText()
    {
        var (layout, _) = QuickLabel.LayOut(Request(null), null, ["fine", "\uE9C2 x", "\uE9C2\uE9E7"]);

        Assert.Equal("\uE9C2\uE9E7", layout!.MissingCharacters);
    }
}
