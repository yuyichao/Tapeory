using Tapeory.Api.Auth;
using Tapeory.Api.Templates;
using System.Text.Json;
using Tapeory.Api.Barcodes;
using Tapeory.Api.Data;
using Tapeory.Api.Data.Entities;
using Tapeory.Api.Instances;
using Tapeory.Api.Printing;
using Tapeory.Api.Rendering;
using Tapeory.Api.Storage;
using Microsoft.EntityFrameworkCore;

namespace Tapeory.Api.PrintJobs;

public sealed class PrintJobService(
    AppDbContext db,
    FileStorageService fileStorage,
    ILogger<PrintJobService> logger,
    TapeoryInstance instance,
    PrintJobCancellations cancellations,
    IHttpContextAccessor? http = null)
{
    /// <summary>The signed-in account. Outside a request (background work) it sees everything.</summary>
    private TemplateAccess Viewer => TemplateAccess.For(http?.HttpContext?.User ?? new System.Security.Claims.ClaimsPrincipal());

    /// <summary>The print history the signed-in account may see: users their own jobs,
    /// administrators all of them (including jobs from before accounts existed), and guests the
    /// ones they printed in this browser.</summary>
    private IQueryable<PrintJob> VisibleJobs()
    {
        var viewer = Viewer;
        var jobs = db.PrintJobs.Where(job => job.DeletedAt == null);

        if (viewer.IsGuest)
        {
            var ownJobs = GuestAccess.JobIds(http!.HttpContext!.User);
            return jobs.Where(job => job.PrintedByUserId == null && ownJobs.Contains(job.Id));
        }

        return viewer.IsAdmin ? jobs : jobs.Where(job => job.PrintedByUserId == viewer.UserId);
    }

    /// <summary>The rendered label of a print job item, if the signed-in account may see the job.</summary>
    public Task<UploadedFile?> GetItemPreviewFileAsync(int itemId, CancellationToken cancellationToken) =>
        VisibleJobs()
            .SelectMany(job => job.Items)
            .Where(item => item.Id == itemId)
            .Select(item => item.RenderedImageFile)
            .SingleOrDefaultAsync(cancellationToken);

    public async Task<CreatePrintJobResult> CreateAsync(
        CreatePrintJobRequest request,
        CancellationToken cancellationToken,
        PrintAuthor? author = null)
    {
        // Someone else's private template can't be printed; it answers as if it didn't exist.
        var template = await Viewer.Visible(db.Templates)
            .Include(t => t.CurrentVersion!)
                .ThenInclude(version => version.Fields)
            .SingleOrDefaultAsync(t => t.Id == request.TemplateId && t.DeletedAt == null, cancellationToken);

        if (template?.CurrentVersion is null)
        {
            return CreatePrintJobResult.NotFound();
        }

        return await QueueAsync(template, template.CurrentVersion, request, cancellationToken, author);
    }

    /// <summary>Prints a text without a template. The label is kept with its job, out of sight, as
    /// the print queue and the statistics need it.</summary>
    public async Task<CreatePrintJobResult> QuickPrintAsync(
        QuickPrintRequest request,
        CancellationToken cancellationToken,
        PrintAuthor? author = null)
    {
        var (layout, error) = await LayOutAsync(request.Label, request.PrinterId, cancellationToken);

        if (layout is null)
        {
            return CreatePrintJobResult.Invalid([error!]);
        }

        return await PrintDesignAsync(
            new PrintDesignRequest(
                layout.ToDesign(), request.PrinterId, request.PrinterName,
                [new PrintJobItemRequest(layout.FieldValues, request.Quantity)], request.Quality, request.CutMode, request.Cut),
            cancellationToken,
            author);
    }

    /// <summary>Prints labels of a design that isn't saved as a template. It is kept with its job,
    /// like the label of <see cref="QuickPrintAsync"/>.</summary>
    public async Task<CreatePrintJobResult> PrintDesignAsync(
        PrintDesignRequest request,
        CancellationToken cancellationToken,
        PrintAuthor? author = null)
    {
        if (request.Design is null || request.Design.Problem() is not null)
        {
            return CreatePrintJobResult.Invalid([request.Design?.Problem() ?? "The design is missing."]);
        }

        var version = request.Design.ToTemplateVersion();
        var template = new Template
        {
            Name = "Quick print",
            Status = TemplateStatus.QuickPrint,
            Versions = [version],
            DeletedAt = DateTimeOffset.UtcNow
        };
        Viewer.ClaimNew(template);

        return await QueueAsync(
            template,
            version,
            new CreatePrintJobRequest(
                0, request.PrinterId, request.PrinterName, request.Items, request.Quality, request.CutMode, request.Cut),
            cancellationToken,
            author);
    }

    /// <summary>The label a quick print makes on this printer, or why it can't make one.</summary>
    /// <param name="texts">The texts of several labels, instead of the label's own.</param>
    public async Task<(QuickLabelLayout? Layout, string? Error)> LayOutAsync(
        QuickLabelRequest? label, int? printerId, CancellationToken cancellationToken, IReadOnlyCollection<string?>? texts = null)
    {
        var printer = printerId is null
            ? null
            : await db.Printers.AsNoTracking().SingleOrDefaultAsync(p => p.Id == printerId, cancellationToken);

        return QuickLabel.LayOut(label, printer is null ? null : BrotherCatalog.Find(printer.Model), texts);
    }

    private async Task<CreatePrintJobResult> QueueAsync(
        Template template,
        TemplateVersion version,
        CreatePrintJobRequest request,
        CancellationToken cancellationToken,
        PrintAuthor? author)
    {
        if (request.Items is null || request.Items.Count == 0)
        {
            return CreatePrintJobResult.Invalid(["At least one item is required."]);
        }

        var errors = new List<string>();
        var fields = version.Fields;
        // A document that can't be parsed isn't rejected here: the print queue fails that job with
        // its own message.
        RenderableDocument? document;
        try
        {
            document = LabelDocumentParser.Parse(version.EditorJson);
        }
        catch (Exception ex) when (ex is JsonException or InvalidOperationException)
        {
            document = null;
        }

        for (var i = 0; i < request.Items.Count; i++)
        {
            var item = request.Items[i];
            var values = item.FieldValues ?? [];
            var validation = item.Strip is null ? FieldValueValidator.Validate(fields, values) : FieldValidationResult.Valid();

            if (item.Strip is { } strip)
            {
                errors.AddRange(
                    (strip.Problem(version.WidthMm) is { } problem ? [problem] : strip.ValueErrors(fields, document))
                    .Select(error => $"Item {i + 1}: {error}"));
            }
            else if (LabelStrip.From(values) is not null)
            {
                errors.Add($"Item {i + 1}: The field values contain a reserved name.");
            }
            else if (!validation.IsValid)
            {
                errors.AddRange(validation.Errors.Select(error => $"Item {i + 1}: {error}"));
            }
            else if (document is not null)
            {
                // Every barcode must be able to encode the value it would print.
                var resolved = FieldValueValidator.ResolveValues(fields, values);
                errors.AddRange(BarcodeValidation.Validate(document, resolved).Select(error => $"Item {i + 1}: {error}"));
            }

            if (item.Quantity <= 0)
            {
                errors.Add($"Item {i + 1}: Quantity must be greater than zero.");
            }
        }

        Printer? printer = null;

        if (request.PrinterId is not null)
        {
            printer = await db.Printers.SingleOrDefaultAsync(p => p.Id == request.PrinterId, cancellationToken);

            if (printer is null)
            {
                errors.Add($"Printer {request.PrinterId} was not found.");
            }
            else if (!instance.Owns(printer.InstanceId))
            {
                errors.Add(
                    $"{printer.Name} is connected to {printer.ComputerName ?? "another computer"}. Print from Tapeory on that computer.");
            }
            else if (errors.Count == 0)
            {
                errors.AddRange(request.Items
                    .Select(item => item.Strip?.MediaProblem(
                        BrotherCatalog.Find(printer.Model), version.WidthMm, version.HeightMm, document?.Media))
                    .OfType<string>()
                    .Distinct());
            }
        }

        var quality = PrintQuality.Standard;

        if (request.Quality is not null
            && (!Enum.TryParse(request.Quality, ignoreCase: true, out quality) || !Enum.IsDefined(quality)))
        {
            errors.Add($"Unknown print quality '{request.Quality}'.");
        }
        else if (printer is not null
                 && PrinterCapabilities.Resolutions(printer.Model).All(resolution => resolution.Quality != quality))
        {
            errors.Add($"Printer '{printer.Name}' doesn't support {quality} print quality.");
        }

        // Without a choice, the printer's first cutting option (auto cut, or cut marks on a
        // printer without a cutter).
        var cutMode = printer is null ? CutMode.AutoCut : PrinterCapabilities.CutModes(printer.Model)[0];

        if (request.CutMode is not null
            && (!Enum.TryParse(request.CutMode, ignoreCase: true, out cutMode) || !Enum.IsDefined(cutMode)))
        {
            errors.Add($"Unknown cut mode '{request.CutMode}'.");
        }
        else if (request.Cut is not null && request.CutMode is not null && cutMode != CutMode.Custom)
        {
            errors.Add($"The cut settings don't go with the cut mode {cutMode}. Leave the cut mode out, or set it to Custom.");
        }
        else if (request.Cut is { } cut)
        {
            cutMode = CutMode.Custom;
            var custom = printer is null ? null : PrinterCapabilities.CustomCut(printer.Model);

            if (printer is not null && custom is null)
            {
                errors.Add($"Printer '{printer.Name}' doesn't take custom cut settings.");
            }
            else if (cut.Problem(custom) is { } problem)
            {
                errors.Add(problem);
            }
        }
        else if (cutMode == CutMode.Custom)
        {
            errors.Add("The cut mode Custom needs the cut settings in \"cut\".");
        }
        else if (printer is not null && !PrinterCapabilities.CutModes(printer.Model).Contains(cutMode))
        {
            errors.Add($"Printer '{printer.Name}' doesn't support the {cutMode} cutting option.");
        }

        if (errors.Count > 0)
        {
            return CreatePrintJobResult.Invalid(errors);
        }

        var job = new PrintJob
        {
            Template = template,
            TemplateVersionNumber = version.VersionNumber,
            PrinterId = printer?.Id,
            // Printed by this installation only, when several share the database.
            InstanceId = instance.Id,
            PrinterName = printer?.Name ?? request.PrinterName,
            PrintedByUserId = author?.UserId,
            PrintedByName = author?.Name,
            Quality = quality,
            CutMode = cutMode,
            CutSettingsJson = request.Cut?.ToJson()
        };

        foreach (var item in request.Items)
        {
            job.Items.Add(new PrintJobItem
            {
                FieldValuesJson = JsonSerializer.Serialize(item.Strip?.ToFieldValues() ?? item.FieldValues ?? []),
                Quantity = item.Quantity
            });
        }

        db.PrintJobs.Add(job);
        await db.SaveChangesAsync(cancellationToken);

        return CreatePrintJobResult.Created(job.Id);
    }

    /// <summary>Stops a job: one that is still waiting is cancelled at once, one that is being
    /// printed stops after the batch at the printer. A finished job is left as it is.</summary>
    /// <returns>False when the job doesn't exist (or isn't the viewer's).</returns>
    public async Task<bool> CancelAsync(int id, CancellationToken cancellationToken)
    {
        var job = await VisibleJobs().Include(j => j.Items).SingleOrDefaultAsync(j => j.Id == id, cancellationToken);

        if (job is null)
        {
            return false;
        }

        if (!IsInProgress(job))
        {
            return true;
        }

        // Taking a waiting job out of the queue uses the same conditional update the processor
        // claims it with, so only one of the two gets it.
        var dequeued = await db.PrintJobs
            .Where(j => j.Id == id && j.Status == PrintJobStatus.Queued)
            .ExecuteUpdateAsync(setters => setters.SetProperty(j => j.Status, PrintJobStatus.Cancelled), cancellationToken);

        if (dequeued == 0)
        {
            cancellations.Request(id);
            return true;
        }

        await db.Entry(job).ReloadAsync(cancellationToken);
        job.ErrorMessage = "The job was stopped before it was printed.";
        job.CompletedAt = DateTimeOffset.UtcNow;

        foreach (var item in job.Items)
        {
            item.Status = PrintJobStatus.Cancelled;
            item.ErrorMessage = "Not printed: the job was stopped.";
        }

        await db.SaveChangesAsync(cancellationToken);
        return true;
    }

    /// <summary>A new job with the rows of a finished job that weren't printed (failed, or left
    /// out after a failure or a stop), for the same printer and settings.</summary>
    /// <returns>Null when the job doesn't exist (or isn't the viewer's).</returns>
    public async Task<CreatePrintJobResult?> ReprintUnprintedAsync(int id, CancellationToken cancellationToken, PrintAuthor? author = null)
    {
        var job = await VisibleJobs().Include(j => j.Items).SingleOrDefaultAsync(j => j.Id == id, cancellationToken);

        if (job is null)
        {
            return null;
        }

        if (IsInProgress(job))
        {
            return CreatePrintJobResult.Invalid(["This print job is still printing."]);
        }

        var unprinted = job.Items
            .Where(item => item.Status is PrintJobStatus.Failed or PrintJobStatus.Cancelled)
            .OrderBy(item => item.Id)
            .Select(item => LabelStrip.FromItemJson(item.FieldValuesJson) is { } strip
                ? new PrintJobItemRequest(null, item.Quantity, strip)
                : new PrintJobItemRequest(
                    JsonSerializer.Deserialize<Dictionary<string, string>>(item.FieldValuesJson) ?? [], item.Quantity))
            .ToList();

        if (unprinted.Count == 0)
        {
            return CreatePrintJobResult.Invalid(["Every row of this print job was printed."]);
        }

        var request = new CreatePrintJobRequest(
            job.TemplateId, job.PrinterId, job.PrinterId is null ? job.PrinterName : null, unprinted,
            job.Quality.ToString(), job.CutMode.ToString(), CutSettings.FromJson(job.CutSettingsJson));

        // The label of a quick print isn't found as a template, but whoever sees the job may print it.
        var quickPrint = await db.TemplateVersions
            .Include(version => version.Template)
            .Include(version => version.Fields)
            .SingleOrDefaultAsync(
                version => version.TemplateId == job.TemplateId
                    && version.VersionNumber == job.TemplateVersionNumber
                    && version.Template!.Status == TemplateStatus.QuickPrint,
                cancellationToken);

        return quickPrint is null
            ? await CreateAsync(request, cancellationToken, author)
            : await QueueAsync(quickPrint.Template!, quickPrint, request, cancellationToken, author);
    }

    public Task<PrintJob?> GetByIdAsync(int id, CancellationToken cancellationToken) =>
        PrintJobsWithDetails().SingleOrDefaultAsync(job => job.Id == id, cancellationToken);

    public async Task<List<PrintJob>> ListAsync(int? templateId, CancellationToken cancellationToken)
    {
        var query = PrintJobsWithDetails();

        if (templateId is not null)
        {
            query = query.Where(job => job.TemplateId == templateId);
        }

        return await query.OrderByDescending(job => job.CreatedAt).ToListAsync(cancellationToken);
    }

    /// <summary>Removes one job from the print history. See <see cref="PrintJob.DeletedAt"/> for
    /// why this is a soft delete.</summary>
    public async Task<DeletePrintJobResult> DeleteAsync(int id, CancellationToken cancellationToken)
    {
        var job = await PrintJobsWithRenderedFiles()
            .SingleOrDefaultAsync(j => j.Id == id, cancellationToken);

        if (job is null)
        {
            return DeletePrintJobResult.NotFound;
        }

        if (IsInProgress(job))
        {
            return DeletePrintJobResult.StillPrinting;
        }

        var filesToDelete = MarkDeleted([job]);
        await db.SaveChangesAsync(cancellationToken);
        await ForgetDesignsAsync([job], cancellationToken);
        DeleteFiles(filesToDelete);

        return DeletePrintJobResult.Deleted;
    }

    /// <summary>Clears the whole print history, except jobs still queued or printing.</summary>
    public async Task<DeleteAllPrintJobsResponse> DeleteAllAsync(CancellationToken cancellationToken)
    {
        var jobs = await PrintJobsWithRenderedFiles().ToListAsync(cancellationToken);
        var finished = jobs.Where(job => !IsInProgress(job)).ToList();

        var filesToDelete = MarkDeleted(finished);
        await db.SaveChangesAsync(cancellationToken);
        await ForgetDesignsAsync(finished, cancellationToken);
        DeleteFiles(filesToDelete);

        return new DeleteAllPrintJobsResponse(finished.Count, jobs.Count - finished.Count);
    }

    // Queued jobs are about to be picked up by PrintJobProcessor, and Processing, Sending and
    // Printing ones are being worked on right now; changing them underneath it would race the
    // processor.
    private static bool IsInProgress(PrintJob job) =>
        job.Status is PrintJobStatus.Queued or PrintJobStatus.Processing
            or PrintJobStatus.Sending or PrintJobStatus.Printing;

    /// <summary>Hides the jobs from the history and drops what they printed (field values and
    /// rendered images), keeping only what the statistics need. Returns the image files to
    /// remove from disk once the database change is saved.</summary>
    private List<string> MarkDeleted(IEnumerable<PrintJob> jobs)
    {
        var now = DateTimeOffset.UtcNow;
        var files = new List<string>();

        foreach (var job in jobs)
        {
            job.DeletedAt = now;

            foreach (var item in job.Items)
            {
                item.FieldValuesJson = LabelStrip.FromItemJson(item.FieldValuesJson) is { } strip
                    ? JsonSerializer.Serialize(strip.WithoutTexts().ToFieldValues())
                    : "{}";

                if (item.RenderedImageFile is { } rendered)
                {
                    files.Add(rendered.RelativePath);
                    item.RenderedImageFile = null;
                    db.UploadedFiles.Remove(rendered);
                }
            }
        }

        return files;
    }

    /// <summary>Empties the labels that were only kept for these jobs, as a design has texts of its
    /// own. Their size stays, for the statistics. A label that another job in the history printed
    /// too (the rows left out by the first) is still needed.</summary>
    private async Task ForgetDesignsAsync(IEnumerable<PrintJob> deleted, CancellationToken cancellationToken)
    {
        foreach (var templateIds in deleted.Select(job => job.TemplateId).Distinct().Chunk(500))
        {
            var unused = db.TemplateVersions.Where(version =>
                templateIds.Contains(version.TemplateId)
                && version.Template!.Status == TemplateStatus.QuickPrint
                && !db.PrintJobs.Any(job => job.TemplateId == version.TemplateId && job.DeletedAt == null));

            var versionIds = await unused.Select(version => version.Id).ToListAsync(cancellationToken);

            await db.TemplateFields
                .Where(field => versionIds.Contains(field.TemplateVersionId))
                .ExecuteDeleteAsync(cancellationToken);
            await db.TemplateVersions
                .Where(version => versionIds.Contains(version.Id))
                .ExecuteUpdateAsync(setters => setters.SetProperty(version => version.EditorJson, """{"objects":[]}"""), cancellationToken);
        }
    }

    // Runs after SaveChanges, so a failure here only leaves an orphaned file behind — never a
    // history entry pointing at an image that's gone.
    private void DeleteFiles(List<string> relativePaths)
    {
        foreach (var path in relativePaths)
        {
            try
            {
                fileStorage.Delete(path);
            }
            catch (Exception ex) when (ex is IOException or UnauthorizedAccessException)
            {
                logger.LogWarning(ex, "Could not delete rendered print output {Path}.", path);
            }
        }
    }

    private IQueryable<PrintJob> PrintJobsWithRenderedFiles() =>
        VisibleJobs()
            .Include(job => job.Items)
                .ThenInclude(item => item.RenderedImageFile);

    private IQueryable<PrintJob> PrintJobsWithDetails() =>
        VisibleJobs()
            .Include(job => job.Template)
            .Include(job => job.Items);
}

/// <summary>The signed-in account submitting a print job, or a guest, who has no id.</summary>
public sealed record PrintAuthor(int? UserId, string Name);
