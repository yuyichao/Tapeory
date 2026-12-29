using System.Buffers.Text;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using Microsoft.AspNetCore.Authentication;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using Tapeory.Api.Data;
using Tapeory.Api.Data.Entities;
using Tapeory.Api.Setup;

namespace Tapeory.Api.Auth;

/// <summary>
/// Access tokens: <c>Authorization: Bearer tapeory_…</c> signs a request in as the account the
/// token belongs to. Only for what guests can be allowed to do, designing and printing labels (see
/// <see cref="AllowGuestsAttribute"/>), and without an administrator's rights.
/// </summary>
public static class ApiTokens
{
    public const string Scheme = "ApiToken";

    /// <summary>Starts every token, so that it can be recognised, and told apart from what a proxy
    /// in front of Tapeory may send.</summary>
    public const string Prefix = "tapeory_";

    private const string HeaderStart = "Bearer ";

    public static string New() => Prefix + Base64Url.EncodeToString(RandomNumberGenerator.GetBytes(32));

    /// <summary>A token is random and long, so unlike a password it needs no slow hash.</summary>
    public static string Hash(string token) => Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(token)));

    /// <summary>The token a request came with, valid or not.</summary>
    public static string? In(HttpRequest request)
    {
        var header = request.Headers.Authorization.ToString();
        return header.StartsWith(HeaderStart + Prefix, StringComparison.OrdinalIgnoreCase) ? header[HeaderStart.Length..].Trim() : null;
    }
}

public sealed class ApiTokenHandler(IOptionsMonitor<AuthenticationSchemeOptions> options, ILoggerFactory logger, UrlEncoder encoder)
    : AuthenticationHandler<AuthenticationSchemeOptions>(options, logger, encoder)
{
    // Saves a write per request while a script is busy.
    private static readonly TimeSpan LastUsedPrecision = TimeSpan.FromMinutes(1);

    /// <summary>Whether a token is good for this endpoint at all.</summary>
    private bool IsForTokens => Context.GetEndpoint()?.Metadata.GetMetadata<AllowGuestsAttribute>() is not null;

    protected override async Task<AuthenticateResult> HandleAuthenticateAsync()
    {
        if (ApiTokens.In(Request) is not { } token || !Context.RequestServices.GetRequiredService<DatabaseConfigStore>().IsConfigured)
        {
            return AuthenticateResult.NoResult();
        }

        if (!IsForTokens)
        {
            return AuthenticateResult.Fail("Not an endpoint for access tokens.");
        }

        var db = Context.RequestServices.GetRequiredService<AppDbContext>();
        var hash = ApiTokens.Hash(token);
        var found = await db.ApiTokens.AsNoTracking().Include(entry => entry.User)
            .SingleOrDefaultAsync(entry => entry.TokenHash == hash, Context.RequestAborted);

        if (found?.User is not { Disabled: false, MustChangePassword: false } user)
        {
            return AuthenticateResult.Fail("Unknown token, or its account can't be used.");
        }

        var now = Context.RequestServices.GetRequiredService<TimeProvider>().GetUtcNow();

        if (found.LastUsedAt is null || now - found.LastUsedAt > LastUsedPrecision)
        {
            await db.ApiTokens.Where(entry => entry.Id == found.Id)
                .ExecuteUpdateAsync(setters => setters.SetProperty(entry => entry.LastUsedAt, now), Context.RequestAborted);
        }

        // Never an administrator: the token would then also reach everyone's private templates.
        return AuthenticateResult.Success(new AuthenticationTicket(AuthClaims.For(user, UserRole.User, ApiTokens.Scheme), ApiTokens.Scheme));
    }

    protected override Task HandleChallengeAsync(AuthenticationProperties properties) => IsForTokens
        ? AuthSetup.WriteProblem(
            Context, StatusCodes.Status401Unauthorized,
            "This access token isn't valid. It may have been deleted, or its account disabled or waiting for a new password.")
        : HandleForbiddenAsync(properties);

    protected override Task HandleForbiddenAsync(AuthenticationProperties properties) =>
        AuthSetup.WriteProblem(Context, StatusCodes.Status403Forbidden, "Access tokens can only design and print labels.");
}
