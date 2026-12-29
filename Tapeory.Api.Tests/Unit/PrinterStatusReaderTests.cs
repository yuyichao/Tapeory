using System.Net;
using System.Net.Sockets;
using Lextm.SharpSnmpLib;
using Lextm.SharpSnmpLib.Messaging;
using Lextm.SharpSnmpLib.Security;
using Microsoft.Extensions.Logging.Abstractions;
using Tapeory.Api.Printing;

namespace Tapeory.Api.Tests.Unit;

public sealed class PrinterStatusReaderTests
{
    private const string TapeNameOid = "1.3.6.1.2.1.43.8.2.1.12.1.1";

    private const string BrotherStatusOid = "1.3.6.1.4.1.2435.3.3.9.1.6.1.0";

    // As read from a PT-P750W with an "HS-251" cassette: 24 mm, non-laminated tape.
    private static readonly byte[] StatusOfAPtP750W =
        Convert.FromHexString("8020423068300400000018030000004000000000000000000108000000000000");

    /// <summary>Reads the status of a printer that answers with these names for its tape in turn.</summary>
    private static async Task<(PrinterStatusSnapshot? Status, int Questions)> ReadAsync(params string[] tapeNames)
    {
        using var printer = new UdpClient(new IPEndPoint(IPAddress.Loopback, 0));
        var questions = 0;

        var answering = Task.Run(async () =>
        {
            foreach (var tapeName in tapeNames)
            {
                var question = await printer.ReceiveAsync();
                questions++;
                var request = MessageFactory.ParseMessages(question.Buffer, new UserRegistry())[0];
                var variables = request.Pdu().Variables
                    .Select(variable => new Variable(variable.Id, variable.Id.ToString() switch
                    {
                        TapeNameOid => new OctetString(tapeName),
                        BrotherStatusOid => new OctetString(StatusOfAPtP750W),
                        _ => new Integer32(3)
                    }))
                    .ToList();
                var answer = new ResponseMessage(
                    request.RequestId(), VersionCode.V2, new OctetString("public"), ErrorCode.NoError, 0, variables);
                await printer.SendAsync(answer.ToBytes(), question.RemoteEndPoint);
            }
        });

        var reader = new SnmpPrinterStatusReader(NullLogger<SnmpPrinterStatusReader>.Instance)
        {
            Port = ((IPEndPoint)printer.Client.LocalEndPoint!).Port
        };
        var status = await reader.ReadAsync("127.0.0.1", CancellationToken.None);
        await answering.WaitAsync(TimeSpan.FromSeconds(5));

        return (status, questions);
    }

    [Fact]
    public async Task TheTape_IsAskedAgain_WhenThePrinterWasJustWritingItsName()
    {
        var (status, questions) = await ReadAsync("\0\0\0\0\0\0\0\07\")", "12mm(0.47\")");

        Assert.Equal(12m, status?.LoadedTapeMm);
        Assert.Equal(2, questions);
    }

    [Fact]
    public async Task TheTypeOfTheTape_ComesFromBrothersOwnStatus()
    {
        var (status, _) = await ReadAsync("24mm(0.94\")");

        Assert.Equal((byte)0x03, status?.MediaType);
    }

    [Theory]
    [InlineData(0x11, "2:1")]
    [InlineData(0x17, "3:1")]
    [InlineData(0x01, null)]
    [InlineData(null, null)]
    public void TheKindOfHeatShrinkTube_IsToldFromTape(int? mediaType, string? tube) =>
        Assert.Equal(tube, new PrinterStatusSnapshot(3, [], "READY", 1, "24mm", MediaType: (byte?)mediaType).LoadedTube);

    [Theory]
    [InlineData("24mm(0.94\")", 24)]
    [InlineData("", null)] // no tape: an answer like any other
    public async Task TheTape_IsAskedOnce_WhenTheAnswerIsWhole(string tapeName, int? tapeMm)
    {
        var (status, questions) = await ReadAsync(tapeName);

        Assert.Equal(tapeMm, status?.LoadedTapeMm);
        Assert.Equal(1, questions);
    }
}
