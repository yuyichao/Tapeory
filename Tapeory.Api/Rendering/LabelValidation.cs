using Tapeory.Api.Barcodes;

namespace Tapeory.Api.Rendering;

/// <summary>Checks that everything on a label can be printed with its values, so that a mistake is
/// reported instead of printed.</summary>
public static class LabelValidation
{
    public static List<string> Validate(RenderableDocument document, IReadOnlyDictionary<string, string> fieldValues) =>
        [.. FieldText.Errors(document, fieldValues), .. BarcodeValidation.Validate(document, fieldValues)];
}
