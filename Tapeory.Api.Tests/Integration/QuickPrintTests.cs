using System.Net;
using System.Net.Http.Json;
using System.Text.Json;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using SkiaSharp;
using Tapeory.Api.Auth;
using Tapeory.Api.Data;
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
