#!/bin/bash
# Gets a GitHub Actions Mac ready to sign and notarize: puts the Developer ID certificate in a
# temporary keychain and passes SIGN_IDENTITY and NOTARY_* on to scripts/build-mac-app.sh.
# With none of the secrets set it does nothing, and the build is ad-hoc signed.
set -euo pipefail
NAMES=(MACOS_CERTIFICATE_P12 MACOS_CERTIFICATE_PASSWORD NOTARY_KEY_P8 NOTARY_KEY_ID NOTARY_ISSUER_ID)
missing=()
for n in "${NAMES[@]}"; do [[ -n "${!n:-}" ]] || missing+=("$n"); done
if [[ ${#missing[@]} -eq ${#NAMES[@]} ]]; then
  echo "::warning::Signing secrets not set, so this build is ad-hoc signed and not notarized. See RELEASING.md."
  exit 0
elif [[ ${#missing[@]} -gt 0 ]]; then
  echo "::error::Signing secrets missing: ${missing[*]}"
  exit 1
fi

umask 077
KEYCHAIN="$RUNNER_TEMP/signing.keychain-db"
KEYCHAIN_PASSWORD="$(uuidgen)"
P12="$RUNNER_TEMP/certificate.p12"
trap 'rm -f "$P12"' EXIT
printf '%s' "$MACOS_CERTIFICATE_P12" | base64 -D > "$P12" || { echo "::error::MACOS_CERTIFICATE_P12 isn't base64."; exit 1; }

security create-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
security set-keychain-settings -lut 21600 "$KEYCHAIN"
security unlock-keychain -p "$KEYCHAIN_PASSWORD" "$KEYCHAIN"
security import "$P12" -k "$KEYCHAIN" -P "$MACOS_CERTIFICATE_PASSWORD" -T /usr/bin/codesign \
  || { echo "::error::Couldn't open the certificate. Check MACOS_CERTIFICATE_P12 and MACOS_CERTIFICATE_PASSWORD."; exit 1; }
# An exported .p12 often leaves out Apple's intermediate certificate, which signing needs.
curl -fsSL https://www.apple.com/certificateauthority/DeveloperIDG2CA.cer -o "$RUNNER_TEMP/DeveloperIDG2CA.cer"
security import "$RUNNER_TEMP/DeveloperIDG2CA.cer" -k "$KEYCHAIN" || true # already there is fine
security set-key-partition-list -S apple-tool:,apple: -s -k "$KEYCHAIN_PASSWORD" "$KEYCHAIN" >/dev/null
security list-keychains -d user -s "$KEYCHAIN" login.keychain-db

IDENTITY="$(security find-identity -v -p codesigning "$KEYCHAIN" | sed -n 's/.*"\(Developer ID Application: .*\)".*/\1/p' | head -n 1)"
if [[ -z "$IDENTITY" ]]; then
  # Say what the .p12 does hold: the kind of certificate only, because the rest can be an email address.
  echo "Certificates with a private key in the .p12:"
  security find-identity -p codesigning "$KEYCHAIN" | sed -n -E 's/.*"([^":]*)[^"]*"( \(.*\))?.*/  \1\2/p' | sort -u
  echo "Issued by:"
  security find-certificate -a -p "$KEYCHAIN" | awk -v d="$RUNNER_TEMP" '/BEGIN/{n++} {print > (d "/cert-" n ".pem")}'
  for c in "$RUNNER_TEMP"/cert-*.pem; do openssl x509 -in "$c" -noout -issuer -enddate; rm -f "$c"; done
  echo "::error::The .p12 has no valid Developer ID Application certificate with its private key. The log lists what it has."
  exit 1
fi

printf '%s\n' "$NOTARY_KEY_P8" > "$RUNNER_TEMP/notary.p8"
{
  echo "SIGN_IDENTITY=$IDENTITY"
  echo "NOTARY_KEY=$RUNNER_TEMP/notary.p8"
  echo "NOTARY_KEY_ID=$NOTARY_KEY_ID"
  echo "NOTARY_ISSUER=$NOTARY_ISSUER_ID"
} >> "$GITHUB_ENV"
echo "Signing as $IDENTITY"
