# Resident production builds

Run these from this project directory. Release builds enable Flutter's release compiler and Android R8 code/resource shrinking. The commands also obfuscate Dart symbols; keep the generated symbol files private and retain them for every published build so crash stacks can be de-obfuscated.

## Android App Bundle (Google Play)

```sh
flutter build appbundle --release --obfuscate --split-debug-info=build/symbols/android
```

The upload bundle is under `build/app/outputs/bundle/release/`. Configure a private release keystore before publishing; the checked-in Gradle setup currently uses the debug key and is only suitable for local release-build testing.

## Android APKs (smaller per-device downloads)

```sh
flutter build apk --release --obfuscate --split-debug-info=build/symbols/android --split-per-abi
```

This creates separate APKs for supported CPU architectures instead of one APK containing every native architecture. Use the App Bundle command for Play Store distribution.

## iOS

```sh
flutter build ipa --release --obfuscate --split-debug-info=build/symbols/ios
```

## Release checks

- Test the release build on real devices, especially login, push notifications, background location/alerts, and map screens. Shrinking can expose plugin reflection/keep-rule issues that debug builds do not show.
- Keep `build/symbols/` and Android's generated `mapping.txt` for each app version. Do not ship or commit these files with the app; they are needed to decode production crash reports.
- Obfuscation renames Dart symbols and raises the effort required to inspect Dart code. It does not encrypt the app or hide API endpoints, assets, or native/plugin code. Keep secrets on the backend.
