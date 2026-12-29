using SkiaSharp;
using Tapeory.Api.Barcodes;
using Tapeory.Api.Data.Entities;
using Tapeory.Api.Printing;
using Tapeory.Api.Rendering;

namespace Tapeory.Api.Tests.Unit;

public sealed class BrotherLabelRasterTests
{
    private static SKBitmap Render(RenderableDocument document, string model, PrintQuality quality, decimal percent) =>
        BrotherLabelRaster.Render(
            new LabelRenderer(), document, new Dictionary<string, string>(), _ => null,
            BrotherCatalog.Find(model), PrinterCapabilities.Resolve(model, quality), percent).Bitmap;

    private static RenderableRect Line(decimal x, decimal y, decimal width, decimal height) =>
        new(x, y, 0, false, false, width, height, "#000000", "#000000", 0, 0);

    private static bool IsDark(SKBitmap bitmap, int x, int y) => bitmap.GetPixel(x, y).Red < 128;

    [Theory]
    [InlineData("PT-P750W", PrintQuality.Standard, 180)]
    [InlineData("PT-P750W", PrintQuality.High, 360)]
    [InlineData("PT-P950NW", PrintQuality.Standard, 360)]
    public void ALengthCorrection_MovesTheMarksApart_AlongTheTapeOnly(string model, PrintQuality quality, int dpi)
    {
        // Two marks 80 mm apart, the second one across half of the tape.
        var document = new RenderableDocument(90, 12, [Line(5, 0, 1, 12), Line(85, 6, 1, 6)]);

        int DistanceAt(decimal percent)
        {
            using var bitmap = Render(document, model, quality, percent);
            var starts = Enumerable.Range(1, bitmap.Width - 1)
                .Where(x => IsDark(bitmap, x, bitmap.Height * 3 / 4) && !IsDark(bitmap, x - 1, bitmap.Height * 3 / 4))
                .ToList();
            Assert.Equal(2, starts.Count);
            return starts[1] - starts[0];
        }

        var exact = 80 / 25.4 * dpi;
        Assert.InRange(DistanceAt(0), exact - 1, exact + 1);
        Assert.InRange(DistanceAt(1.01m), exact * 1.0101 - 1, exact * 1.0101 + 1);
        Assert.InRange(DistanceAt(-2m), exact * 0.98 - 1, exact * 0.98 + 1);

        using var plain = Render(document, model, quality, 0);
        using var corrected = Render(document, model, quality, 1.01m);
        Assert.Equal(plain.Height, corrected.Height);
    }

    [Fact]
    public void ALengthCorrection_FollowsTheFeed_OnALabelDesignedAcrossTheRoll()
    {
        var document = new RenderableDocument(62, 29, [Line(1, 1, 10, 10)]);
        using var plain = Render(document with { WidthMm = 29, HeightMm = 62 }, "QL-820NWB", PrintQuality.Standard, 0);
        using var turned = Render(document, "QL-820NWB", PrintQuality.Standard, 5);
        using var turnedPlain = Render(document, "QL-820NWB", PrintQuality.Standard, 0);

        // Whichever way round the template is, the corrected side is the one along the roll.
        Assert.Equal(plain.Height, turnedPlain.Height);
        Assert.Equal(turnedPlain.Height, turned.Height);
        Assert.InRange(turned.Width, turnedPlain.Width * 1.05 - 1, turnedPlain.Width * 1.05 + 1);
    }

    [Theory]
    [InlineData("PT-P750W", PrintQuality.Standard, 0)]
    [InlineData("PT-P750W", PrintQuality.High, 0)]
    [InlineData("PT-P750W", PrintQuality.High, 90)]
    [InlineData("PT-P950NW", PrintQuality.Standard, 0)]
    [InlineData("PT-P950NW", PrintQuality.High, 90)]
    public void ALengthCorrection_LeavesTheSquaresOfAQrCodeEqual(string model, PrintQuality quality, int rotation)
    {
        var qr = new RenderableBarcode(rotation == 90 ? 11 : 2, 1, rotation, false, false, 9, 9, "qr", "PT-0042", "", false, "#000000");
        var modules = BarcodeEncoder.Encode("qr", "PT-0042").Matrix!.Columns;

        foreach (var percent in new[] { 1.01m, -1.3m })
        {
            using var bitmap = Render(new RenderableDocument(13, 12, [qr]), model, quality, percent);
            var columns = Enumerable.Range(0, bitmap.Width)
                .Select(x => string.Concat(Enumerable.Range(0, bitmap.Height).Select(y => IsDark(bitmap, x, y) ? '#' : '.')))
                .ToList();
            var rows = Enumerable.Range(0, bitmap.Height)
                .Select(y => string.Concat(Enumerable.Range(0, bitmap.Width).Select(x => IsDark(bitmap, x, y) ? '#' : '.')))
                .ToList();

            foreach (var lines in new[] { columns, rows })
            {
                var inked = lines.Where(line => line.Contains('#')).ToList();
                var repeats = new List<int>();
                for (var i = 0; i < inked.Count; i++)
                {
                    if (i > 0 && inked[i] == inked[i - 1]) repeats[^1]++;
                    else repeats.Add(1);
                }

                Assert.Equal(0, inked.Count % modules);
                Assert.All(repeats, count => Assert.Equal(0, count % (inked.Count / modules)));
            }
        }
    }
}
