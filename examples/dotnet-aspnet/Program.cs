using System.Text.Json;
using SplitStream;

var builder = WebApplication.CreateBuilder(args);
var url = builder.Configuration["SPLITSTREAM_URL"];
builder.Services.AddSplitStream(new Uri(url ?? "http://localhost:8080"), builder.Configuration["SPLITSTREAM_API_KEY"] ?? "dev-ingest-key");
var app = builder.Build();

app.MapGet("/pricing", (string anonymousId, SplitStreamClient client) =>
{
    var variant = Bucketing.Bucket("exp_pricing_v2", anonymousId) < 5000 ? "control" : "variant_b";
    client.Track(new TrackedEvent("$exposure", anonymousId, ExperimentId: "exp_pricing_v2", Variant: variant));
    return new { variant };
});

// dotnet run -- --verify ../../contracts/bucketing-vectors.json
if (args is ["--verify", var path])
{
    using var doc = JsonDocument.Parse(File.ReadAllText(path));
    var vectors = doc.RootElement.GetProperty("vectors").EnumerateArray().ToList();
    foreach (var v in vectors)
    {
        var (exp, id) = (v.GetProperty("experiment_id").GetString()!, v.GetProperty("entity_id").GetString()!);
        if (Bucketing.Murmur3($"{exp}:{id}") != v.GetProperty("hash").GetUInt32() || Bucketing.Bucket(exp, id) != v.GetProperty("bucket").GetInt32())
            throw new InvalidOperationException($"mismatch: {v}");
    }
    Console.WriteLine($"dotnet: {vectors.Count} vectors ok");
    if (url is not null)
    {
        await app.StartAsync();
        app.Services.GetRequiredService<SplitStreamClient>().Track(
            new TrackedEvent("example_dotnet", "example", Properties: new Dictionary<string, object> { ["ok"] = true }));
        await app.StopAsync();
    }
    return;
}
app.Run();
