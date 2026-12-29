using System.Text.Json;
using System.Text.Json.Serialization;
using Tapeory.Api.Data.Entities;

namespace Tapeory.Api.Printing;

/// <summary>What happens to the end of a job.</summary>
[JsonConverter(typeof(JsonStringEnumConverter<AfterLastLabel>))]
public enum AfterLastLabel
{
    /// <summary>The last label is fed out and cut off.</summary>
    Cut,

    /// <summary>The last label is fed out and stays on the tape. QL printers only: P-touch printers
    /// cut off what they feed out.</summary>
    Feed,

    /// <summary>The last label stays in the printer until the next job or the feed button.</summary>
    Keep
}

/// <summary>The cutter's settings one by one. Each <see cref="CutMode"/> is a choice of them; with
/// <see cref="CutMode.Custom"/> a job brings its own.</summary>
/// <param name="CutEvery">Cuts the tape through after every so many labels; 0 doesn't between labels.</param>
/// <param name="HalfCut">Cuts through the labels between them, but not through the backing.</param>
/// <param name="CutMarks">Prints the labels as one strip with a dashed line at each cut, instead of
/// cutting between them.</param>
public sealed record CutSettings(
    int CutEvery = 1, bool HalfCut = false, bool CutMarks = false, AfterLastLabel AfterLast = AfterLastLabel.Cut)
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    /// <summary>What a cutting option stands for.</summary>
    public static CutSettings For(CutMode mode) => mode switch
    {
        CutMode.AutoCut => new CutSettings(),
        CutMode.HalfCut => new CutSettings(CutEvery: 0, HalfCut: true),
        CutMode.CutAtEnd => new CutSettings(CutEvery: 0),
        CutMode.ChainPrinting => new CutSettings(AfterLast: AfterLastLabel.Keep),
        CutMode.CutMarks => new CutSettings(CutEvery: 0, CutMarks: true, AfterLast: AfterLastLabel.Feed),
        CutMode.AutoAndHalfCut => new CutSettings(HalfCut: true),
        _ => throw new ArgumentOutOfRangeException(nameof(mode), mode, "This cutting option has no settings of its own.")
    };

    /// <summary>How this job is cut.</summary>
    public static CutSettings For(PrintJob job) => job.CutMode == CutMode.Custom
        ? FromJson(job.CutSettingsJson) ?? new CutSettings()
        : For(job.CutMode);

    public string ToJson() => JsonSerializer.Serialize(this, JsonOptions);

    public static CutSettings? FromJson(string? json) =>
        json is null ? null : JsonSerializer.Deserialize<CutSettings>(json, JsonOptions);

    /// <summary>Why a printer can't cut like this, or null if it can.</summary>
    /// <param name="printer">What it can do; null checks only that the settings go together.</param>
    public string? Problem(CutCapabilities? printer)
    {
        if (!Enum.IsDefined(AfterLast))
        {
            return "cut.afterLast must be \"Cut\", \"Feed\" or \"Keep\".";
        }

        if (CutEvery < 0 || CutEvery > (printer?.MaxCutEvery ?? byte.MaxValue))
        {
            return $"cut.cutEvery must be between 0 (no cuts between labels) and {printer?.MaxCutEvery ?? byte.MaxValue}.";
        }

        if (CutMarks && (CutEvery > 0 || HalfCut))
        {
            return "Cut marks replace the cuts between labels: cut.cutEvery must then be 0 and cut.halfCut false.";
        }

        if (AfterLast == AfterLastLabel.Feed && CutEvery > 0)
        {
            return "The last label can only be fed out uncut (cut.afterLast \"Feed\") when cut.cutEvery is 0.";
        }

        if (printer is null)
        {
            return null;
        }

        return HalfCut && !printer.HalfCut ? "This printer has no half cut."
            : !printer.AfterLast.Contains(AfterLast)
                ? $"This printer doesn't take cut.afterLast \"{AfterLast}\", only {string.Join(" or ", printer.AfterLast.Select(end => $"\"{end}\""))}."
            : null;
    }
}

/// <summary>The settings a printer model takes with <see cref="CutMode.Custom"/>.</summary>
/// <param name="StripLeadMm">Blank tape at the start of every strip when labels are cut off several
/// at a time, roughly; 0 if only the job's start has some.</param>
public sealed record CutCapabilities(
    int MaxCutEvery, bool HalfCut, IReadOnlyList<AfterLastLabel> AfterLast, int StripLeadMm = 0);
