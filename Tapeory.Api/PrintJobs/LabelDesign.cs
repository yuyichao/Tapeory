using System.Text.Json;
using Tapeory.Api.Data.Entities;
using Tapeory.Api.PrintData;
using Tapeory.Api.Printing;
using Tapeory.Api.Rendering;
using Tapeory.Api.Templates;

namespace Tapeory.Api.PrintJobs;

/// <summary>A designed label that isn't saved as a template: whoever prints it sends it along. The
/// fields are the same as those of a template's version.</summary>
public sealed record LabelDesign(decimal WidthMm, decimal HeightMm, string? EditorJson, List<TemplateFieldDto>? Fields = null)
{
    private const decimal MaxWidthMm = 2000m;
    private const decimal MaxHeightMm = 200m;

    /// <returns>Why this label can't be used, or null.</returns>
    public string? Problem()
    {
        // Compared as the database keeps them, with two decimals.
        if (Math.Round(WidthMm, 2) is <= 0 or > MaxWidthMm || Math.Round(HeightMm, 2) is <= 0 or > MaxHeightMm)
        {
            return $"The label must be larger than zero, and at most {MaxWidthMm:0} mm long and {MaxHeightMm:0} mm high.";
        }

        try
        {
            LabelDocumentParser.Parse(EditorJson ?? "");
        }
        catch (Exception ex) when (ex is JsonException or FormatException or ArgumentException or InvalidOperationException)
        {
            return "The design can't be read.";
        }

        return FieldsProblem(Fields);
    }

    public TemplateVersion ToTemplateVersion() => new()
    {
        VersionNumber = 1,
        WidthMm = Math.Round(WidthMm, 2),
        HeightMm = Math.Round(HeightMm, 2),
        EditorJson = EditorJson!,
        Fields = ToFields(Fields)
    };

    public static List<TemplateField> ToFields(IEnumerable<TemplateFieldDto>? fields) =>
    [
        .. (fields ?? []).Select(field => new TemplateField
        {
            Name = field.Name,
            Label = field.Label,
            DefaultValue = field.DefaultValue,
            Required = field.Required
        })
    ];

    /// <summary>The limits are those of the columns in <see cref="Data.AppDbContext"/>.</summary>
    public static string? FieldsProblem(IReadOnlyCollection<TemplateFieldDto>? fields)
    {
        if (fields is null)
        {
            return null;
        }

        if (fields.Any(field => string.IsNullOrWhiteSpace(field?.Name)))
        {
            return "Every field needs a name.";
        }

        if (fields.FirstOrDefault(field => field.Name.Length > 100 || field.Label?.Length > 200 || field.DefaultValue?.Length > 500) is { } tooLong)
        {
            return $"The field '{tooLong.Name[..Math.Min(tooLong.Name.Length, 100)]}' has a name, label or default that is too long.";
        }

        return fields.GroupBy(field => field.Name).FirstOrDefault(group => group.Count() > 1) is { } twice
            ? $"There are two fields named '{twice.Key}'."
            : null;
    }
}

/// <summary>As <see cref="CreatePrintJobRequest"/>, with the label itself instead of a template.</summary>
public sealed record PrintDesignRequest(
    LabelDesign? Design,
    int? PrinterId,
    string? PrinterName,
    List<PrintJobItemRequest>? Items,
    string? Quality = null,
    string? CutMode = null,
    CutSettings? Cut = null);

/// <summary>As <see cref="PreviewRequest"/>, for a label that isn't a template.</summary>
public sealed record PreviewDesignRequest(
    LabelDesign? Design, Dictionary<string, string>? FieldValues = null, string? Format = null, LabelStrip? Strip = null);

/// <summary>As <see cref="CheckRowsRequest"/>, for a label that isn't a template.</summary>
public sealed record CheckDesignRowsRequest(LabelDesign? Design, List<Dictionary<string, string>?>? Rows);

/// <param name="Label">How to lay the texts out; its own text is only used without <paramref name="Texts"/>.</param>
/// <param name="Texts">The texts of all labels, which get one size that suits every one of them.</param>
public sealed record QuickLayoutRequest(QuickLabelRequest? Label, List<string?>? Texts = null, int? PrinterId = null);

/// <param name="Design">A label with one field, "text".</param>
public sealed record QuickLayoutResponse(LabelDesign Design, decimal FontSize, string MissingCharacters);
