using System.Net;
using System.Net.Http.Headers;
using System.Net.Http.Json;
using System.Text.Json;
using System.Text.RegularExpressions;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Routing;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Tapeory.Api.Auth;
using Tapeory.Api.Controllers;
using Tapeory.Api.Data;
using Tapeory.Api.Data.Entities;
using Tapeory.Api.Printers;
using Tapeory.Api.PrintJobs;
using Tapeory.Api.Settings;
using Tapeory.Api.Templates;

namespace Tapeory.Api.Tests.Integration;

/// <summary>
/// Printing without the web UI: the guide at /llms.txt and access tokens. Like
/// <see cref="AuthTests"/>, each test removes its accounts (and the setting) again.
/// </summary>
[Collection(IntegrationTestCollection.Name)]
public sealed class AgentAccessTests(TapeoryWebApplicationFactory factory) : IAsyncLifetime
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public Task InitializeAsync() => CleanUpAsync();

    public Task DisposeAsync() => CleanUpAsync();

    private async Task CleanUpAsync()
    {
        await InDatabaseAsync(async db =>
        {
            await db.Users.ExecuteDeleteAsync();
            await db.ApplicationSettings.Where(s => s.Key == AppSettingsService.GuestPrintingKey).ExecuteDeleteAsync();
        });
        factory.Services.GetRequiredService<UserDirectory>().Reset();
    }

    private async Task InDatabaseAsync(Func<AppDbContext, Task> action)
    {
        using var scope = factory.Services.CreateScope();
        await action(scope.ServiceProvider.GetRequiredService<AppDbContext>());
    }

    private async Task<HttpClient> AdminAsync()
    {
        var admin = factory.CreateClient();
        admin.DefaultRequestHeaders.Add(AuthSetup.CsrfHeader, "Tapeory");
        var response = await admin.PostAsJsonAsync(
            "/api/auth/first-user", new FirstUserRequest($"admin-{Guid.NewGuid():N}"[..20], "The Admin", "correct horse battery"));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return admin;
    }

    private static async Task<NewApiTokenResponse> TokenAsync(HttpClient account, string name = "Label robot")
    {
        var response = await account.PostAsJsonAsync("/api/auth/tokens", new CreateApiTokenRequest(name));
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        return (await response.Content.ReadFromJsonAsync<NewApiTokenResponse>(JsonOptions))!;
    }

    private HttpClient ClientWith(string token)
    {
        var client = factory.CreateClient();
        client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", token);
        return client;
    }

    private static async Task<HttpStatusCode> StatusAsync(HttpClient client, string url) => (await client.GetAsync(url)).StatusCode;

    [Fact]
    public async Task Guide_IsPublic_AndSaysHowToGetInRightNow()
    {
        var anyone = factory.CreateClient();

        var response = await anyone.GetAsync("/llms.txt");
        Assert.Equal(HttpStatusCode.OK, response.StatusCode);
        Assert.Equal("text/plain", response.Content.Headers.ContentType!.MediaType);
        var open = await response.Content.ReadAsStringAsync();
        Assert.StartsWith("# Tapeory", open);
        Assert.Contains("no sign-in is needed", open);
        Assert.DoesNotContain("{{access}}", open);
        Assert.Equal(HttpStatusCode.OK, (await anyone.SendAsync(new HttpRequestMessage(HttpMethod.Head, "/llms.txt"))).StatusCode);

        var admin = await AdminAsync();
        Assert.Contains("needs an access token for every request", await anyone.GetStringAsync("/llms.txt"));

        await admin.PutAsJsonAsync("/api/settings", new { guestPrinting = true });
        Assert.Contains("lets anyone print without signing in", await anyone.GetStringAsync("/llms.txt"));
    }

    [Fact]
    public async Task RefusedRequests_PointToTheGuide()
    {
        var admin = await AdminAsync();

        async Task<string?> HelpAsync(HttpClient client, HttpStatusCode expected, string url)
        {
            var response = await client.GetAsync(url);
            Assert.Equal(expected, response.StatusCode);
            return (await response.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("help").GetString();
        }

        Assert.Equal("/llms.txt", await HelpAsync(factory.CreateClient(), HttpStatusCode.Unauthorized, "/api/printers"));
        Assert.Equal("/llms.txt", await HelpAsync(ClientWith("tapeory_wrong"), HttpStatusCode.Unauthorized, "/api/printers"));
        Assert.Equal("/llms.txt", await HelpAsync(ClientWith((await TokenAsync(admin)).Token), HttpStatusCode.Forbidden, "/api/users"));
    }

    [Fact]
    public async Task Token_PrintsAsItsAccount()
    {
        var admin = await AdminAsync();
        var token = await TokenAsync(admin);
        var agent = ClientWith(token.Token);

        var printed = await agent.PostAsJsonAsync(
            "/api/print-jobs/quick", new QuickPrintRequest(new QuickLabelRequest("Pump 3", 12), null, null), JsonOptions);
        Assert.Equal(HttpStatusCode.Created, printed.StatusCode);
        var job = (await printed.Content.ReadFromJsonAsync<PrintJobResponse>(JsonOptions))!;

        Assert.Equal("The Admin", job.PrintedBy);
        Assert.Equal(HttpStatusCode.OK, await StatusAsync(agent, $"/api/print-jobs/{job.Id}"));
        Assert.Contains((await admin.GetFromJsonAsync<List<PrintJobResponse>>("/api/print-jobs", JsonOptions))!, entry => entry.Id == job.Id);

        var listed = Assert.Single((await admin.GetFromJsonAsync<List<ApiTokenResponse>>("/api/auth/tokens", JsonOptions))!);
        Assert.Equal("Label robot", listed.Name);
        Assert.NotNull(listed.LastUsedAt);
    }

    [Fact]
    public async Task Token_OfAnAdministrator_DoesNotReachOthersPrivateTemplates()
    {
        var admin = await AdminAsync();
        var agent = ClientWith((await TokenAsync(admin)).Token);
        var created = await admin.PostAsJsonAsync("/api/users", new CreateUserRequest($"user-{Guid.NewGuid():N}"[..20], null, "User"));
        var user = (await created.Content.ReadFromJsonAsync<TemporaryPasswordResponse>(JsonOptions))!.User;

        async Task<int> TemplateAsync()
        {
            var response = await admin.PostAsJsonAsync(
                "/api/templates",
                new CreateTemplateRequest($"T-{Guid.NewGuid():N}", null, null, null, 40m, 12m, """{"objects":[]}""", null),
                JsonOptions);
            return (await response.Content.ReadFromJsonAsync<TemplateDetailResponse>(JsonOptions))!.Id;
        }

        var own = await TemplateAsync();
        var others = await TemplateAsync();
        await InDatabaseAsync(db => db.Templates.Where(template => template.Id == others)
            .ExecuteUpdateAsync(setters => setters.SetProperty(template => template.OwnerUserId, user.Id)));

        Assert.Equal(HttpStatusCode.OK, await StatusAsync(admin, $"/api/templates/{others}"));
        Assert.Equal(HttpStatusCode.OK, await StatusAsync(agent, $"/api/templates/{own}"));
        Assert.Equal(HttpStatusCode.NotFound, await StatusAsync(agent, $"/api/templates/{others}"));
    }

    /// <summary>Calls every endpoint: a token opens exactly what guests can be let into.</summary>
    [Fact]
    public async Task Token_GetsIntoNothingElse()
    {
        var admin = await AdminAsync();
        var token = await TokenAsync(admin);
        var agent = ClientWith(token.Token);
        var wrong = new List<string>();

        foreach (var endpoint in factory.Services.GetRequiredService<EndpointDataSource>().Endpoints.OfType<RouteEndpoint>()
            .Where(endpoint => endpoint.Metadata.GetMetadata<IAllowAnonymous>() is null))
        {
            var route = endpoint.RoutePattern.RawText!.TrimStart('/');
            var url = "/" + Regex.Replace(route, @"\{[^}]*\}", "999999");
            var allowed = endpoint.Metadata.GetMetadata<AllowGuestsAttribute>() is not null;

            foreach (var method in endpoint.Metadata.GetMetadata<HttpMethodMetadata>()?.HttpMethods ?? ["GET"])
            {
                var status = (await agent.SendAsync(new HttpRequestMessage(new HttpMethod(method), url))).StatusCode;

                if (allowed ? status is HttpStatusCode.Unauthorized or HttpStatusCode.Forbidden : status != HttpStatusCode.Forbidden)
                {
                    wrong.Add($"{method} {route}: {status}");
                }
            }
        }

        Assert.Empty(wrong);
        // Among others, it didn't delete itself or change the password.
        Assert.Equal(HttpStatusCode.OK, await StatusAsync(agent, "/api/printers"));
    }

    [Fact]
    public async Task Token_StopsWorking_WithoutBecomingAGuest()
    {
        var admin = await AdminAsync();
        await admin.PutAsJsonAsync("/api/settings", new { guestPrinting = true });
        var token = await TokenAsync(admin);
        var agent = ClientWith(token.Token);

        Task SetAsync(bool disabled, bool mustChange) => InDatabaseAsync(db => db.Users.ExecuteUpdateAsync(setters => setters
            .SetProperty(user => user.Disabled, disabled).SetProperty(user => user.MustChangePassword, mustChange)));

        Assert.Equal(HttpStatusCode.OK, await StatusAsync(factory.CreateClient(), "/api/printers"));
        Assert.Equal(HttpStatusCode.OK, await StatusAsync(agent, "/api/printers"));

        await SetAsync(disabled: true, mustChange: false);
        Assert.Equal(HttpStatusCode.Unauthorized, await StatusAsync(agent, "/api/printers"));
        await SetAsync(disabled: false, mustChange: true);
        Assert.Equal(HttpStatusCode.Unauthorized, await StatusAsync(agent, "/api/printers"));
        await SetAsync(disabled: false, mustChange: false);
        Assert.Equal(HttpStatusCode.OK, await StatusAsync(agent, "/api/printers"));

        Assert.Equal(HttpStatusCode.NoContent, (await admin.DeleteAsync($"/api/auth/tokens/{token.Details.Id}")).StatusCode);
        Assert.Equal(HttpStatusCode.Unauthorized, await StatusAsync(agent, "/api/printers"));
        Assert.Equal(HttpStatusCode.Unauthorized, await StatusAsync(ClientWith(ApiTokens.New()), "/api/printers"));
    }

    [Fact]
    public async Task Tokens_BelongToOneAccount_AndAreKeptAsAHash()
    {
        Assert.Equal(HttpStatusCode.Conflict, (await factory.CreateClient().PostAsJsonAsync("/api/auth/tokens", new CreateApiTokenRequest("x"))).StatusCode);

        var admin = await AdminAsync();
        Assert.Equal(HttpStatusCode.Unauthorized, await StatusAsync(factory.CreateClient(), "/api/auth/tokens"));
        Assert.Equal(HttpStatusCode.BadRequest, (await admin.PostAsJsonAsync("/api/auth/tokens", new CreateApiTokenRequest(" "))).StatusCode);

        var token = await TokenAsync(admin);
        Assert.StartsWith(ApiTokens.Prefix, token.Token);
        Assert.DoesNotContain(token.Token, await admin.GetStringAsync("/api/auth/tokens"));
        await InDatabaseAsync(async db => Assert.Equal(ApiTokens.Hash(token.Token), (await db.ApiTokens.SingleAsync()).TokenHash));

        // Another account neither sees nor deletes it.
        var created = await admin.PostAsJsonAsync("/api/users", new CreateUserRequest($"user-{Guid.NewGuid():N}"[..20], null, "User"));
        var other = (await created.Content.ReadFromJsonAsync<TemporaryPasswordResponse>(JsonOptions))!;
        var user = factory.CreateClient();
        user.DefaultRequestHeaders.Add(AuthSetup.CsrfHeader, "Tapeory");
        await user.PostAsJsonAsync("/api/auth/login", new LoginRequest(other.User.UserName, other.TemporaryPassword, false));
        await user.PutAsJsonAsync("/api/auth/password", new ChangePasswordRequest(other.TemporaryPassword, "another fine password"));
        Assert.Equal("[]", await user.GetStringAsync("/api/auth/tokens"));
        Assert.Equal(HttpStatusCode.NotFound, (await user.DeleteAsync($"/api/auth/tokens/{token.Details.Id}")).StatusCode);
    }

    /// <summary>Does what the guide says, with its own examples, as someone who only has the guide and
    /// a token.</summary>
    [Fact]
    public async Task Guide_ExamplesWork()
    {
        var admin = await AdminAsync();
        // Disabled, so that nothing is sent anywhere.
        var printer = (await (await admin.PostAsJsonAsync(
            "/api/printers",
            new CreatePrinterRequest($"P-{Guid.NewGuid():N}", "PT-P750W", "IpAddress", "127.0.0.1", 9100, null, null, null, null, false, Description: "On the bench"),
            JsonOptions)).Content.ReadFromJsonAsync<PrinterResponse>(JsonOptions))!;
        var agent = ClientWith((await TokenAsync(admin)).Token);
        var guide = await factory.CreateClient().GetStringAsync("/llms.txt");
        var blocks = Regex.Matches(guide, "```(?:json)?\n(.*?)```", RegexOptions.Singleline).Select(match => match.Groups[1].Value.Trim()).ToList();

        // The design from the guide goes into its request as a string.
        var design = blocks.Single(block => block.StartsWith('{') && block.Contains("\"objects\""));
        var fields = Regex.Match(guide, "\"fields\": (\\[\\{.*?\\}\\])").Groups[1].Value;
        var created = await agent.PostAsync("/api/templates", new StringContent(
            $$"""{"name":"Asset tag","widthMm":40,"heightMm":12,"fields":{{fields}},"editorJson":{{JsonSerializer.Serialize(design)}}}""",
            System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var assetTag = (await created.Content.ReadFromJsonAsync<TemplateDetailResponse>(JsonOptions))!;
        var preview = await agent.PostAsJsonAsync($"/api/templates/{assetTag.Id}/preview", new { fieldValues = new { asset = "A-0042" } });
        Assert.Equal("image/png", preview.Content.Headers.ContentType!.MediaType);

        // The same design without a template, and one made for a series of texts.
        async Task PrintDesignAsync(string label, object fieldValues)
        {
            var response = await agent.PostAsync("/api/print-jobs/design/preview", new StringContent(
                $$"""{"design":{{label}},"fieldValues":{{JsonSerializer.Serialize(fieldValues)}}}""", System.Text.Encoding.UTF8, "application/json"));
            Assert.Equal("image/png", response.Content.Headers.ContentType!.MediaType);
            response = await agent.PostAsync("/api/print-jobs/design", new StringContent(
                $$"""{"design":{{label}},"items":[{"fieldValues":{{JsonSerializer.Serialize(fieldValues)}},"quantity":1}]}""", System.Text.Encoding.UTF8, "application/json"));
            Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        }

        await PrintDesignAsync(
            $$"""{"widthMm":40,"heightMm":12,"fields":{{fields}},"editorJson":{{JsonSerializer.Serialize(design)}}}""", new { asset = "A-0042" });
        var layout = await agent.PostAsync("/api/print-jobs/quick/layout", new StringContent(
            Regex.Match(guide, "`(\\{\"label\".*?\"texts\".*?\\})`").Groups[1].Value.Replace("\"printerId\": 1", $"\"printerId\": {printer.Id}"),
            System.Text.Encoding.UTF8, "application/json"));
        Assert.Equal(HttpStatusCode.OK, layout.StatusCode);
        await PrintDesignAsync((await layout.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("design").GetRawText(), new { text = "Port 1" });

        // The template the other examples print has a field called "name".
        var named = await agent.PostAsJsonAsync("/api/templates", new CreateTemplateRequest(
            "Named", null, null, null, 40m, 12m, design.Replace("\"asset\"", "\"name\""), [new TemplateFieldDto("name", null, null, true)]), JsonOptions);
        var template = (await named.Content.ReadFromJsonAsync<TemplateDetailResponse>(JsonOptions))!;
        var requests = 0;
        var job = 0;

        foreach (var block in blocks.Where(block => Regex.IsMatch(block, "^(GET|POST) ") && !block.Contains("[...]")))
        {
            var lines = block.Split('\n', 2);
            var (method, path) = (lines[0].Split(' ')[0], lines[0].Split(' ')[1]);
            string Fill(string text) => text.Replace("{id}", template.Id.ToString()).Replace("{job}", job.ToString()).Replace("\"printerId\": 1", $"\"printerId\": {printer.Id}");
            var request = new HttpRequestMessage(new HttpMethod(method), Fill(path));

            if (lines.Length > 1)
            {
                request.Content = new StringContent(Fill(lines[1]), System.Text.Encoding.UTF8, "application/json");
            }

            var response = await agent.SendAsync(request);
            Assert.True(response.IsSuccessStatusCode, $"{lines[0]}: {(int)response.StatusCode} {await response.Content.ReadAsStringAsync()}");
            requests++;

            if (response.StatusCode == HttpStatusCode.Created)
            {
                job = (await response.Content.ReadFromJsonAsync<PrintJobResponse>(JsonOptions))!.Id;
            }
        }

        Assert.Equal(5, requests);

        // The cut settings, and every address and property it names.
        var cut = blocks.Single(block => block.Contains("cutEvery"));
        Assert.Null(Tapeory.Api.Printing.CutSettings.FromJson(cut)!.Problem(printer.CustomCut));
        var listed = (await agent.GetFromJsonAsync<JsonElement>("/api/printers")).EnumerateArray().Single(entry => entry.GetProperty("id").GetInt32() == printer.Id);
        Assert.Equal("On the bench", listed.GetProperty("description").GetString());
        foreach (var name in new[] { "isDefault", "enabled", "onThisComputer", "resolutions", "cutModes", "customCut" })
        {
            Assert.Contains($"`{name}`", guide);
            Assert.True(listed.TryGetProperty(name, out _), name);
        }

        foreach (var mode in Enum.GetValues<CutMode>().Where(mode => mode != CutMode.Custom))
        {
            Assert.Contains($"| `{mode}` |", guide);
        }

        Assert.All(Tapeory.Api.Barcodes.BarcodeEncoder.Symbologies.Keys, symbology => Assert.Contains($"`{symbology}`", guide));

        foreach (var path in Regex.Matches(guide, "`GET (/api/[^` ]*)`").Select(match => match.Groups[1].Value).Distinct())
        {
            var url = path.Replace("printers/{id}", $"printers/{printer.Id}").Replace("{id}", template.Id.ToString());
            Assert.Equal(HttpStatusCode.OK, await StatusAsync(agent, url));
        }

        Assert.Equal(HttpStatusCode.OK, await StatusAsync(agent, "/api/printers/print-area?widthMm=40&heightMm=12&media=tze-12"));
        Assert.Equal(HttpStatusCode.NoContent, (await agent.DeleteAsync($"/api/templates/{template.Id}")).StatusCode);
    }
}
