# Keep sources in per-country folders, using the IN and DE codes of lawyer onboarding

Sources move from `sources/<area>/` to `sources/in/<area>/`, and every source, **area of law** and prompt carries its **country** as IN or DE. This reuses the country codes that lawyer onboarding already uses, so one vocabulary covers both, and Germany (V3) can be added as configuration and content rather than a rewrite. The move is safe because verification keys on the source id and the text, not the path, so moving files does not reset any review.
