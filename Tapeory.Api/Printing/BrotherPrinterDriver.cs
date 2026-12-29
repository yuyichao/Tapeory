using SkiaSharp;
using Tapeory.Api.Data.Entities;

using Tapeory.Api.Printing.Usb;

namespace Tapeory.Api.Printing;

public enum PrintStage
{
    Sending,
    Printing
}

/// <param name="Confirmed">True when the printer's own status confirmed the labels came out;
/// false when it doesn't report status and the job only got as far as being sent.</param>
public sealed record PrintOutcome(bool IsSuccess, string? ErrorMessage, bool Confirmed)
{
    public static PrintOutcome Printed() => new(true, null, true);

    public static PrintOutcome SentUnconfirmed() => new(true, null, false);

    public static PrintOutcome Failure(string errorMessage) => new(false, errorMessage, false);
}

/// <summary>
/// Prints on Brother P-touch (PT) and QL label printers (see <see cref="BrotherCatalog"/>), as
/// Brother raster data.
///
/// Directly connected printers get the job on their raw port; their SNMP status then shows when
/// they start printing, whether they stop on an error such as no tape or an open cover, and, from
/// the label counter, when the labels have really come out. A print server with a queue name gets
/// it over IPP (CUPS) as a raw document that its driver passes through untouched, and the job's
/// state on the server tells when it's done.
/// </summary>
public sealed class BrotherPrinterDriver(
    PrinterRawSocketSender sender,
    IPrinterStatusReader statusReader,
    IppClient ipp,
    ILogger<BrotherPrinterDriver> logger,
    IUsbPrinterPort? usb = null)
{
    public TimeSpan PollInterval { get; init; } = TimeSpan.FromMilliseconds(500);

    /// <summary>How long to wait for the printer to finish: a base allowance plus a little per
    /// label, since the PT-P750W prints at about 30 mm/s (slower in high resolution).</summary>
    public TimeSpan BaseTimeout { get; init; } = TimeSpan.FromSeconds(20);

    public TimeSpan TimeoutPerLabel { get; init; } = TimeSpan.FromSeconds(3);

    /// <summary>What a long label gets on top: up to 1 m takes over half a minute, and longer in
    /// high resolution. Well below any model's speed, as it only limits the wait.</summary>
    private const double SlowestMmPerSecond = 10;

    private TimeSpan Timeout(IReadOnlyList<SKBitmap> labels, PrintResolution resolution) =>
        BaseTimeout + TimeoutPerLabel * labels.Count
        + TimeSpan.FromSeconds(labels.Sum(label => label.Width * 25.4 / resolution.HorizontalDpi) / SlowestMmPerSecond);

    public async Task<PrintOutcome> PrintAsync(
        Printer printer,
        IReadOnlyList<SKBitmap> labels,
        BrotherMedia media,
        PrintResolution resolution,
        CutSettings cut,
        Func<PrintStage, Task> onStage,
        CancellationToken cancellationToken)
    {
        if (printer.ConnectionType == PrinterConnectionType.Usb)
        {
            return await PrintViaUsbAsync(printer, labels, media, resolution, cut, onStage, cancellationToken);
        }

        var target = PrinterNetworkResolver.Resolve(printer);

        if (target is null)
        {
            return PrintOutcome.Failure("No address is configured for this printer.");
        }

        var model = BrotherCatalog.Find(printer.Model);
        byte[] Job(PrinterStatusSnapshot? status) => BrotherRasterEncoder.Encode(
            labels, model, media, resolution.Quality == PrintQuality.High, cut, status?.MediaType);

        var labelCount = BrotherRasterEncoder.PrintedLabels(labels.Count, media, cut);

        if (printer is { ConnectionType: PrinterConnectionType.PrintServer, QueueName: { } queue })
        {
            var queueUri = IppClient.QueueUri(target.Host, target.Port, queue);
            return await PrintViaIppAsync(queueUri, Job, labelCount, Timeout(labels, resolution), media, onStage, cancellationToken);
        }

        var before = await statusReader.ReadAsync(target.Host, cancellationToken);

        if (ProblemBeforePrinting(before, media) is { } refusal)
        {
            return PrintOutcome.Failure(refusal);
        }

        await onStage(PrintStage.Sending);
        var sent = await sender.SendAsync(printer, Job(before), cancellationToken);

        if (!sent.IsSuccess)
        {
            return PrintOutcome.Failure(sent.ErrorMessage ?? "Could not send to the printer.");
        }

        if (before is null)
        {
            logger.LogInformation(
                "Printer {Host} doesn't report SNMP status; the job was sent but can't be confirmed.", target.Host);
            return PrintOutcome.SentUnconfirmed();
        }

        await onStage(PrintStage.Printing);
        return await WaitUntilPrintedAsync(target.Host, before, labelCount, Timeout(labels, resolution), media, cancellationToken);
    }

    /// <summary>
    /// A printer on this computer's USB port. It gets the same raster data. Where it can be asked
    /// on that connection (Linux), it tells the loaded tape and reports each label as it comes
    /// out; otherwise the job counts as done once the printer took the data.
    /// </summary>
    private async Task<PrintOutcome> PrintViaUsbAsync(
        Printer printer,
        IReadOnlyList<SKBitmap> labels,
        BrotherMedia media,
        PrintResolution resolution,
        CutSettings cut,
        Func<PrintStage, Task> onStage,
        CancellationToken cancellationToken)
    {
        if (usb is null || string.IsNullOrWhiteSpace(printer.UsbIdentifier))
        {
            return PrintOutcome.Failure("No USB printer is chosen for this printer.");
        }

        var model = BrotherCatalog.Find(printer.Model);

        // Where the printer answers on its USB connection, it's asked first (errors, wrong tape).
        var before = await usb.ReadStatusAsync(printer.UsbIdentifier, cancellationToken);

        if (ProblemBeforePrinting(before, media) is { } refusal)
        {
            return PrintOutcome.Failure(refusal);
        }

        await onStage(PrintStage.Sending);
        var data = BrotherRasterEncoder.Encode(
            labels, model, media, resolution.Quality == PrintQuality.High, cut, before?.MediaType);
        var labelCount = BrotherRasterEncoder.PrintedLabels(labels.Count, media, cut);
        var result = await usb.PrintAsync(printer.UsbIdentifier, data, labelCount, cancellationToken);

        return !result.IsSuccess ? PrintOutcome.Failure(result.ErrorMessage ?? "Could not send to the printer.")
            : result.Confirmed ? PrintOutcome.Printed()
            : PrintOutcome.SentUnconfirmed();
    }

    /// <summary>Why the printer shouldn't get this job (an error it reports, or the wrong tape), or
    /// null to go ahead. Without a status there's nothing to check. The printer gives the size of
    /// heat-shrink tube in whole millimetres too (24 mm for 23.6 mm).</summary>
    private static string? ProblemBeforePrinting(PrinterStatusSnapshot? status, BrotherMedia media) =>
        status?.BlockingError is { } problem ? $"The printer reports a problem: {problem}."
        : status?.LoadedTapeMm is { } loaded && Math.Abs(loaded - media.WidthMm) >= 1
            ? TapeMismatchMessage(loaded, media.WidthMm, media.IsQl)
        : null;

    /// <summary>
    /// Prints through a CUPS/IPP queue. When the queue's device address names the printer on the
    /// network (socket://, ipp://, lpd://…), the printer itself is also asked over SNMP: before
    /// submitting (errors, wrong tape), while CUPS works on the job (a stop cancels the job with
    /// the printer's reason), and after CUPS finishes (the label counter confirms the labels).
    /// Without that, CUPS's own job state decides.
    /// </summary>
    private async Task<PrintOutcome> PrintViaIppAsync(
        Uri queueUri, Func<PrinterStatusSnapshot?, byte[]> encode, int labelCount, TimeSpan timeout, BrotherMedia media,
        Func<PrintStage, Task> onStage, CancellationToken cancellationToken)
    {
        try
        {
            var queue = await ipp.GetPrinterAttributesAsync(queueUri, cancellationToken);

            if (!queue.IsSuccess)
            {
                return PrintOutcome.Failure(
                    $"The print server refused the queue: {queue.Text("status-message") ?? "unknown error"}.");
            }

            if (queue.Integer("printer-state") == IppPrinterStopped
                || queue.Attributes.GetValueOrDefault("printer-is-accepting-jobs") is [false])
            {
                return PrintOutcome.Failure(
                    $"The print server's queue is stopped or not accepting jobs: {DescribeQueue(queue)}.");
            }

            var printerHost = IppClient.DeviceHost(queue.Text("device-uri"));
            var before = printerHost is null ? null : await statusReader.ReadAsync(printerHost, cancellationToken);

            if (ProblemBeforePrinting(before, media) is { } refusal)
            {
                return PrintOutcome.Failure(refusal);
            }

            await onStage(PrintStage.Sending);
            var submitted = await ipp.PrintJobAsync(queueUri, "Tapeory label", encode(before), cancellationToken);

            if (!submitted.IsSuccess || submitted.Integer("job-id") is not { } jobId)
            {
                return PrintOutcome.Failure(
                    $"The print server rejected the job: {submitted.Text("status-message") ?? "unknown error"}.");
            }

            await onStage(PrintStage.Printing);
            var deadline = DateTimeOffset.UtcNow + timeout;

            while (DateTimeOffset.UtcNow < deadline)
            {
                await Task.Delay(PollInterval, cancellationToken);
                var job = await ipp.GetJobAttributesAsync(queueUri, jobId, cancellationToken);
                var message = job.Text("job-state-message") is { Length: > 0 } text
                    ? text
                    : string.Join(", ", job.Texts("job-state-reasons"));

                switch (job.Integer("job-state"))
                {
                    case IppJobCompleted:
                        // CUPS has handed the job over; the printer's counter says when it's out.
                        return before is null
                            ? PrintOutcome.Printed()
                            : await WaitUntilPrintedAsync(printerHost!, before, labelCount, timeout, media, cancellationToken);
                    case IppJobCanceled or IppJobAborted:
                        return PrintOutcome.Failure($"The print server stopped the job: {message}.");
                    case IppJobStopped:
                        return PrintOutcome.Failure($"The print server's printer stopped: {message}.");
                }

                if (before is not null
                    && await statusReader.ReadAsync(printerHost!, cancellationToken) is { BlockingError: { } stopped })
                {
                    await ipp.CancelJobAsync(queueUri, jobId, cancellationToken);
                    return PrintOutcome.Failure($"The printer stopped: {stopped}. Tapeory cancelled the job on the print server.");
                }
            }

            // Don't leave it queued: it would print whenever the server recovers, and again if
            // the user retries.
            var stuck = await ipp.GetPrinterAttributesAsync(queueUri, cancellationToken);
            await ipp.CancelJobAsync(queueUri, jobId, cancellationToken);

            return PrintOutcome.Failure(
                $"The print server couldn't print the job, so Tapeory cancelled it. It reports: {DescribeQueue(stuck)}.");
        }
        catch (Exception ex) when (ex is HttpRequestException or InvalidDataException
                                       or TaskCanceledException && !cancellationToken.IsCancellationRequested)
        {
            return PrintOutcome.Failure($"Could not reach the print server at {queueUri.Authority}: {ex.Message}");
        }
    }

    public static string TapeMismatchMessage(decimal loadedMm, decimal labelMm, bool roll = false)
    {
        var media = roll ? "labels" : "tape";
        return $"The printer has {loadedMm:0.#} mm {media} loaded, but this label needs {labelMm:0.#} mm {media}. "
               + $"Load {labelMm:0.#} mm {media}, or use a template that's {loadedMm:0.#} mm high.";
    }

    private static string DescribeQueue(IppResponse queue) =>
        queue.Text("printer-state-message") is { Length: > 0 } message
            ? message
            : string.Join(", ", queue.Texts("printer-state-reasons"));

    // IPP printer-state and job-state values (RFC 8011).
    private const int IppPrinterStopped = 5;
    private const int IppJobStopped = 6;
    private const int IppJobCanceled = 7;
    private const int IppJobAborted = 8;
    private const int IppJobCompleted = 9;

    /// <summary>
    /// Waits for the label counter to rise by the job's labels. A PT-P950NW has the counter but
    /// leaves it at 0, so there the job is done once the printer has printed and stays idle; and if
    /// it never said that it was printing, the job counts as sent, not as failed.
    /// </summary>
    private async Task<PrintOutcome> WaitUntilPrintedAsync(
        string host, PrinterStatusSnapshot before, int labelCount, TimeSpan timeout, BrotherMedia media, CancellationToken cancellationToken)
    {
        var deadline = DateTimeOffset.UtcNow + timeout;
        var seenPrinting = false;
        var idleReads = 0;
        PrinterStatusSnapshot? last = null;

        while (DateTimeOffset.UtcNow < deadline)
        {
            await Task.Delay(PollInterval, cancellationToken);
            var now = await statusReader.ReadAsync(host, cancellationToken);

            if (now is null)
            {
                continue; // busy printers sometimes skip a reply
            }

            last = now;

            if (now.BlockingError is { } problem)
            {
                return PrintOutcome.Failure($"The printer stopped: {problem}.");
            }

            seenPrinting |= now.IsPrinting;
            idleReads = now.IsPrinting ? 0 : idleReads + 1;

            var finished = before.LabelCount is { } startCount && now.LabelCount is > 0 and { } count
                ? count - startCount >= labelCount
                : seenPrinting && idleReads >= 2; // twice, as it may pause between two labels

            if (finished && !now.IsPrinting)
            {
                return PrintOutcome.Printed();
            }
        }

        if (last is { LabelCount: null or 0, IsPrinting: false })
        {
            return PrintOutcome.SentUnconfirmed();
        }

        var display = last?.Display.Trim();
        return PrintOutcome.Failure(
            $"The printer accepted the job but didn't finish printing it. Check that {media.WidthMm:0.#} mm {(media.IsQl ? "labels are" : "tape is")} loaded"
            + (string.IsNullOrEmpty(display) ? "." : $" (printer display: {display})."));
    }
}
