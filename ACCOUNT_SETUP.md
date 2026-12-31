
# Account activation
The site works in guest mode until SUPABASE_URL and SUPABASE_ANON_KEY are configured. The sign-in control stays hidden until both exist. Account support is implemented but requires a connected Supabase project and live integration validation before being described as available.

1. Create a free Supabase project in an EU region.
2. Apply account_schema.sql once using a migration. Row-level security restricts rows to auth.uid(); no service-role key is used by the app.
3. Enable email OTP authentication. Set the Magic Link email template to show the verification token using {{ .Token }}. Set the site URL to your own HTTPS deployment URL. Review Supabase email delivery limits; its default sender may require verified team recipients, so configure an authorized SMTP provider for broader signups.
4. Merge SUPABASE_URL and the public anon/publishable key as SUPABASE_ANON_KEY into Render environment variables. Never commit credentials.
5. Test email delivery with the owner's address, cookie persistence, token refresh, two-account row isolation, cross-device restoration, conflict preservation, signout, and guest-history retention.
6. Free Supabase projects can pause after inactivity; the UI retains a device copy and reports sync problems.

Sessions use Secure/HttpOnly/SameSite cookies, with a renewable refresh cookie lasting up to 90 days. Signing out removes the account cache from this device and revokes the current session. The microphone never starts on page restore. Only text and feedback sync. Up to 20 chats/200 messages each are retained; recent 60 messages plus earlier correction notes supply learning context.
