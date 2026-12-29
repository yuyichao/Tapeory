using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Tapeory.Api.Auth;
using Tapeory.Api.Data;
using Tapeory.Api.Data.Entities;

namespace Tapeory.Api.Controllers;

public sealed record CreateApiTokenRequest(string? Name);

public sealed record ApiTokenResponse(int Id, string Name, DateTimeOffset CreatedAt, DateTimeOffset? LastUsedAt);

/// <param name="Token">The token itself, which is only shown this once.</param>
public sealed record NewApiTokenResponse(ApiTokenResponse Details, string Token);

/// <summary>The signed-in account's access tokens (see <see cref="ApiTokens"/>). A token can't
/// manage tokens.</summary>
[ApiController]
[Route("api/auth/tokens")]
public sealed class ApiTokensController(AppDbContext db, TimeProvider time) : ControllerBase
{
    private const int MaxNameLength = 100;
    private const int MaxTokens = 50;

    [HttpGet]
    public async Task<IActionResult> List(CancellationToken cancellationToken)
    {
        var userId = AuthClaims.UserId(User);
        var tokens = await db.ApiTokens.AsNoTracking()
            .Where(token => userId != null && token.UserId == userId)
            .OrderBy(token => token.Id)
            .ToListAsync(cancellationToken);

        return Ok(tokens.Select(ToResponse));
    }

    [HttpPost]
    public async Task<IActionResult> Create(CreateApiTokenRequest request, CancellationToken cancellationToken)
    {
        if (AuthClaims.UserId(User) is not { } userId)
        {
            return Problem(title: "An access token belongs to an account. There are none yet, and none is needed to print.", statusCode: StatusCodes.Status409Conflict);
        }

        var name = request.Name?.Trim();

        if (string.IsNullOrEmpty(name) || name.Length > MaxNameLength)
        {
            return Problem(title: $"Enter a name of at most {MaxNameLength} characters.", statusCode: StatusCodes.Status400BadRequest);
        }

        if (await db.ApiTokens.CountAsync(token => token.UserId == userId, cancellationToken) >= MaxTokens)
        {
            return Problem(title: $"An account can have {MaxTokens} access tokens. Delete one first.", statusCode: StatusCodes.Status409Conflict);
        }

        var secret = ApiTokens.New();
        var created = new ApiToken { UserId = userId, Name = name, TokenHash = ApiTokens.Hash(secret), CreatedAt = time.GetUtcNow() };
        db.ApiTokens.Add(created);
        await db.SaveChangesAsync(cancellationToken);

        Response.Headers.CacheControl = "no-store";
        return Ok(new NewApiTokenResponse(ToResponse(created), secret));
    }

    /// <summary>Deletes a token, which ends its use at once.</summary>
    [HttpDelete("{id:int}")]
    public async Task<IActionResult> Delete(int id, CancellationToken cancellationToken)
    {
        var userId = AuthClaims.UserId(User);
        var deleted = await db.ApiTokens
            .Where(token => userId != null && token.Id == id && token.UserId == userId)
            .ExecuteDeleteAsync(cancellationToken);

        return deleted > 0 ? NoContent() : NotFound();
    }

    private static ApiTokenResponse ToResponse(ApiToken token) => new(token.Id, token.Name, token.CreatedAt, token.LastUsedAt);
}
