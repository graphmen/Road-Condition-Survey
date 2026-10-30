---
apply: always
---

# Clean code

Follow `.aiassistant/rules/project.md`.

- Read the surrounding module before adding a helper. `components/helpers.ts` and `app/api/roads/route.ts` already own status, category, and record shape.
- Prefer the existing category and table names. Do not rename `culvet_serviceability` or `survey_shelvets` to a "corrected" spelling. GeoServer and the database use those names.
- Do not leave a second code path that still draws GeoJSON on the map or still calls the hosted Supabase project.
- Remove a temporary script you added for a one-off fix. Do not remove `data/roads-cache.json`. It is not served from `public/`.
- Keep edits limited to the task. Do not reformat unrelated panels.
- Reuse an existing function, type, or component before writing a new one. Do not add a second version of something the project already has.
- Use specific names. Avoid `data`, `item`, `temp`, or `utils` when a clearer name exists.
- Fix type errors properly. Do not add `any`, `@ts-ignore`, or a cast just to silence one.
- Handle errors on purpose. Do not leave an empty `catch`. Log enough to debug without logging secrets or photos.
- Do not add a dependency when the project or the platform already does the job.
- Before finishing, remove unused imports, dead code, commented-out code, and the `console.log` calls you added.
