namespace Tapeory.Api.Data.Entities;

/// <summary>An access token: lets a script or an agent design and print labels as an account,
/// without its password. Only a hash of it is kept.</summary>
public sealed class ApiToken
{
    public int Id { get; set; }

    public int UserId { get; set; }

    public User? User { get; set; }

    /// <summary>What it is for, chosen by the account.</summary>
    public required string Name { get; set; }

    /// <summary>SHA-256 of the token, in hex.</summary>
    public required string TokenHash { get; set; }

    public DateTimeOffset CreatedAt { get; set; } = DateTimeOffset.UtcNow;

    public DateTimeOffset? LastUsedAt { get; set; }
}
