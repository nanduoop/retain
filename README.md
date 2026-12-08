# Retain

- [Chrome extension](retain/README.md) · Load the `retain/` folder as an unpacked extension for development.
- Android app · Run `./retain-android/build.sh` with the Android SDK and JDK installed to build the development APK. Use `ANDROID_SDK_ROOT` to specify your SDK location.

## Chrome releases

Increment `version` in `retain/manifest.json` as part of each Chrome extension update. Open a pull request against `main`. After the merge, the release workflow packages the committed Chrome source and publishes `Retain-<version>.zip` to [GitHub Releases](https://github.com/nanduoop/retain/releases). The ZIP contains `manifest.json` at its root. A version that already has a release is skipped.

To enable update prompts, open **Retain Settings → Extension updates** and connect a fine-grained GitHub token for `nanduoop/retain` with **Contents: Read-only**. Retain keeps the credential in its extension storage, checks the repository twice a day, and shows a badge and an update link when a newer Chrome ZIP is available. Download the ZIP from GitHub, extract it over the same unpacked extension folder, and reload Retain on your browser’s Extensions page.

Android releases use separate tags and a release-signed Android App Bundle for Google Play. Store submissions are managed through their publisher dashboards.
