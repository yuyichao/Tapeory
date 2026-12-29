using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SkiaSharp;
using Tapeory.Api.Auth;
using Tapeory.Api.Data;
using Tapeory.Api.PrintData;
using Tapeory.Api.Printers;
using Tapeory.Api.PrintJobs;
using Tapeory.Api.Stats;
using Tapeory.Api.Templates;

namespace Tapeory.Api.Tests.Integration;

/// <summary>Printing a text without a template. The printer is the fake USB port.</summary>
[Collection(IntegrationTestCollection.Name)]
public sealed class QuickPrintTests(TapeoryWebApplicationFactory factory)
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    private readonly HttpClient _client = factory.CreateClient();

    private static QuickLabelRequest Label(string? text) => new(text, 12, "tze-12", FontFamily: "Inter");

    private async Task<PrinterResponse> CreateUsbPrinterAsync()
    {
        var response = await _client.PostAsJsonAsync(
            "/api/printers",
            new CreatePrinterRequest(
                $"Quick-{Guid.NewGuid():N}", "PT-P750W", "Usb", null, null, null,
                TapeoryWebApplicationFactory.FakeUsbPort.Device, null, null, true),
            JsonOptions);
        return (await response.Content.ReadFromJsonAsync<PrinterResponse>(JsonOptions))!;
    }

    private async Task<PrintJobResponse> PrintAsync(string text, int? printerId = null, int quantity = 1, HttpClient? client = null)
    {
        var response = await (client ?? _client).PostAsJsonAsync(
            "/api/print-jobs/quick", new QuickPrintRequest(Label(text), printerId, null, quantity), JsonOptions);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var job = await response.Content.ReadFromJsonAsync<PrintJobResponse>(JsonOptions);
        return await WaitUntilFinishedAsync(job!.Id, client);
    }

    private async Task<PrintJobResponse> WaitUntilFinishedAsync(int jobId, HttpClient? client = null)
    {
        for (var attempt = 0; attempt < 300; attempt++)
        {
            var job = await (client ?? _client).GetFromJsonAsync<PrintJobResponse>($"/api/print-jobs/{jobId}", JsonOptions);

            if (job!.Status is "Completed" or "Failed" or "Cancelled")
            {
                return job;
            }

            await Task.Delay(100);
        }

        throw new TimeoutException($"Print job {jobId} did not finish.");
    }

    [Fact]
    public async Task ATextPrints_WithoutLeavingATemplate()
    {
        var printer = await CreateUsbPrinterAsync();
        var sentBefore = factory.UsbPort.Sent.Count;
        var templatesBefore = await _client.GetFromJsonAsync<List<TemplateSummaryResponse>>("/api/templates", JsonOptions);

        var job = await PrintAsync("Pump 3\nvalve", printer.Id, quantity: 2);

        Assert.Equal("Completed", job.Status);
        Assert.True(job.QuickPrint);
        Assert.Equal(printer.Name, job.PrinterName);
        Assert.Equal("Pump 3\nvalve", Assert.Single(job.Items).FieldValues["text"]);
        Assert.Equal(1, factory.UsbPort.Sent.Count - sentBefore);

        var templates = await _client.GetFromJsonAsync<List<TemplateSummaryResponse>>("/api/templates", JsonOptions);
        Assert.Equal(templatesBefore!.Count, templates!.Count);
        Assert.Equal(HttpStatusCode.NotFound, (await _client.GetAsync($"/api/templates/{job.TemplateId}")).StatusCode);
        // Nor can its label be printed as if it were one.
        var again = await _client.PostAsJsonAsync(
            "/api/print-jobs", new CreatePrintJobRequest(job.TemplateId, null, null, [new(new() { ["text"] = "x" }, 1)]), JsonOptions);
        Assert.Equal(HttpStatusCode.NotFound, again.StatusCode);
    }

    [Fact]
    public async Task ThePreviewShowsTheLabelThatPrints()
    {
        var response = await _client.PostAsJsonAsync("/api/print-jobs/quick/preview", new QuickPreviewRequest(Label("Pump 3"), null), JsonOptions);
        var preview = (await response.Content.ReadFromJsonAsync<QuickPreviewResponse>(JsonOptions))!;
        var job = await PrintAsync("Pump 3");
        var printed = await _client.GetByteArrayAsync(job.Items[0].PreviewUrl);

        using var image = SKBitmap.Decode(Convert.FromBase64String(preview.Image));
        Assert.InRange(image.Width, (double)preview.WidthMm / 25.4 * 300 - 1, (double)preview.WidthMm / 25.4 * 300 + 1);
        Assert.Equal(12, preview.HeightMm);
        Assert.True(preview.FontSize > 15);
        Assert.Equal("", preview.MissingCharacters);
        Assert.Equal(printed, Convert.FromBase64String(preview.Image));
    }

    [Fact]
    public async Task WhatCantBePrinted_IsRefusedWithTheReason()
    {
        var preview = await _client.PostAsJsonAsync("/api/print-jobs/quick/preview", new QuickPreviewRequest(Label(" "), null), JsonOptions);
        var empty = await _client.PostAsJsonAsync("/api/print-jobs/quick", new QuickPrintRequest(null, null, null), JsonOptions);
        var none = await _client.PostAsJsonAsync("/api/print-jobs/quick", new QuickPrintRequest(Label("x"), null, null, 0), JsonOptions);
        var nowhere = await _client.PostAsJsonAsync("/api/print-jobs/quick", new QuickPrintRequest(Label("x"), int.MaxValue, null), JsonOptions);

        Assert.All([preview, empty, none, nowhere], response => Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode));
        Assert.Contains("Enter a text", await preview.Content.ReadAsStringAsync());
        Assert.Contains("Enter a text", await empty.Content.ReadAsStringAsync());
        Assert.Contains("Quantity", await none.Content.ReadAsStringAsync());
        Assert.Contains("was not found", await nowhere.Content.ReadAsStringAsync());
    }

    [Fact]
    public async Task AFailedQuickPrint_CanBePrintedAgain()
    {
        var printer = await CreateUsbPrinterAsync();
        factory.UsbPort.BeforeSend = _ => Task.FromResult<string?>("The tape has run out.");

        try
        {
            var failed = await PrintAsync("Pump 3", printer.Id);
            Assert.Equal("Failed", failed.Status);
            factory.UsbPort.BeforeSend = null;

            var response = await _client.PostAsync($"/api/print-jobs/{failed.Id}/reprint-unprinted", null);
            Assert.Equal(HttpStatusCode.Created, response.StatusCode);
            var reprint = await WaitUntilFinishedAsync((await response.Content.ReadFromJsonAsync<PrintJobResponse>(JsonOptions))!.Id);

            Assert.Equal("Completed", reprint.Status);
            Assert.True(reprint.QuickPrint);
            Assert.Equal("Pump 3", reprint.Items[0].FieldValues["text"]);
        }
        finally
        {
            factory.UsbPort.BeforeSend = null;
        }
    }

    [Fact]
    public async Task DeletingTheJob_RemovesTheText_AndTheStatisticsKeepTheTape()
    {
        const string secret = "Top secret quick print";
        var job = await PrintAsync(secret, quantity: 500);
        var before = (await _client.GetFromJsonAsync<DashboardStatsResponse>("/api/stats", JsonOptions))!;

        Assert.Equal(HttpStatusCode.NoContent, (await _client.DeleteAsync($"/api/print-jobs/{job.Id}")).StatusCode);

        var after = (await _client.GetFromJsonAsync<DashboardStatsResponse>("/api/stats", JsonOptions))!;
        Assert.Equal(before.TotalPrintedLengthMm, after.TotalPrintedLengthMm);
        Assert.NotEqual("Quick print", after.MostPrintedTemplateName);

        using var scope = factory.Services.CreateScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        Assert.False(await db.TemplateVersions.AnyAsync(version => version.EditorJson.Contains(secret)));
        Assert.False(await db.PrintJobItems.AnyAsync(item => item.FieldValuesJson.Contains(secret)));
    }

    // A static text, a field with a default, and a barcode that shares the field.
    private const string DesignJson =
        """
        {"formatVersion":1,"widthMm":40,"heightMm":12,"media":"tze-12","objects":[
         {"id":"a","type":"text","x":1,"y":1,"width":20,"height":4,"text":"Design secret","fontSize":7,"fontFamily":"Inter"},
         {"id":"b","type":"dynamicField","x":1,"y":5,"width":20,"height":5,"fieldName":"port","fontSize":9,"fontFamily":"Inter"},
         {"id":"c","type":"barcode","x":25,"y":1,"width":10,"height":10,"symbology":"qr","data":"","fieldName":"port"}]}
        """;

    private static LabelDesign Design(params TemplateFieldDto[] fields) =>
        new(40, 12, DesignJson, fields.Length > 0 ? [.. fields] : [new TemplateFieldDto("port", "Port", null, true)]);

    private async Task<PrintJobResponse> PrintDesignAsync(PrintDesignRequest request)
    {
        var response = await _client.PostAsJsonAsync("/api/print-jobs/design", request, JsonOptions);
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        return await WaitUntilFinishedAsync((await response.Content.ReadFromJsonAsync<PrintJobResponse>(JsonOptions))!.Id);
    }

    [Fact]
    public async Task ADesign_PrintsLikeItsTemplate_WithoutBeingSaved()
    {
        var design = Design();
        var template = await (await _client.PostAsJsonAsync(
            "/api/templates",
            new CreateTemplateRequest($"Design-{Guid.NewGuid():N}", null, null, null, 40, 12, DesignJson, [.. design.Fields!]),
            JsonOptions)).Content.ReadFromJsonAsync<TemplateDetailResponse>(JsonOptions);
        var templatesBefore = (await _client.GetFromJsonAsync<List<TemplateSummaryResponse>>("/api/templates", JsonOptions))!.Count;
        var printer = await CreateUsbPrinterAsync();

        List<PrintJobItemRequest> items =
        [
            new(new() { ["port"] = "1" }, 1),
            new(new() { ["port"] = "2" }, 3),
            new(null, 1, new LabelStrip(45, 2, 3, [new() { ["port"] = "3" }, new() { ["port"] = "4" }]))
        ];

        async Task<byte[]> SentAsync(Func<Task<PrintJobResponse>> print)
        {
            var before = factory.UsbPort.Sent.Count;
            Assert.Equal("Completed", (await print()).Status);
            return [.. factory.UsbPort.Sent.Skip(before).SelectMany(data => data)];
        }

        var asDesign = await SentAsync(() => PrintDesignAsync(new PrintDesignRequest(design, printer.Id, null, items)));
        var asTemplate = await SentAsync(async () =>
        {
            var response = await _client.PostAsJsonAsync(
                "/api/print-jobs", new CreatePrintJobRequest(template!.Id, printer.Id, null, items), JsonOptions);
            return await WaitUntilFinishedAsync((await response.Content.ReadFromJsonAsync<PrintJobResponse>(JsonOptions))!.Id);
        });

        Assert.NotEmpty(asDesign);
        Assert.Equal(asTemplate, asDesign);
        Assert.Equal(
            templatesBefore, (await _client.GetFromJsonAsync<List<TemplateSummaryResponse>>("/api/templates", JsonOptions))!.Count);

        // The preview and the check answer the same as well.
        foreach (var strip in new[] { null, items[2].Strip })
        {
            var values = new Dictionary<string, string> { ["port"] = "7" };
            var ofDesign = await _client.PostAsJsonAsync(
                "/api/print-jobs/design/preview", new PreviewDesignRequest(design, values, null, strip), JsonOptions);
            var ofTemplate = await _client.PostAsJsonAsync(
                $"/api/templates/{template!.Id}/preview", new PreviewRequest(values, null, strip), JsonOptions);
            Assert.Equal("image/png", ofDesign.Content.Headers.ContentType!.MediaType);
            Assert.Equal(await ofTemplate.Content.ReadAsByteArrayAsync(), await ofDesign.Content.ReadAsByteArrayAsync());
        }

        List<Dictionary<string, string>?> rows = [new() { ["port"] = "1" }, new(), null];
        var check = await _client.PostAsJsonAsync("/api/print-jobs/design/check-rows", new CheckDesignRowsRequest(design, rows), JsonOptions);
        var results = (await check.Content.ReadFromJsonAsync<CheckRowsResponse>(JsonOptions))!.Rows;
        Assert.Empty(results[0].Errors);
        Assert.Contains("required", Assert.Single(results[1].Errors));
        Assert.Contains("required", Assert.Single(results[2].Errors));
    }

    [Fact]
    public async Task SeveralTexts_PrintOnTheLayoutMadeForThem()
    {
        List<string?> texts = ["Port 1", "Port 1000"];
        var response = await _client.PostAsJsonAsync(
            "/api/print-jobs/quick/layout", new QuickLayoutRequest(Label(null), texts), JsonOptions);
        var layout = (await response.Content.ReadFromJsonAsync<QuickLayoutResponse>(JsonOptions))!;

        Assert.Equal("text", Assert.Single(layout.Design.Fields!).Name);
        var job = await PrintDesignAsync(new PrintDesignRequest(
            layout.Design, null, null, [.. texts.Select(text => new PrintJobItemRequest(new() { ["text"] = text! }, 1))]));

        Assert.Equal("Completed", job.Status);
        Assert.True(job.QuickPrint);
        var sizes = new List<(int, int)>();
        foreach (var item in job.Items)
        {
            using var image = SKBitmap.Decode(await _client.GetByteArrayAsync(item.PreviewUrl));
            sizes.Add((image.Width, image.Height));
        }
        Assert.Equal(sizes[0], sizes[1]);
    }

    [Fact]
    public async Task ADesignThatCantBeUsed_IsRefusedWithTheReason()
    {
        async Task RefusedAsync(LabelDesign? design, string reason)
        {
            foreach (var (path, body) in new (string, object)[]
            {
                ("design", new PrintDesignRequest(design, null, null, [new(new() { ["port"] = "1" }, 1)])),
                ("design/preview", new PreviewDesignRequest(design)),
                ("design/check-rows", new CheckDesignRowsRequest(design, []))
            })
            {
                var response = await _client.PostAsJsonAsync($"/api/print-jobs/{path}", body, JsonOptions);
                Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
                Assert.Contains(reason, await response.Content.ReadAsStringAsync());
            }
        }

        var field = new TemplateFieldDto("port", null, null, false);
        await RefusedAsync(null, "missing");
        await RefusedAsync(Design() with { WidthMm = 0.001m }, "larger than zero");
        await RefusedAsync(Design() with { HeightMm = 100_000 }, "at most");
        await RefusedAsync(Design() with { EditorJson = null }, "read");
        await RefusedAsync(Design() with { EditorJson = "{" }, "read");
        await RefusedAsync(Design(field, field), "two fields");
        await RefusedAsync(Design(field with { Name = " " }), "needs a name");
        await RefusedAsync(Design(field with { DefaultValue = new string('x', 501) }), "too long");
    }

    [Fact]
    public async Task DeletingTheLastJobOfADesign_RemovesItsTexts()
    {
        var secret = $"Secret {Guid.NewGuid():N}";
        var design = new LabelDesign(
            40, 12, DesignJson.Replace("Design secret", secret), [new TemplateFieldDto("port", secret, secret, true)]);
        var printer = await CreateUsbPrinterAsync();
        factory.UsbPort.BeforeSend = _ => Task.FromResult<string?>("The tape has run out.");
        PrintJobResponse failed;

        try
        {
            failed = await PrintDesignAsync(new PrintDesignRequest(design, printer.Id, null, [new(null, 1)]));
        }
        finally
        {
            factory.UsbPort.BeforeSend = null;
        }

        var response = await _client.PostAsync($"/api/print-jobs/{failed.Id}/reprint-unprinted", null);
        var reprint = await WaitUntilFinishedAsync((await response.Content.ReadFromJsonAsync<PrintJobResponse>(JsonOptions))!.Id);
        Assert.Equal("Completed", reprint.Status);

        async Task<bool> KeptAsync()
        {
            using var scope = factory.Services.CreateScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var inDesign = await db.TemplateVersions.AnyAsync(version => version.EditorJson.Contains(secret));
            Assert.Equal(inDesign, await db.TemplateFields.AnyAsync(field => field.DefaultValue == secret || field.Label == secret));
            return inDesign;
        }

        // The second job prints the same label, so it is needed until that one is gone too.
        await _client.DeleteAsync($"/api/print-jobs/{failed.Id}");
        Assert.True(await KeptAsync());
        await _client.DeleteAsync($"/api/print-jobs/{reprint.Id}");
        Assert.False(await KeptAsync());
    }

    [Fact]
    public async Task ADataFile_MatchesTheFieldsOfADesign()
    {
        async Task<HttpResponseMessage> ParseAsync(string? fields)
        {
            using var form = new MultipartFormDataContent { { new ByteArrayContent("Port;Room\n1;Lab\n2;Office"u8.ToArray()), "file", "ports.csv" } };
            if (fields is not null) form.Add(new StringContent(fields), "fields");
            return await _client.PostAsync("/api/print-data/parse", form);
        }

        var data = await (await ParseAsync("""[{"name":"port","label":null,"defaultValue":null,"required":true}]"""))
            .Content.ReadFromJsonAsync<JsonElement>(JsonOptions);
        Assert.Equal(0, data.GetProperty("fields").GetProperty("port").GetInt32());

        foreach (var wrong in new[] { null, "[", "null", """[{"label":"x"}]""", "[null]" })
        {
            Assert.Equal(HttpStatusCode.BadRequest, (await ParseAsync(wrong)).StatusCode);
        }
    }

    [Fact]
    public async Task NoTemplateCanCallItselfAQuickPrint()
    {
        var created = await (await _client.PostAsJsonAsync(
            "/api/templates",
            new CreateTemplateRequest($"Quick-{Guid.NewGuid():N}", null, null, null, 40, 12, """{"objects":[]}""", null),
            JsonOptions)).Content.ReadFromJsonAsync<TemplateDetailResponse>(JsonOptions);

        foreach (var status in new[] { "QuickPrint", "3" })
        {
            var response = await _client.PutAsJsonAsync(
                $"/api/templates/{created!.Id}", new UpdateTemplateMetadataRequest(created.Name, null, null, null, status), JsonOptions);
            Assert.Equal(HttpStatusCode.BadRequest, response.StatusCode);
        }
    }

    [Fact]
    public async Task WithAccounts_ItNeedsOne_AndTheJobIsOnlyItsOwn()
    {
        HttpClient NewClient()
        {
            var client = factory.CreateClient();
            client.DefaultRequestHeaders.Add(AuthSetup.CsrfHeader, "Tapeory");
            return client;
        }

        async Task RemoveAccountsAsync()
        {
            using var scope = factory.Services.CreateScope();
            await scope.ServiceProvider.GetRequiredService<AppDbContext>().Users.ExecuteDeleteAsync();
            factory.Services.GetRequiredService<UserDirectory>().Reset();
        }

        await RemoveAccountsAsync();

        try
        {
            var admin = NewClient();
            await admin.PostAsJsonAsync("/api/auth/first-user", new FirstUserRequest("quick-admin", "The Admin", "admin password"));

            async Task<HttpClient> UserAsync(string name)
            {
                var created = await (await admin.PostAsJsonAsync("/api/users", new CreateUserRequest(name, name, "User")))
                    .Content.ReadFromJsonAsync<TemporaryPasswordResponse>(JsonOptions);
                var client = NewClient();
                await client.PostAsJsonAsync("/api/auth/login", new LoginRequest(name, created!.TemporaryPassword, false));
                await client.PutAsJsonAsync("/api/auth/password", new ChangePasswordRequest(created.TemporaryPassword, "a new password"));
                return client;
            }

            var ada = await UserAsync("quick-ada");
            var grace = await UserAsync("quick-grace");
            var job = await PrintAsync("Ada's label", client: ada);

            Assert.Equal("quick-ada", job.PrintedBy);
            Assert.Equal(HttpStatusCode.NotFound, (await grace.GetAsync($"/api/print-jobs/{job.Id}")).StatusCode);
            Assert.Equal(HttpStatusCode.NotFound, (await grace.PostAsync($"/api/print-jobs/{job.Id}/reprint-unprinted", null)).StatusCode);

            var anonymous = NewClient();
            Assert.Equal(
                HttpStatusCode.Unauthorized,
                (await anonymous.PostAsJsonAsync("/api/print-jobs/quick", new QuickPrintRequest(Label("x"), null, null), JsonOptions)).StatusCode);
            Assert.Equal(
                HttpStatusCode.Unauthorized,
                (await anonymous.PostAsJsonAsync("/api/print-jobs/quick/preview", new QuickPreviewRequest(Label("x"), null), JsonOptions)).StatusCode);
        }
        finally
        {
            await RemoveAccountsAsync();
        }
    }
}
