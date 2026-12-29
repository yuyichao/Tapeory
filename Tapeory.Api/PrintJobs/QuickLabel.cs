using System.Text.Json;
using Tapeory.Api.Data.Entities;
using Tapeory.Api.Printing;
using Tapeory.Api.Rendering;

namespace Tapeory.Api.PrintJobs;

/// <summary>A text to print without a template.</summary>
/// <param name="Text">What to print; line breaks start new lines.</param>
/// <param name="HeightMm">The width of the tape or roll, which is the label's height.</param>
/// <param name="Media">The tape or roll, by its id in the editor ("tze-12", "DK-22205").</param>
/// <param name="WidthMm">The label's length; omitted, it is as long as the text needs.</param>
/// <param name="FontSize">In points; omitted, as large as fits. A size that doesn't fit is reduced.</param>
public sealed record QuickLabelRequest(
    string? Text,
    decimal HeightMm,
    string? Media = null,
    decimal? WidthMm = null,
    decimal? FontSize = null,
    string? FontFamily = null,
    bool Bold = false);

/// <summary>The printer and its options as in <see cref="CreatePrintJobRequest"/>.</summary>
public sealed record QuickPrintRequest(
    QuickLabelRequest? Label,
    int? PrinterId,
    string? PrinterName,
    int Quantity = 1,
    string? Quality = null,
    string? CutMode = null,
    CutSettings? Cut = null);

public sealed record QuickPreviewRequest(QuickLabelRequest? Label, int? PrinterId);

/// <param name="MissingCharacters">Characters no font on the server has, which print as boxes.</param>
/// <param name="Image">The label as a PNG image, in Base64.</param>
public sealed record QuickPreviewResponse(
    decimal WidthMm, decimal HeightMm, decimal FontSize, string MissingCharacters, string Image);

/// <summary>A laid out quick print. The text isn't part of the label but the value of its only
/// field, so deleting the job from the print history removes it like any other field value.</summary>
public sealed record QuickLabelLayout(
    decimal WidthMm, decimal HeightMm, decimal FontSize, string MissingCharacters, string EditorJson, string Text)
{
    public const string FieldName = "text";

    public Dictionary<string, string> FieldValues => new() { [FieldName] = Text };

    public TemplateVersion ToTemplateVersion() => new()
    {
        VersionNumber = 1,
        WidthMm = WidthMm,
        HeightMm = HeightMm,
        EditorJson = EditorJson,
        Fields = [new TemplateField { Name = FieldName, Required = true }]
    };
}

/// <summary>
/// Lays out a text on a tape: as large as the printable part of the tape allows, on a label just
/// long enough for it, unless the font size or the length is given.
/// </summary>
public static class QuickLabel
{
    public const decimal MaxWidthMm = 1000m;
    public const int MaxTextLength = 2000;
    private const int MaxFontFamilyLength = 200;
    private const decimal MaxHeightMm = 200m;

    /// <summary>The shortest labels the printers cut: Brother's Raster Command References give
    /// 4.4 mm for P-touch tape and 12.7 mm for QL rolls.</summary>
    private const decimal MinTapeWidthMm = 5m;
    private const decimal MinRollWidthMm = 13m;

    /// <summary>Kept clear before and after the text; the printer adds its own margin to it.</summary>
    private const decimal EndPaddingMm = 1m;

    private const float MmPerInch = 25.4f;
    private const float PtPerMm = 72f / MmPerInch;
    private const decimal MinFontSize = 1m;

    /// <param name="model">The printer's model; null keeps to what every printer can print on.</param>
    public static (QuickLabelLayout? Layout, string? Error) LayOut(QuickLabelRequest? request, BrotherModel? model)
    {
        var text = request?.Text?.Replace("\r\n", "\n").Trim();

        if (string.IsNullOrEmpty(text))
        {
            return (null, "Enter a text to print.");
        }

        if (text.Length > MaxTextLength)
        {
            return (null, $"The text must be {MaxTextLength} characters or fewer.");
        }

        if (request!.HeightMm is <= 0 or > MaxHeightMm)
        {
            return (null, "The tape width isn't valid.");
        }

        var minWidth = request.Media?.StartsWith("dk", StringComparison.OrdinalIgnoreCase) == true ? MinRollWidthMm : MinTapeWidthMm;

        if (request.WidthMm is { } wanted && (wanted < minWidth || wanted > MaxWidthMm))
        {
            return (null, FormattableString.Invariant($"The length must be between {minWidth} and {MaxWidthMm} mm."));
        }

        if (request.FontSize is < MinFontSize or > 1000)
        {
            return (null, "The font size isn't valid.");
        }

        if (request.FontFamily?.Length > MaxFontFamilyLength)
        {
            return (null, "The font name is too long.");
        }

        var family = string.IsNullOrWhiteSpace(request.FontFamily) ? "Arial" : request.FontFamily;
        var printableMm = PrintableHeightMm(request, model);
        var lines = text.Split('\n');

        using var font = new LabelFont(family, request.Bold);
        // Widths grow with the size, so one measurement does for every size.
        var widestPerMm = lines.Max(line => font.Measure(line, 1f));

        var fontSizeMm = (float)printableMm / (lines.Length * TextFitter.LineHeightFactor);

        if (request.FontSize is { } size)
        {
            fontSizeMm = Math.Min(fontSizeMm, (float)size / PtPerMm);
        }

        if (request.WidthMm is { } fixedWidth && widestPerMm > 0)
        {
            fontSizeMm = Math.Min(fontSizeMm, (float)(fixedWidth - 2 * EndPaddingMm) / widestPerMm);
        }

        // Rounded towards what surely fits: the size down, the length up.
        var fontSize = Math.Floor((decimal)(fontSizeMm * PtPerMm) * 10) / 10;

        if (fontSize < MinFontSize)
        {
            return (null, "The text doesn't fit on the label in a size that can be printed.");
        }

        var textWidth = (decimal)(widestPerMm * (float)fontSize / PtPerMm);
        var widthMm = request.WidthMm ?? Math.Max(minWidth, Math.Ceiling((textWidth + 2 * EndPaddingMm) * 10) / 10);

        if (widthMm > MaxWidthMm)
        {
            return (null, FormattableString.Invariant(
                $"The label would be {Math.Ceiling(widthMm)} mm long, but at most {MaxWidthMm} mm can be printed. Choose a smaller font size or use more lines."));
        }

        var editorJson = JsonSerializer.Serialize(new
        {
            formatVersion = 1,
            widthMm,
            heightMm = request.HeightMm,
            media = request.Media,
            objects = new[]
            {
                new
                {
                    id = "text",
                    type = "dynamicField",
                    fieldName = QuickLabelLayout.FieldName,
                    label = "Text",
                    defaultValue = "",
                    required = true,
                    x = EndPaddingMm,
                    y = (request.HeightMm - printableMm) / 2,
                    rotation = 0,
                    locked = false,
                    hidden = false,
                    width = widthMm - 2 * EndPaddingMm,
                    height = printableMm,
                    fontSize,
                    fontFamily = family,
                    fontWeight = request.Bold ? "bold" : "normal",
                    align = "center",
                    verticalAlign = "middle",
                    fill = "#000000",
                    fit = "shrink"
                }
            }
        });

        return (new QuickLabelLayout(widthMm, request.HeightMm, fontSize, font.Check(text.Replace("\n", "")).Missing, editorJson, text), null);
    }

    /// <summary>How much of the tape's width the print head reaches, always its middle.</summary>
    private static decimal PrintableHeightMm(QuickLabelRequest request, BrotherModel? model)
    {
        // As a long label, so that the size never passes for that of a die-cut one.
        if (model is null)
        {
            var area = PrintArea.For(MaxWidthMm, request.HeightMm, request.Media);
            return request.HeightMm - 2 * Math.Max(area.TopMm, area.BottomMm);
        }

        var (media, _) = BrotherCatalog.MediaForLabel(model, MaxWidthMm, request.HeightMm, request.Media);
        return Math.Min(request.HeightMm, Math.Round(media.PrintPins * (decimal)MmPerInch / model.Dpi, 2));
    }
}
