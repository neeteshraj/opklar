using System.Net;
using System.Text.Json.Serialization;
using System.Threading.Channels;

namespace Opklar;

public sealed record TrackedEvent(
    [property: JsonPropertyName("event_name")] string EventName,
    [property: JsonPropertyName("anonymous_id")] string? AnonymousId = null,
    [property: JsonPropertyName("user_id")] string? UserId = null,
    [property: JsonPropertyName("properties")] IReadOnlyDictionary<string, object>? Properties = null)
{
    [JsonPropertyName("event_id")] public Guid EventId { get; } = Guid.NewGuid();
    [JsonPropertyName("timestamp")] public DateTime Timestamp { get; } = DateTime.UtcNow;
}

/// <summary>Queues events in memory and sends them in batches from a background service.</summary>
public sealed class OpklarClient(IHttpClientFactory http, ILogger<OpklarClient> logger) : BackgroundService
{
    public const string HttpClientName = "opklar";
    private const int MaxBatch = 500;
    private static readonly System.Text.Json.JsonSerializerOptions Json = new() { DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull };

    private readonly Channel<TrackedEvent> _queue = Channel.CreateBounded<TrackedEvent>(
        new BoundedChannelOptions(10_000) { FullMode = BoundedChannelFullMode.DropOldest, SingleReader = true });

    /// <summary>Never blocks and never throws.</summary>
    public void Track(TrackedEvent e) => _queue.Writer.TryWrite(e);

    protected override async Task ExecuteAsync(CancellationToken stopping)
    {
        var batch = new List<TrackedEvent>(MaxBatch);
        var failures = 0;
        while (true)
        {
            // Let a batch build up. On shutdown this returns at once and the queue is drained.
            var delay = TimeSpan.FromSeconds(Math.Min(Math.Pow(2, failures), 30));
            await Task.Delay(delay, stopping).ConfigureAwait(ConfigureAwaitOptions.SuppressThrowing);
            while (true)
            {
                while (batch.Count < MaxBatch && _queue.Reader.TryRead(out var e)) batch.Add(e);
                if (batch.Count == 0) break;
                // A failed batch is kept and resent with the same event_ids, so nothing is counted twice.
                if (!await SendAsync(batch)) { failures = Math.Min(failures + 1, 10); break; }
                batch.Clear();
                failures = 0;
            }
            if (!stopping.IsCancellationRequested) continue;
            if (batch.Count > 0) logger.LogWarning("Opklar unreachable at shutdown, events lost");
            return;
        }
    }

    /// <returns>False means "try again later".</returns>
    private async Task<bool> SendAsync(List<TrackedEvent> events)
    {
        try
        {
            using var client = http.CreateClient(HttpClientName);
            using var res = await client.PostAsJsonAsync(
                "/v1/events/batch", new { batch_id = Guid.NewGuid(), sent_at = DateTime.UtcNow, events }, Json);
            if (res.StatusCode is HttpStatusCode.Unauthorized or HttpStatusCode.TooManyRequests || (int)res.StatusCode >= 500) return false;
            if (res.StatusCode != HttpStatusCode.Accepted)
                logger.LogError("Batch refused ({Status}): {Body}", res.StatusCode, await res.Content.ReadAsStringAsync());
            return true;
        }
        catch (Exception e) when (e is HttpRequestException or TaskCanceledException)
        {
            return false;
        }
    }
}

public static class OpklarExtensions
{
    public static IServiceCollection AddOpklar(this IServiceCollection services, Uri url, string apiKey)
    {
        services.AddHttpClient(OpklarClient.HttpClientName, c =>
        {
            c.BaseAddress = url;
            c.Timeout = TimeSpan.FromSeconds(10);
            c.DefaultRequestHeaders.Add("X-API-Key", apiKey);
        });
        services.AddSingleton<OpklarClient>();
        return services.AddHostedService(p => p.GetRequiredService<OpklarClient>());
    }
}
