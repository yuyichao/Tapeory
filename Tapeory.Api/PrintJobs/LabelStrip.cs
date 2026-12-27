using System.Text.Json;
using Tapeory.Api.Barcodes;
using Tapeory.Api.Data.Entities;
using Tapeory.Api.Printing;
using Tapeory.Api.Rendering;

namespace Tapeory.Api.PrintJobs;

/// <summary>
/// Several labels at a fixed distance on one long label, for example the legend of a front panel.
/// Labels printed one after the other can't do that: the printer adds a margin to each.
/// </summary>
/// <param name="PitchMm">From the left edge of one label to that of the next.</param>
/// <param name="StartMm">Empty tape before the first label.</param>
/// <param name="EndMm">Empty tape after the last label.</param>
/// <param name="Rows">The field values of each label, in order.</param>
public sealed record LabelStrip(decimal PitchMm, decimal StartMm, decimal EndMm, List<Dictionary<string, string>>? Rows)
{
    /// <summary>The longest label Brother's tape printers print.</summary>
    public const decimal MaxLengthMm = 1000m;

    public const int MaxLabels = 1000;

    // The item's column is a MySQL TEXT, which holds 64 KB.
    private const int MaxJsonBytes = 60_000;

    /// <summary>Where a print job item keeps its strip: among its field values, under a name that
    /// is no field. That way strips need no database change.</summary>
    private const string ItemKey = "$strip";

    /// <summary>How the JSON of an item with a strip starts.</summary>
    public const string ItemJsonPrefix = "{\"" + ItemKey + "\"";

    public decimal LengthMm(decimal labelWidthMm) => StartMm + PitchMm * ((Rows?.Count ?? 0) - 1) + labelWidthMm + EndMm;

    /// <returns>Why this strip can't be made, or null.</returns>
    public string? Problem(decimal labelWidthMm)
    {
        if (Rows is not { Count: > 0 })
        {
            return "A strip needs at least one label.";
        }

        if (Rows.Count > MaxLabels)
        {
            return $"A strip can have at most {MaxLabels} labels.";
        }

        if (PitchMm <= 0 || StartMm < 0 || EndMm < 0)
        {
            return "The distance between the labels must be greater than zero, and the space at the ends can't be negative.";
        }

        // Compared one by one first, so that absurd numbers can't overflow the sum.
        if (PitchMm > MaxLengthMm || StartMm > MaxLengthMm || EndMm > MaxLengthMm || LengthMm(labelWidthMm) > MaxLengthMm)
        {
            return $"A strip can be at most {MaxLengthMm:0} mm long.";
        }

        return JsonSerializer.SerializeToUtf8Bytes(this).Length > MaxJsonBytes ? "The strip's texts are too long." : null;
    }

    /// <returns>Why the strip can't go on the media the printer would use, or null.</returns>
    public string? MediaProblem(BrotherModel model, decimal labelWidthMm, decimal labelHeightMm, string? mediaId) =>
        BrotherCatalog.MediaForLabel(model, LengthMm(labelWidthMm), labelHeightMm, mediaId).Media.IsDieCut
        || BrotherCatalog.MediaForLabel(model, labelWidthMm, labelHeightMm, mediaId).Media.IsDieCut
            ? "A strip needs continuous tape, not die-cut labels."
            : null;

    /// <summary>What is wrong with the values of the labels, by label.</summary>
    public List<string> ValueErrors(IReadOnlyCollection<TemplateField> fields, RenderableDocument? label)
    {
        var errors = new List<string>();

        for (var i = 0; i < Rows!.Count; i++)
        {
            var validation = FieldValueValidator.Validate(fields, Rows[i]);
            var found = !validation.IsValid ? validation.Errors
                : label is null ? []
                : BarcodeValidation.Validate(label, FieldValueValidator.ResolveValues(fields, Rows[i]));
            errors.AddRange(found.Select(error => $"Label {i + 1}: {error}"));
        }

        return errors;
    }

    /// <summary>The whole strip as one label. Each label has its own exact position, so
    /// rounding to the printer's dots (by the renderer) can't add up along the strip.</summary>
    public RenderableDocument Compose(RenderableDocument label, IReadOnlyCollection<TemplateField> fields) =>
        label with
        {
            WidthMm = LengthMm(label.WidthMm),
            Objects =
            [
                .. Rows!.Select((row, index) => new RenderableLabel(
                    StartMm + PitchMm * index, label.WidthMm, label.HeightMm, label.Objects, FieldValueValidator.ResolveValues(fields, row)))
            ]
        };

    /// <summary>What the statistics need once the job is deleted: the size, without the texts.</summary>
    public LabelStrip WithoutTexts() => this with { Rows = [.. Rows!.Select(_ => new Dictionary<string, string>())] };

    public Dictionary<string, string> ToFieldValues() => new() { [ItemKey] = JsonSerializer.Serialize(this) };

    /// <summary>The strip stored in an item's field values, if there is one.</summary>
    public static LabelStrip? From(IReadOnlyDictionary<string, string> fieldValues)
    {
        if (!fieldValues.TryGetValue(ItemKey, out var json))
        {
            return null;
        }

        try
        {
            return JsonSerializer.Deserialize<LabelStrip>(json) is { Rows: not null } strip ? strip : null;
        }
        catch (JsonException)
        {
            return null;
        }
    }

    public static LabelStrip? FromItemJson(string fieldValuesJson) =>
        fieldValuesJson.StartsWith(ItemJsonPrefix, StringComparison.Ordinal)
            ? From(JsonSerializer.Deserialize<Dictionary<string, string>>(fieldValuesJson) ?? [])
            : null;
}
