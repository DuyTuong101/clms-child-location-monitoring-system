# Use SQLite-backed parent sessions for Demo 1

Demo 1 runs a single backend instance with a persistent volume. Store parents, child profiles, and revocable parent sessions in SQLite so the team can run the backend without a separate database service and retain demo data after restart. The website and API share an HTTPS origin, and the browser holds an opaque session cookie while the database holds its digest, so signing out revokes a captured copy immediately for subsequent requests.
