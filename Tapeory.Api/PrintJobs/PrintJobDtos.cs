using Tapeory.Api.Printing;

namespace Tapeory.Api.PrintJobs;

/// <param name="Strip">Prints several labels as one long one, instead of <paramref name="FieldValues"/>;
/// Quantity is then the number of strips.</param>
public sealed record PrintJobItemRequest(Dictionary<string, string>? FieldValues, int Quantity, LabelStrip? Strip = null);

/// <summary>PrinterId selects a configured Printer (its name is snapshotted onto the job).
/// PrinterName is used as-is only when PrinterId is omitted — e.g. no printers are configured
/// yet, or the user just wants a label for a manual/offline print. Quality ("Standard" or
/// "High") must be one the printer supports; it defaults to Standard. CutMode ("AutoCut",
/// "HalfCut", "AutoAndHalfCut", "CutAtEnd", "ChainPrinting" or "CutMarks") defaults to AutoCut; Cut
/// sets the cutter's settings one by one instead ("Custom").</summary>
public sealed record CreatePrintJobRequest(
    int TemplateId,
    int? PrinterId,
    string? PrinterName,
    List<PrintJobItemRequest>? Items,
    string? Quality = null,
    string? CutMode = null,
    CutSettings? Cut = null);

/// <summary>Jobs still queued or printing are left alone and counted in SkippedInProgress.</summary>
public sealed record DeleteAllPrintJobsResponse(int Deleted, int SkippedInProgress);

public sealed record PrintJobItemResponse(
    int Id,
    Dictionary<string, string> FieldValues,
    int Quantity,
    string Status,
    string? ErrorMessage,
    string? PreviewUrl,
    // Set when the item is one long label with several on it; FieldValues is then empty.
    LabelStrip? Strip = null);

public sealed record PrintJobResponse(
    int Id,
    int TemplateId,
    string TemplateName,
    // The template has since been deleted, so it can't be opened or printed again.
    bool TemplateDeleted,
    // Printed without a template; TemplateDeleted is true as well.
    bool QuickPrint,
    int TemplateVersionNumber,
    int? PrinterId,
    string? PrinterName,
    // Who submitted it; null from before accounts existed.
    string? PrintedBy,
    string Quality,
    string CutMode,
    string Status,
    string? ErrorMessage,
    DateTimeOffset CreatedAt,
    DateTimeOffset? CompletedAt,
    List<PrintJobItemResponse> Items,
    // The settings behind the cut mode "Custom".
    CutSettings? Cut = null);
