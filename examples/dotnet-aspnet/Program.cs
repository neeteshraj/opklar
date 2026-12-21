// The orders service of the example shop. Placing an order checks the product and reserves stock with the
// catalog (Python), then charges the card through payments (Java). Traces, metrics and logs go out over OTLP;
// where to, and with which key, come from the standard OTEL_EXPORTER_OTLP_* variables.
using System.Diagnostics;
using System.Diagnostics.Metrics;
using System.Text.Json;
using Oriel;
using OpenTelemetry.Logs;
using OpenTelemetry.Metrics;
using OpenTelemetry.Resources;
using OpenTelemetry.Trace;

var builder = WebApplication.CreateBuilder(args);
var url = builder.Configuration["ORIEL_URL"];
builder.Services.AddOriel(new Uri(url ?? "http://localhost:8080"), builder.Configuration["ORIEL_API_KEY"] ?? "dev-ingest-key");

builder.Services.AddOpenTelemetry()
    .ConfigureResource(r => r.AddService(builder.Configuration["OTEL_SERVICE_NAME"] ?? "orders"))
    .WithTracing(t => t.AddAspNetCoreInstrumentation().AddHttpClientInstrumentation().AddSource("orders").AddOtlpExporter())
    .WithMetrics(m => m.AddAspNetCoreInstrumentation().AddHttpClientInstrumentation().AddMeter("orders").AddOtlpExporter())
    // Formatted messages ("order ord_1 placed..."), with the template's values as attributes too.
    .WithLogging(l => l.AddOtlpExporter(), o => o.IncludeFormattedMessage = true);
builder.Services.AddHttpClient("catalog", c => c.BaseAddress = new Uri(builder.Configuration["CATALOG_URL"] ?? "http://localhost:8000"));
builder.Services.AddHttpClient("payments", c => c.BaseAddress = new Uri(builder.Configuration["PAYMENTS_URL"] ?? "http://localhost:8081"));
var app = builder.Build();

var meter = new Meter("orders");
var placed = meter.CreateCounter<long>("orders.placed", description: "Orders, by outcome");
var value = meter.CreateHistogram<double>("orders.value", unit: "USD", description: "Value of each placed order");
var source = new ActivitySource("orders");

app.MapPost("/orders", async (OrderRequest req, IHttpClientFactory http, OrielClient oriel, ILogger<Program> log) =>
{
    var catalog = http.CreateClient("catalog");
    var product = await catalog.GetFromJsonAsync<Product>($"/products/{req.ProductId}").ContinueWith(t => t.IsCompletedSuccessfully ? t.Result : null);
    if (product is null)
    {
        placed.Add(1, new KeyValuePair<string, object?>("outcome", "unknown_product"));
        return Results.NotFound(new { error = "no such product" });
    }

    var reserved = await catalog.PostAsJsonAsync("/stock/reserve", new { product_id = req.ProductId, quantity = req.Quantity });
    if (!reserved.IsSuccessStatusCode)
    {
        log.LogWarning("could not reserve {Quantity} of {Product}: {Status}", req.Quantity, req.ProductId, (int)reserved.StatusCode);
        placed.Add(1, new KeyValuePair<string, object?>("outcome", "no_stock"));
        return Results.StatusCode((int)reserved.StatusCode);
    }

    var amount = product.Price * req.Quantity;
    var charge = await http.CreateClient("payments").PostAsJsonAsync("/charges", new { amount, customer = req.Customer, currency = "USD" });
    if (!charge.IsSuccessStatusCode)
    {
        var reason = await charge.Content.ReadAsStringAsync();
        log.LogError("payment failed for {Customer}: {Reason}", req.Customer, reason);
        placed.Add(1, new KeyValuePair<string, object?>("outcome", "payment_failed"));
        return Results.Json(new { error = "payment failed" }, statusCode: (int)charge.StatusCode);
    }

    // Writing the order: a span of our own, for the time spent in the orders database.
    var orderId = $"ord_{Guid.NewGuid():N}"[..16];
    using (var write = source.StartActivity("INSERT orders", ActivityKind.Client))
    {
        write?.SetTag("db.system.name", "postgresql").SetTag("db.collection.name", "orders").SetTag("server.address", "orders-db");
        await Task.Delay(Random.Shared.Next(3, 15));
    }
    placed.Add(1, new KeyValuePair<string, object?>("outcome", "placed"));
    value.Record(amount);
    log.LogInformation("order {OrderId} placed: {Quantity} x {Product} for {Amount}", orderId, req.Quantity, product.Name, amount);
    // A product event too: what the business cares about, beside the telemetry.
    oriel.Track(new TrackedEvent("order_placed", req.Customer, Properties: new Dictionary<string, object> { ["order_id"] = orderId, ["amount"] = amount, ["product_id"] = req.ProductId }));
    return Results.Created($"/orders/{orderId}", new { order_id = orderId, amount });
});

app.MapGet("/pricing", (string anonymousId, OrielClient client) =>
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
        app.Services.GetRequiredService<OrielClient>().Track(
            new TrackedEvent("example_dotnet", "example", Properties: new Dictionary<string, object> { ["ok"] = true }));
        await app.StopAsync();
    }
    return;
}
app.Run();

record OrderRequest(
    [property: System.Text.Json.Serialization.JsonPropertyName("product_id")] string ProductId,
    [property: System.Text.Json.Serialization.JsonPropertyName("quantity")] int Quantity,
    [property: System.Text.Json.Serialization.JsonPropertyName("customer")] string Customer);
record Product(string Id, string Name, double Price);
