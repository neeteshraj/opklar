// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "Oriel",
    platforms: [.iOS(.v16), .macOS(.v13)],
    products: [.library(name: "Oriel", targets: ["Oriel"])],
    targets: [
        .target(name: "Oriel"),
        .executableTarget(name: "verify", dependencies: ["Oriel"]),
        // Stands in for the app in the example shop: drives traffic through the gateway.
        .executableTarget(name: "shopper", dependencies: ["Oriel"]),
    ]
)
