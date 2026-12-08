# Retain

- [Chrome extension](retain/README.md) · Load the `retain/` folder as an unpacked extension for development.
- Android app · Run `./retain-android/build.sh` with the Android SDK and JDK installed to build the development APK. Use `ANDROID_SDK_ROOT` to specify your SDK location.

## Chrome releases

Increment `version` in `retain/manifest.json` as part of each Chrome extension update. Open a pull request against `main`. After the merge, the release workflow packages the committed Chrome source and publishes `Retain-<version>.zip` to [GitHub Releases](https://github.com/nanduoop/retain/releases). The ZIP contains `manifest.json` at its root. A version that already has a release is skipped.

Retain checks public GitHub releases twice a day. With a browser that supports folder access, click **Update now** when a newer build is available. The first time, use the browser's folder picker to select the exact unpacked `retain` folder it already loads. Retain checks the release digest, updates that folder, and reloads itself. If browser file permissions are revoked, select the folder again. No GitHub account or token is required.

In browsers without folder access, including Brave with its default settings, Retain offers a direct ZIP download. The same ZIP works for a first install and for manual updates. Extract it, open your browser's Extensions page, enable Developer mode, and choose **Load unpacked**. If the extension is already loaded, replace its files in the same folder and click **Reload**.

Android releases use separate tags and a release-signed Android App Bundle for Google Play. Store submissions are managed through their publisher dashboards.
