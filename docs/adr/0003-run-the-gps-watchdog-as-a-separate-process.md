# Run the GPS watchdog as a separate process

SR1(a) and Answer 7 of the group document require a watchdog that checks location freshness independently of the system it protects. For Demo 1, the watchdog that opens **monitoring interruption warnings** runs as its own Node process from the backend code base and shares the SQLite database through write-ahead logging. It creates warnings and sends and retries their pushes itself, so a crashed or hung backend does not silence them, and it reports a heartbeat that the backend's health check exposes.

A timer inside the backend would have been simpler to run and test, but it would fail together with the backend. A fully separate service with its own storage and notification channel matches Answer 7 more closely but is beyond the prototype. Sharing the database keeps one source of truth for monitoring state, at the cost of the watchdog stopping when the database file is unavailable.
