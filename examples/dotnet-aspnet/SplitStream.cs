using System.Buffers.Binary;
using System.Net;
using System.Numerics;
using System.Text;
using System.Text.Json.Serialization;
using System.Threading.Channels;

namespace SplitStream;

public static class Bucketing
{
    /// <summary>MurmurHash3_x86_32 with seed 0, over UTF-8.</summary>
    public static uint Murmur3(string text)
    {
        static uint Mix(uint k) => BitOperations.RotateLeft(k * 0xcc9e2d51, 15) * 0x1b873593;

        ReadOnlySpan<byte> data = Encoding.UTF8.GetBytes(text);
        var length = (uint)data.Length;
        uint h = 0;
        for (; data.Length >= 4; data = data[4..])
            h = BitOperations.RotateLeft(h ^ Mix(BinaryPrimitives.ReadUInt32LittleEndian(data)), 13) * 5 + 0xe6546b64;
        uint k = 0;
        for (var i = data.Length - 1; i >= 0; i--) k = (k << 8) | data[i];
        h ^= Mix(k);
        h ^= length;
        h = (h ^ (h >> 16)) * 0x85ebca6b;
        h = (h ^ (h >> 13)) * 0xc2b2ae35;
        return h ^ (h >> 16);
    }

    /// <summary>Stable bucket 0..9999. For a 50/50 test: below 5000 is control.</summary>
    public static int Bucket(string experimentId, string entityId) => (int)(Murmur3($"{experimentId}:{entityId}") % 10_000);
}

public sealed record TrackedEvent(
    [property: JsonPropertyName("event_name")] string EventName,
    [property: JsonPropertyName("anonymous_id")] string? AnonymousId = null,
    [property: JsonPropertyName("user_id")] string? UserId = null,
    [property: JsonPropertyName("experiment_id")] string? ExperimentId = null,
    [property: JsonPropertyName("variant")] string? Variant = null,
    [property: JsonPropertyName("properties")] IReadOnlyDictionary<string, object>? Properties = null)
{
    [JsonPropertyName("event_id")] public Guid EventId { get; } = Guid.NewGuid();
    [JsonPropertyName("timestamp")] public DateTime Timestamp { get; } = DateTime.UtcNow;
}

/// <summary>Queues events in memory and sends them in batches from a background service.</summary>
public sealed class SplitStreamClient(IHttpClientFactory http, ILogger<SplitStreamClient> logger) : BackgroundService
{
    public const string HttpClientName = "splitstream";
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
            if (batch.Count > 0) logger.LogWarning("SplitStream unreachable at shutdown, events lost");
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

public static class SplitStreamExtensions
{
    public static IServiceCollection AddSplitStream(this IServiceCollection services, Uri url, string apiKey)
    {
        services.AddHttpClient(SplitStreamClient.HttpClientName, c =>
        {
            c.BaseAddress = url;
            c.Timeout = TimeSpan.FromSeconds(10);
            c.DefaultRequestHeaders.Add("X-API-Key", apiKey);
        });
        services.AddSingleton<SplitStreamClient>();
        return services.AddHostedService(p => p.GetRequiredService<SplitStreamClient>());
    }
}
