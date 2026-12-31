# Sprich mobile release

The installable web app is designed to run on a self-hosted HTTPS deployment with standalone launch, PNG icons, safe-area spacing, touch-sized controls, mixed German/English audio and stalled microphone recovery. This is not an App Store binary. Voice requires internet. Only the offline notice is cached by the service worker. Home Screen storage may differ from browser storage: export/import provides a migration path.

## Remaining App Store work
1. Owner enrolment in the Apple Developer Program and selection of signing team and bundle ID. No payment or agreement has been made.
2. Native iOS client built with macOS/Xcode, native AVAudioSession recording/playback and interruptions, local history, vocabulary review and native sharing. A web-only wrapper is not assumed to satisfy review guideline 4.2.
3. Keep Gemini credentials on the Flask server. Before broad distribution add per-user abuse controls and establish an API budget.
4. Verify account sync and account deletion if accounts are offered. Provide explicit consent for Google speech processing and owner-approved privacy/support pages and retention details.
5. Add microphone purpose text, privacy declarations and required privacy manifest. Pause recording when the app leaves the foreground.
6. Test real iPhones: 20 alternating voice turns, mixed-language speech, headsets, incoming calls, screen lock, network loss, TTS failure, saved sessions, text scaling and VoiceOver.
7. Sign/archive, upload to App Store Connect, test with TestFlight, prepare actual screenshots and privacy answers, then submit for Apple review. Approval is not guaranteed.

References: https://developer.apple.com/app-store/review/guidelines/ and https://developer.apple.com/help/account/membership/program-enrollment
