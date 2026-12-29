using Tapeory.Api.Auth;
using Tapeory.Api.Desktop;
using Tapeory.Api.Settings;
using Tapeory.Api.Setup;

namespace Tapeory.Api.Agents;

/// <summary>
/// How to print over HTTP, for scripts and agents that have never seen Tapeory: <c>/llms.txt</c>, a
/// text anyone can read, also before signing in, as it says how to do that here. The web UI's HTML
/// and every refused request point to it.
/// </summary>
public static class AgentGuide
{
    public const string Path = "/llms.txt";

    private const string AccessPlaceholder = "{{access}}";

    private static readonly Lazy<string> Text = new(() =>
    {
        using var stream = typeof(AgentGuide).Assembly.GetManifestResourceStream("Tapeory.Api.Agents.guide.md")!;
        using var reader = new StreamReader(stream);
        return reader.ReadToEnd().ReplaceLineEndings("\n");
    });

    public static void MapAgentGuide(this WebApplication app) =>
        app.MapMethods(Path, [HttpMethods.Get, HttpMethods.Head], async (HttpContext http, DatabaseConfigStore database, UserDirectory users, AppSettingsService settings) =>
        {
            var access = !database.IsConfigured ? NotSetUp
                : !await users.HasUsersAsync(http.RequestAborted) ? Open
                : await settings.IsGuestPrintingAllowedAsync(http.RequestAborted) ? Guests
                : TokenNeeded;

            // It changes with the settings. Plain text, as browsers download Markdown instead of showing it.
            http.Response.Headers.CacheControl = "no-cache";
            return Results.Text(Text.Value.Replace(AccessPlaceholder, access), "text/plain; charset=utf-8");
        }).AllowAnonymous();

    /// <summary>What a refused request says besides its reason. The desktop app has no guide.</summary>
    public static Dictionary<string, object?>? Hint(HttpContext context) =>
        DesktopGuard.IsDesktop(context.RequestServices.GetRequiredService<IConfiguration>())
            ? null
            : new Dictionary<string, object?> { ["help"] = context.Request.PathBase + Path };

    private const string NotSetUp =
        "**Right now this server isn't set up yet.** A person has to open it in a browser first; until then the API answers 503.";

    private const string Open =
        "**Right now this server is open: no sign-in is needed.** Leave the `Authorization` header out.";

    private const string Guests =
        """
        **Right now this server lets anyone print without signing in**, as a guest. Leave the
        `Authorization` header out, or send a token to print as its account instead.

        As a guest, keep cookies between requests (`curl -c cookies.txt -b cookies.txt`): they are what
        lets you follow the job you sent and change the template you made. Guests see public templates
        only, and everything they make is public.
        """;

    private const string TokenNeeded =
        """
        **Right now this server needs an access token for every request.** Without one it answers 401.
        If you have none, ask the person you work for; don't ask for their password.
        """;
}
