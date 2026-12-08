# Retain

- [Chrome extension](retain/README.md) · Load the `retain/` folder as an unpacked extension for development.
- Android app · Run `./retain-android/build.sh` with the Android SDK and JDK installed to build the development APK. Use `ANDROID_SDK_ROOT` to specify your SDK location. The script prints the final APK path.

Use this repository for changes to either app. Open a pull request against `main` for each update. Tag releases with the app name and version, such as `chrome-v0.11.3`, and attach the installable package in GitHub Releases.

To package a committed Chrome version with `manifest.json` at the root of the ZIP, run the following from the repository root. Replace the version with the one in `retain/manifest.json`.

```sh
git archive --format=zip --output=Retain-0.11.3.zip HEAD:retain
```

Chrome Web Store and Google Play submissions are managed through their publisher dashboards. For Android distribution through Google Play, use a release-signed Android App Bundle and configure Play App Signing.
