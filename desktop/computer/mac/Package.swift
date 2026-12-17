// swift-tools-version:5.9
// 元: Pleiad（https://github.com/OzEngineJP/pleiad、Apache-2.0、commit 8310b60）の desktop/computer/mac。Albireo 向けに変更を加えた（NOTICE を参照）。
// computer use の macOS のヘルパー（docs/specs/desktop.md）。Electron の main が子プロセスとして起こし、
// 標準入出力の JSON Lines で撮影・入力・アプリの特定を頼む。
//
// ComputerProtocol は Foundation だけで書き、Windows の Swift でも `swift build` / `swift test` が通る（JSON Lines・座標・キーの表）。
// pleiad-computer-helper の本体（ScreenCaptureKit・CGEvent・AppKit・Accessibility）は `#if canImport(AppKit)` の中だけにある。
// 配布用のユニバーサルバイナリ: swift build -c release --arch arm64 --arch x86_64
import PackageDescription
import Foundation

// ヘルパーに埋め込む Info.plist（署名の Identifier を版ごとに変えないため。Support/ の中の注記を参照）。
// リンカーの作業フォルダーに依らないよう、このファイルからの絶対パスで渡す
let helperInfoPlist = URL(fileURLWithPath: #filePath).deletingLastPathComponent()
    .appendingPathComponent("Support/pleiad-computer-helper-Info.plist").path

let package = Package(
    name: "PleiadComputerHelper",
    // SCScreenshotManager を使うため macOS 14 以上
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "pleiad-computer-helper", targets: ["pleiad-computer-helper"]),
    ],
    targets: [
        .target(name: "ComputerProtocol"),
        .executableTarget(
            name: "pleiad-computer-helper",
            dependencies: ["ComputerProtocol"],
            linkerSettings: [
                .unsafeFlags(["-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist", "-Xlinker", helperInfoPlist],
                             .when(platforms: [.macOS])),
            ]
        ),
        .testTarget(name: "ComputerProtocolTests", dependencies: ["ComputerProtocol"]),
    ],
    swiftLanguageVersions: [.v5]
)
