using System.Globalization;
using System.Net;
using System.Net.Sockets;
using System.Text.RegularExpressions;
using Lextm.SharpSnmpLib;
using Lextm.SharpSnmpLib.Messaging;

namespace Tapeory.Api.Printing;

/// <summary>What a printer reports about itself over SNMP (standard Host Resources and Printer
/// MIBs, which Brother's network printers implement, and Brother's own status reply).</summary>
/// <param name="MediaName">What the printer calls its loaded media, e.g. "9mm(0.35\")".</param>
/// <param name="AlertCode">The printer's current alert (prtAlertCode), e.g. 802 for a job that
/// doesn't match the loaded tape; null when it has none or doesn't say.</param>
/// <param name="MediaType">What the loaded cassette says it holds, as in Brother's status reply:
/// 0x01 laminated and 0x03 other tape, 0x11 and 0x17 heat-shrink tube. Null when the printer
/// doesn't say.</param>
public sealed partial record PrinterStatusSnapshot(
    int DeviceStatus, byte[] ErrorState, string Display, long? LabelCount, string? MediaName = null, int? AlertCode = null,
    byte? MediaType = null)
{
    /// <summary>The loaded tape width in mm, read from the media name ("9mm(0.35\")", "3.5mm…"),
    /// or null when the printer doesn't say or has no tape.</summary>
    public decimal? LoadedTapeMm =>
        MediaName is not null
        && TapeWidthPattern().Match(MediaName) is { Success: true } match
        && decimal.TryParse(match.Groups[1].Value, NumberStyles.Number, CultureInfo.InvariantCulture, out var mm)
            ? mm
            : null;

    /// <summary>The kind of heat-shrink tube that is loaded, by how much it shrinks: "2:1" or "3:1".
    /// Null for tape, also when a cassette with tube says that it holds tape.</summary>
    public string? LoadedTube => MediaType switch
    {
        BrotherMedia.Tube2To1 => "2:1",
        BrotherMedia.Tube3To1 => "3:1",
        _ => null
    };

    [GeneratedRegex(@"^\s*(\d+(?:\.\d+)?)\s*mm", RegexOptions.IgnoreCase)]
    private static partial Regex TapeWidthPattern();

    /// <summary>hrPrinterStatus: 3 idle, 4 printing, 5 warming up; 1 "other" usually means an
    /// error the printer is waiting on.</summary>
    public bool IsPrinting => DeviceStatus is 4 or 5;

    /// <summary>A problem that stops printing, or null. The printer's own display text is the
    /// most specific description, so it wins when it says something other than "READY".</summary>
    public string? BlockingError
    {
        get
        {
            var problems = new List<string>();
            var first = ErrorState.Length > 0 ? ErrorState[0] : 0;
            var second = ErrorState.Length > 1 ? ErrorState[1] : 0;

            if ((first & 0x40) != 0 || (second & 0x04) != 0) problems.Add("no tape");
            if ((first & 0x08) != 0) problems.Add("cover open");
            if ((first & 0x04) != 0) problems.Add("tape jam");
            if ((first & 0x02) != 0) problems.Add("offline");
            if ((first & 0x01) != 0) problems.Add("service requested");
            if ((second & 0x20) != 0) problems.Add("tape cassette missing");

            var display = Display.Trim();

            if (problems.Count == 0)
            {
                // No error bit, but the printer has stopped ("other") and shows an error: on a
                // P-touch that's a job for another tape width waiting to be cancelled.
                return DeviceStatus == 1 && display.Length > 0 && !display.Equals("READY", StringComparison.OrdinalIgnoreCase)
                    ? AlertCode is >= 802 and <= 806
                        ? $"{display} (a job for a different tape is waiting: press the printer's power button once to cancel it)"
                        : display
                    : null;
            }

            return display.Length > 0 && !display.Equals("READY", StringComparison.OrdinalIgnoreCase)
                ? display
                : string.Join(", ", problems);
        }
    }
}

public interface IPrinterStatusReader
{
    /// <summary>The printer's current status, or null if it doesn't answer SNMP.</summary>
    Task<PrinterStatusSnapshot?> ReadAsync(string host, CancellationToken cancellationToken);
}

public sealed class SnmpPrinterStatusReader(ILogger<SnmpPrinterStatusReader> logger) : IPrinterStatusReader
{
    private static readonly TimeSpan Timeout = TimeSpan.FromSeconds(2);
    // Looking a name up can take seconds (in a container, the bare name is tried before the
    // search domain), so it gets its own time and the answer is kept for a while.
    private static readonly TimeSpan LookupTimeout = TimeSpan.FromSeconds(8);
    private static readonly TimeSpan LookupLifetime = TimeSpan.FromMinutes(2);
    private static readonly OctetString Community = new("public");

    /// <summary>Another port only in tests.</summary>
    public int Port { get; init; } = 161;

    private readonly System.Collections.Concurrent.ConcurrentDictionary<string, (IPAddress Address, DateTimeOffset Until)> _addresses =
        new(StringComparer.OrdinalIgnoreCase);

    private static readonly ObjectIdentifier DeviceStatusOid = new("1.3.6.1.2.1.25.3.5.1.1.1"); // hrPrinterStatus
    private static readonly ObjectIdentifier ErrorStateOid = new("1.3.6.1.2.1.25.3.5.1.2.1"); // hrPrinterDetectedErrorState
    private static readonly ObjectIdentifier DisplayOid = new("1.3.6.1.2.1.43.16.5.1.2.1.1"); // prtConsoleDisplayBufferText
    private static readonly ObjectIdentifier LabelCountOid = new("1.3.6.1.2.1.43.10.2.1.4.1.1"); // prtMarkerLifeCount
    private static readonly ObjectIdentifier MediaNameOid = new("1.3.6.1.2.1.43.8.2.1.12.1.1"); // prtInputMediaName
    private static readonly ObjectIdentifier AlertCodeOid = new("1.3.6.1.2.1.43.18.1.1.7.1.1"); // prtAlertCode

    /// <summary>The 32 bytes that a USB printer sends as its status; network printers have them here.</summary>
    private static readonly ObjectIdentifier BrotherStatusOid = new("1.3.6.1.4.1.2435.3.3.9.1.6.1.0");

    public async Task<PrinterStatusSnapshot?> ReadAsync(string host, CancellationToken cancellationToken)
    {
        try
        {
            var address = await ResolveAsync(host, cancellationToken);

            using var timeoutCts = new CancellationTokenSource(Timeout);
            using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, timeoutCts.Token);

            var endpoint = new IPEndPoint(address, Port);
            var byId = await AskAsync(endpoint, linkedCts.Token);

            // A PT-P750W now and then answers while it is writing the name of its tape, with zeros in
            // place of the size: once in about a hundred reads. The next answer is right.
            for (var again = 0; again < 2 && IsHalfWritten(byId.GetValueOrDefault(MediaNameOid)); again++)
            {
                byId = await AskAsync(endpoint, linkedCts.Token);
            }

            return new PrinterStatusSnapshot(
                byId.GetValueOrDefault(DeviceStatusOid) is Integer32 status ? status.ToInt32() : 0,
                byId.GetValueOrDefault(ErrorStateOid) is OctetString errors ? errors.GetRaw() : [],
                byId.GetValueOrDefault(DisplayOid) is OctetString display ? display.ToString() : "",
                byId.GetValueOrDefault(LabelCountOid) switch
                {
                    Counter32 counter => (long)counter.ToUInt32(),
                    Integer32 integer => integer.ToInt32(),
                    _ => null
                },
                byId.GetValueOrDefault(MediaNameOid) is OctetString media ? media.ToString() : null,
                byId.GetValueOrDefault(AlertCodeOid) is Integer32 alert ? alert.ToInt32() : null,
                byId.GetValueOrDefault(BrotherStatusOid) is OctetString reply
                    ? BrotherStatusReply.Parse(reply.GetRaw())?.LoadedMediaType : null);
        }
        catch (Exception ex) when (ex is OperationCanceledException or SocketException or SnmpException
                                       or InvalidOperationException && !cancellationToken.IsCancellationRequested)
        {
            logger.LogDebug(ex, "No SNMP status from printer {Host}.", host);
            return null;
        }
    }

    private static async Task<Dictionary<ObjectIdentifier, ISnmpData>> AskAsync(IPEndPoint printer, CancellationToken cancellationToken)
    {
        var answer = await Messenger.GetAsync(
            VersionCode.V2,
            printer,
            Community,
            [new(DeviceStatusOid), new(ErrorStateOid), new(DisplayOid), new(LabelCountOid), new(MediaNameOid), new(AlertCodeOid),
                new(BrotherStatusOid)],
            cancellationToken);

        return answer.ToDictionary(variable => variable.Id, variable => variable.Data);
    }

    private static bool IsHalfWritten(ISnmpData? mediaName) =>
        mediaName is OctetString name && name.GetRaw().Contains((byte)0);

    private async Task<IPAddress> ResolveAsync(string host, CancellationToken cancellationToken)
    {
        if (IPAddress.TryParse(host, out var parsed))
        {
            return parsed;
        }

        if (_addresses.TryGetValue(host, out var known) && known.Until > DateTimeOffset.UtcNow)
        {
            return known.Address;
        }

        using var timeoutCts = new CancellationTokenSource(LookupTimeout);
        using var linkedCts = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken, timeoutCts.Token);
        var address = (await Dns.GetHostAddressesAsync(host, AddressFamily.InterNetwork, linkedCts.Token)).First();
        _addresses[host] = (address, DateTimeOffset.UtcNow + LookupLifetime);

        return address;
    }
}
