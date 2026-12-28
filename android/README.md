# Android app (APK)

The Android app is a Trusted Web Activity: a small Android shell that opens
https://copramonitoring.pages.dev full screen, with no browser bar. It runs the
same web app, so every update to the site reaches it with no new APK.

- Built by `.github/workflows/android.yml` with Bubblewrap (free, by Google),
  on every push to main that changes `android/`, and by hand from the Actions tab.
- Signed with the key in the repository secrets `ANDROID_KEYSTORE_B64` (the
  keystore file, base64) and `ANDROID_KEYSTORE_PASSWORD`. The key never goes in
  the repository. Keep a copy of the keystore file somewhere safe: without the
  same key, a new APK can't update an installed one (it has to be uninstalled first).
- Without those secrets the workflow still builds with a throwaway key, to show
  the build works, and publishes nothing.
- With them, it publishes `copra.apk` and `assetlinks.json` to the GitHub release
  `android-latest`, then starts the Deploy workflow, which copies them to
  `/copra.apk` and `/.well-known/assetlinks.json` on the live site. assetlinks.json
  is what lets Android open the site without the browser bar.

## Setting the key once (Jomz, on your computer)

```sh
read -rsp "Pick a long password for the Android key: " P; echo
keytool -genkeypair -keystore copra.keystore -alias copra -keyalg RSA -keysize 2048 \
  -validity 10000 -dname "CN=Copra" -storepass "$P" -keypass "$P"
base64 < copra.keystore | tr -d '\n' | gh secret set ANDROID_KEYSTORE_B64 -R jjorge1999/copramonitoring
printf '%s' "$P" | gh secret set ANDROID_KEYSTORE_PASSWORD -R jjorge1999/copramonitoring
```

Then keep `copra.keystore` and the password somewhere safe (a password manager),
and run the "Android app" workflow from the Actions tab once.
