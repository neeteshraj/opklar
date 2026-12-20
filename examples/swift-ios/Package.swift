// swift-tools-version: 6.0
import PackageDescription

let package = Package(
    name: "SplitStream",
    platforms: [.iOS(.v16), .macOS(.v13)],
    products: [.library(name: "SplitStream", targets: ["SplitStream"])],
    targets: [
        .target(name: "SplitStream"),
        .executableTarget(name: "verify", dependencies: ["SplitStream"]),
    ]
)
