// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "Opklar",
    platforms: [.iOS(.v16), .macOS(.v13)],
    products: [.library(name: "Opklar", targets: ["Opklar"])],
    targets: [
        .target(name: "Opklar"),
        // Stands in for the app in the example shop: drives traffic through the gateway.
        .executableTarget(name: "shopper", dependencies: ["Opklar"]),
    ]
)
