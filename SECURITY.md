# Security

Do not commit API keys, tokens, private conversation data or environment files.

If you discover a vulnerability, do not post exploit details or credentials in a public issue. Contact the repository owner privately or use GitHub's private vulnerability reporting if enabled.

Hosted access is protected by a server-side shared instance password; use a random password of at least 24 characters, HTTPS on remote hosts, and a private password manager. Missing or short passwords fail closed for remote hosting. Local development without a password requires a loopback bind, peer and Host; do not expose this mode through a reverse proxy or tunnel. The shared password is for trusted users only, and in-memory limits are process-wide. Add edge rate limits, stronger per-user controls and provider budget limits before broad public usage. Keep API keys and private data out of source control; enable GitHub secret scanning and push protection. Verify Supabase row-level policies and live account behavior before relying on account sync.
