using Tapeory.Api.Data.Entities;
using Tapeory.Api.PrintData;
using Tapeory.Api.PrintJobs;
using Tapeory.Api.Rendering;

namespace Tapeory.Api.Templates;

/// <summary>Shows and checks labels before they print, both of templates and of designs that aren't saved.</summary>
public sealed class LabelPreviews(LabelRenderer renderer, UploadedFileImageResolver images)
{
    /// <returns>The label, or why it can't be shown.</returns>
    public (byte[]? Content, string ContentType, string? Problem) Render(
        TemplateVersion version, Dictionary<string, string>? fieldValues, string? format, LabelStrip? strip)
    {
        var resolvedValues = FieldValueValidator.ResolveValues(version.Fields, fieldValues ?? []);
        var document = Parse(version);

        if (strip is not null)
        {
            if (strip.Problem(document.WidthMm) is { } problem)
            {
                return (null, "", problem);
            }

            document = strip.Compose(document, version.Fields);
        }

        return string.Equals(format, "pdf", StringComparison.OrdinalIgnoreCase)
            ? (renderer.RenderPdf(document, resolvedValues, images.AsDelegate()), "application/pdf", null)
            : (renderer.RenderPng(document, resolvedValues, images.AsDelegate()), "image/png", null);
    }

    /// <returns>What is wrong with each row, or why none was checked.</returns>
    public (CheckRowsResponse? Rows, string? Problem) CheckRows(TemplateVersion version, List<Dictionary<string, string>?>? rows)
    {
        rows ??= [];

        if (rows.Count > RowChecker.MaxRowsPerRequest)
        {
            return (null, $"At most {RowChecker.MaxRowsPerRequest} rows can be checked at once.");
        }

        var document = Parse(version);
        var resolveImage = images.AsDelegate();

        return (new CheckRowsResponse([.. rows.Select(row => RowChecker.Check(version.Fields, document, row ?? [], renderer, resolveImage))]), null);
    }

    // The version's own WidthMm/HeightMm columns are authoritative (validated separately on
    // every save); whatever's embedded in editorJson is not trusted for this.
    private static RenderableDocument Parse(TemplateVersion version) =>
        LabelDocumentParser.Parse(version.EditorJson) with { WidthMm = version.WidthMm, HeightMm = version.HeightMm };
}
