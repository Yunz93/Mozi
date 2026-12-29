#!/bin/bash
# 只签名已核验的正式版副本，所有凭据仅在当前托管任务内使用。
set -euo pipefail
umask 077
[[ "$GITHUB_REPOSITORY" == Yunz93/Mozi && "$GITHUB_REF" == refs/heads/main ]] || exit 1
[[ "$TRUSTED_RUNNER" == github-hosted && "$VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || exit 1
base="Mozi_${VERSION}_aarch64"
work=$(mktemp -d "$RUNNER_TEMP/mozi.XXXXXXXX")
kc="$work/mozi.keychain-db"
out="$GITHUB_WORKSPACE/signed"
entitlements="$GITHUB_WORKSPACE/src-tauri/entitlements.plist"
cd "$work"
cleanup() {
  security default-keychain -d user -s "$HOME/Library/Keychains/login.keychain-db" || true
  security delete-keychain "$kc" || true
  rm -f "$work/cert.p12" "$work/api.p8"
}
trap cleanup EXIT
printf '%s' "$P12" | base64 -D > cert.p12
printf '%s' "$P8" | base64 -D > api.p8
unset P12 P8
password=$(openssl rand -hex 32)
security create-keychain -p "$password" "$kc"
security set-keychain-settings -lut 7200 "$kc"
security unlock-keychain -p "$password" "$kc"
security list-keychains -d user -s "$kc" "$HOME/Library/Keychains/login.keychain-db"
security default-keychain -d user -s "$kc"
security import cert.p12 -P "$P12_PASSWORD" -k "$kc" -T /usr/bin/codesign
unset P12_PASSWORD
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$password" "$kc" >/dev/null
identity=$(security find-identity -v -p codesigning "$kc" |
  awk '/"Developer ID Application: .*\(NJJXASUWWK\)"/ {print $2}')
[[ "$identity" =~ ^[a-fA-F0-9]{40}$ ]] || exit 1
xcrun notarytool store-credentials mozi --key api.p8 --key-id "$KEY_ID" --issuer "$ISSUER"
rm -f cert.p12 api.p8
notarize() {
  local input="$1" target="$2" result status
  shift 2
  result=$(xcrun notarytool submit "$input" --keychain-profile mozi --wait --timeout 40m --output-format json)
  status=$(plutil -extract status raw - <<< "$result")
  echo "Apple 公证 $(plutil -extract id raw - <<< "$result") · $status"
  [[ "$status" == Accepted ]] || return 1
  xcrun stapler staple "$target"
  xcrun stapler validate "$target"
  codesign --verify --deep --strict "$target"
  spctl --assess --verbose=2 "$@" "$target" 2>&1 | tee assessment
  grep -Fxq 'source=Notarized Developer ID' assessment
}
mkdir image "$out"
tar -xzf "$GITHUB_WORKSPACE/source/$base.app.tar.gz" -C image
app="image/墨知.app"
info="$app/Contents/Info.plist"
[[ -d "$app" && ! -L "$app" && $(ls -A image) == 墨知.app ]] || exit 1
[[ -z $(find "$app" -type l -print -quit) ]] || exit 1
[[ $(plutil -extract CFBundleIdentifier raw "$info") == com.bxyz.markdown-press ]] || exit 1
[[ $(plutil -extract CFBundleShortVersionString raw "$info") == "$VERSION" ]] || exit 1
lipo "$app/Contents/MacOS/app" -verify_arch arm64
codesign --verify --strict --deep "$app"
codesign --force --sign "$identity" --timestamp --options runtime --entitlements "$entitlements" "$app"
codesign --verify --deep --strict -R='anchor apple generic and certificate leaf[subject.OU] = "NJJXASUWWK" and identifier "com.bxyz.markdown-press"' "$app"
ditto -c -k --keepParent "$app" Mozi.zip
notarize Mozi.zip "$app" --type execute
COPYFILE_DISABLE=1 tar -czf "$out/$base.app.tar.gz" -C image 墨知.app
ln -s /Applications image/Applications
dmg="$out/$base.dmg"
hdiutil create -quiet -volname 墨知 -srcfolder image -format UDZO "$dmg"
codesign --sign "$identity" --timestamp "$dmg"
notarize "$dmg" "$dmg" --type open --context context:primary-signature
hdiutil verify -quiet "$dmg"
cp "$GITHUB_WORKSPACE/source/latest.json" "$out/"
