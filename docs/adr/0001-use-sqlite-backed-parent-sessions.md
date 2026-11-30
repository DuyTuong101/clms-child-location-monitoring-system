# Use SQLite-backed parent sessions for Demo 1

Demo 1 runs a single backend instance on the same machine as the website. A local SQLite file preserves parents, child profiles, and revocable parent sessions across backend restarts. The website and API share a `localhost` origin. The browser holds an opaque session cookie and SQLite holds its digest, so signing out revokes a captured copy immediately for subsequent requests.
