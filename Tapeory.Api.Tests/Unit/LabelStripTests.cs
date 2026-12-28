using SkiaSharp;
using Tapeory.Api.Data.Entities;
using Tapeory.Api.Printing;
using Tapeory.Api.PrintJobs;
using Tapeory.Api.Rendering;

namespace Tapeory.Api.Tests.Unit;

public sealed class LabelStripTests
{
    private static readonly TemplateField[] Fields = [new() { Name = "name", DefaultValue = "?" }];

    private static LabelStrip Strip(int count, decimal pitchMm, decimal startMm = 0, decimal endMm = 0) =>
        new(pitchMm, startMm, endMm, [.. Enumerable.Range(1, count).Select(i => new Dictionary<string, string> { ["name"] = $"{i}" })]);

    /// <summary>A label with a 0.3 mm line at its left edge.</summary>
    private static RenderableDocument Marked(decimal widthMm) =>
        new(widthMm, 12, [new RenderableRect(0, 0, 0, false, false, 0.3m, 12, "#000000", "#000000", 0, 0)]);

    [Theory]
    [InlineData(180, 180)]
    [InlineData(360, 180)] // the PT-P750W's high quality: twice as dense along the tape
    public void EveryLabel_IsWithinADotOfItsPlace_AlsoAtTheEndOfTheStrip(int horizontalDpi, int verticalDpi)
    {
        // 17.3 mm is 122.6 dots at 180 dpi: rounding every label would be 20 dots off at the end.
        const decimal pitch = 17.3m;
        var strip = Strip(50, pitch, startMm: 3);
        var document = strip.Compose(Marked(10), Fields);

        Assert.Equal(3 + 49 * pitch + 10, document.WidthMm);

        var (bitmap, _) = BrotherLabelRaster.Render(
            new LabelRenderer(), document, new Dictionary<string, string>(), _ => null,
            BrotherCatalog.Find("PT-P750W"), new PrintResolution(PrintQuality.Standard, horizontalDpi, verticalDpi));

        using (bitmap)
        {
            var starts = Enumerable.Range(0, bitmap.Width)
                .Where(x => IsDark(bitmap, x) && (x == 0 || !IsDark(bitmap, x - 1)))
                .ToList();

            Assert.Equal(50, starts.Count);
            Assert.All(starts, (x, index) =>
                Assert.InRange(x - (3 + index * (double)pitch) / 25.4 * horizontalDpi, -1, 1));
        }

        static bool IsDark(SKBitmap bitmap, int x) => bitmap.GetPixel(x, bitmap.Height / 2).Red < 128;
    }

    [Theory]
    [InlineData(180, 180)]
    [InlineData(360, 180)]
    public void EqualLabels_ComeOutEqual_WhereverTheyAreOnTheStrip(int horizontalDpi, int verticalDpi)
    {
        // Thin lines and barcode bars are a few dots wide, so labels that start between two dots
        // would lose some of them.
        var label = new RenderableDocument(34, 12,
        [
            new RenderableLine(0, 0, 0, false, false, [0, 0, 0, 12], "#000000", 0.1m),
            new RenderableBarcode(1, 1.5m, 0, false, false, 9, 9, "qr", "10.0.0.11", "", false, "#000000")
        ]);
        var document = Strip(10, 36.25m, startMm: 3).Compose(label, Fields);

        var (bitmap, _) = BrotherLabelRaster.Render(
            new LabelRenderer(), document, new Dictionary<string, string>(), _ => null,
            BrotherCatalog.Find("PT-P750W"), new PrintResolution(PrintQuality.Standard, horizontalDpi, verticalDpi));

        using (bitmap)
        {
            var labels = Enumerable.Range(0, 10).Select(index =>
            {
                var start = (int)Math.Round((3 + index * 36.25) / 25.4 * horizontalDpi);
                return string.Concat(
                    from x in Enumerable.Range(start - 1, 11 * horizontalDpi / 25)
                    from y in Enumerable.Range(0, bitmap.Height)
                    select bitmap.GetPixel(x, y).Red < 128 ? '1' : '0');
            }).ToList();

            Assert.Contains('1', labels[0]);
            Assert.All(labels, dots => Assert.True(dots == labels[0]));
        }
    }

    [Fact]
    public void EachLabel_HasItsOwnValues_AndIsCutOffAtItsEdge()
    {
        var label = new RenderableDocument(10, 12,
        [
            new RenderableRect(8, 0, 0, false, false, 10, 12, "#000000", "#000000", 0, 0)
        ]);

        var document = Strip(2, 20).Compose(label, Fields);

        Assert.Equal(["1", "2"], document.Objects.Cast<RenderableLabel>().Select(part => part.FieldValues["name"]));
        using var bitmap = new LabelRenderer().RenderBitmap(document, new Dictionary<string, string>(), _ => null, 254, 254);
        Assert.True(bitmap.GetPixel(90, 60).Red < 10);
        Assert.True(bitmap.GetPixel(110, 60).Red > 250);
    }

    [Fact]
    public void AStrip_SurvivesBeingStoredInAnItem()
    {
        var stored = Strip(2, 12.7m, 1, 2).ToFieldValues();

        var read = LabelStrip.FromItemJson(System.Text.Json.JsonSerializer.Serialize(stored))!;

        Assert.Equal((12.7m, 1m, 2m), (read.PitchMm, read.StartMm, read.EndMm));
        Assert.Equal(["1", "2"], read.Rows!.Select(row => row["name"]));
        Assert.Null(LabelStrip.FromItemJson("""{"name":"$strip"}"""));
    }

    [Fact]
    public void AStrip_ThatCantBePrinted_SaysWhy()
    {
        Assert.Null(Strip(10, 99, startMm: 9).Problem(100));
        Assert.Contains("1000 mm", Strip(10, 99, startMm: 10).Problem(100));
        Assert.Contains("1000 mm", Strip(2, decimal.MaxValue).Problem(10));
        Assert.Contains("greater than zero", Strip(2, 0).Problem(10));
        Assert.Contains("negative", Strip(2, 10, startMm: -1).Problem(10));
        Assert.Contains("at least one", Strip(0, 10).Problem(10));
        Assert.Contains("at most 1000 labels", Strip(1001, 0.1m).Problem(10));

        var ql = BrotherCatalog.Find("QL-820NWB");
        Assert.Contains("continuous", Strip(3, 62).MediaProblem(ql, 62, 29, "DK-11209"));
        Assert.Null(Strip(3, 62).MediaProblem(ql, 62, 29, "DK-22210"));
        Assert.Null(Strip(3, 20).MediaProblem(BrotherCatalog.Find("PT-P750W"), 20, 12, null));
    }
}
