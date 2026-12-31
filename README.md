# Sprich mit mir

An open-source, self-hostable AI conversation partner for practicing spoken German at A2.2, B1 and B2. It helps learners practice real-life conversations, discover useful vocabulary and receive contextual grammar feedback.

## Features

- Typed conversation and hands-free voice sessions.
- German speech recognition (browser-native when available, with Gemini audio fallback).
- German voice playback using device voices, with optional Gemini TTS fallback.
- Sentence-level grammar feedback with English explanations; transcription remains separate from correction.
- Tap words for contextual meanings, articles, plurals, pronunciation and attributed Wiktionary definitions.
- Local conversation history, export/import, optional Supabase email sign-in and cross-device sync.
- Responsive, installable web app with Docker deployment support.

## Quick start

Requirements: Python 3.10+ and a Gemini API key with access to a model that supports text, audio and structured JSON. No ChatGPT subscription is needed to run the app.

```bash
python -m venv .venv
# macOS/Linux
source .venv/bin/activate
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
python -m pip install -r requirements.txt
```

Set `GEMINI_API_KEY` in your local environment without committing it to Git. In Bash:

```bash
read -rsp 'Gemini key: ' GEMINI_API_KEY
export GEMINI_API_KEY
python app.py
```

For PowerShell 7:

```powershell
$env:GEMINI_API_KEY = Read-Host 'Gemini key' -MaskInput
python app.py
```

Open http://localhost:8080. Grant microphone permission to use voice. HTTPS is required for microphone access on remote deployments.

## Configuration

| Environment variable | Purpose |
| --- | --- |
| GEMINI_API_KEY | Required for AI chat, transcription, glossary and cloud speech |
| GEMINI_MODEL | Override the configured text/audio model if unavailable |
| GEMINI_TTS_MODEL | Optional cloud speech model override |
| SUPABASE_URL | Optional Supabase project HTTPS URL |
| SUPABASE_ANON_KEY | Optional Supabase public anon/publishable key |
| SPRICH_ACCESS_PASSWORD | Required for remote hosting or Docker; use a random password of at least 24 characters, stored only on the server |
| HOST | Defaults to 127.0.0.1 |
| PORT | Defaults to 8080 |

Google's model availability, quotas and billing depend on the account and may change. Check your provider dashboard before deployment. See [account setup](ACCOUNT_SETUP.md) for optional Supabase configuration.

## Self-hosting

A Dockerfile is included. Build with `docker build -t sprich .`. For local Docker testing, generate and save a random access password in your password manager (at least 24 characters), then enter it locally without echoing and pass it from your environment along with your Gemini key:

```bash
read -rsp 'Instance password: ' SPRICH_ACCESS_PASSWORD
export SPRICH_ACCESS_PASSWORD
docker run --rm -p 127.0.0.1:8080:8080 -e GEMINI_API_KEY -e SPRICH_ACCESS_PASSWORD sprich
```

Open the app and enter the username `sprich` and your privately stored access password when prompted. Keep the password in a password manager. On remote hosts, set both environment variables using the hosting platform's secret settings, configure `HOST=0.0.0.0`, use an HTTPS-only endpoint and set the health check path to `/health`. Never transmit Basic authentication credentials over unencrypted HTTP outside your own local computer. Do not expose a loopback-mode instance through a proxy or tunnel. GitHub Pages alone cannot run the Python backend.

**The hosted instance is now private by default.** Without a sufficiently long access password, a nonlocal deployment rejects requests before they reach the AI or account endpoints. A shared password is suitable for the owner and trusted testers, not mass public distribution. Existing in-memory limits are process-wide; add edge rate limits, per-user authentication and provider-side usage or spending controls before broader hosting. Optional Supabase account sync is separate from the shared instance password. Configure the password before upgrading an existing deployment.

## Privacy and limitations

Typed conversation and recorded audio are sent through the server to Google for processing when using AI features. Text and feedback may be stored locally in the browser or, if configured, in Supabase; audio is not stored in local conversation history. Consult your AI and storage providers' privacy and retention terms. Browser localStorage is not encrypted by the app; do not save sensitive conversations, especially on shared computers. Clear browser storage when finished, or remove saved conversations individually. Avoid sharing sensitive information.

AI feedback and transcription can be incorrect; this is a practice tool, not a certified CEFR assessment. Voice behavior varies by browser, language packs and microphone permissions. Real-device microphone testing and live provider integration are still needed.

## Development and testing

```bash
python -m unittest -q test_app.py test_accounts.py
node --check static/app.js
node test_frontend.cjs
```

Tests mock external AI and account services. They do not prove live provider access. See [CONTRIBUTING.md](CONTRIBUTING.md) for contribution guidelines.

## Project structure

- `app.py` — Flask API, Gemini integration, dictionary endpoints.
- `accounts.py`, `account_schema.sql` — optional account storage.
- `prompt.txt` — conversation and correction instructions.
- `static/` — browser interface, speech handling and local storage.
- `test_*.py`, `test_frontend.cjs` — automated checks.

## License and attribution

The source code is offered under the [MIT License](LICENSE). Wiktionary definitions are attributed and linked in the app and remain subject to their own CC BY-SA license; external AI services and dependencies are governed by their respective terms.
