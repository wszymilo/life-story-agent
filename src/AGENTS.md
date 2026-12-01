# Frontend AGENTS

React 18 PWA for the Life Story Preservation Agent. TypeScript strict, Vite 6, Tailwind
3.4, i18next, and Firebase Auth. Tests use Vitest and React Testing Library.

## Layout

- `src/screens/`: route-level screens.
- `src/components/`: reusable UI and feature components.
- `src/hooks/`: stateful logic and side effects.
- `src/services/`: API calls and Firebase wrappers.
- `src/context/`: React Context providers.
- `src/lib/`: framework-free helpers for crypto, dates, errors, and the key store.
- `src/i18n/`: i18next setup and `locales/pl.json`, `locales/en.json`.
- `src/test/`: shared mocks and test setup.

## Components

- Function components with named exports.
- Declare props with an explicit `interface`.
- Use `ScreenLayout` for screens.
- Keep side effects in hooks, not in render bodies.
- No global state library; use Context plus local state.

## Accessibility

- Minimum 18px text (`text-lg` or larger).
- Minimum 48x48px touch targets (`min-h-12`, `py-3`, large buttons).
- Use `aria-live` for status and errors.
- Label dialogs with `aria-labelledby` and `aria-describedby`.
- Icon-only controls need `aria-label`.
- Keep flows to 2-3 taps. Handle "I don't remember" without pressure.

## Language and i18n

- Never hardcode user-facing strings.
- Add every key to both `pl.json` and `en.json`.
- Polish is the fallback language.
- Use warm, plain, patient wording. Faith topics are sensitive.

## API calls

- Use `services/api.ts` (`fetchApi`, `fetchJson`) for auth headers and error decoding.
- Use `extractErrorMessage` for user-facing error text.
- Keep API URLs relative (`/api/...`); Vite proxies to the backend in development.

## Encryption

- Persisted Storyteller text is encrypted in the browser with AES-256-GCM through
  `lib/crypto.ts`.
- The key comes from `lib/keyStore.ts` and never goes to the backend.
- Never persist or log plaintext Story text.
- Meta-story generation uses the Dance Flow: decrypt, send plaintext for AI work,
  receive, encrypt, and store.

## Audio

- Record with MediaRecorder as webm.
- Stop tracks and clear intervals on unmount.
- Upload through the existing services.

## Tests

- Run `npm run test:run` for CI or `npm test` in watch mode.
- Use Vitest and React Testing Library.
- Test user-visible behaviour, not implementation details.
- Reuse the mocks in `src/test/`: `mocks.ts`, `fetch-mock.ts`, `mediaRecorder.ts`, and
  `mediaDevices.ts`.
- Add a regression test for every bug fix.

## Quality

```bash
npm run lint
npm run typecheck
npm run test:run
npm run build
```

## Gotchas

- `vite.config.ts` proxies `/api/*` to `http://localhost:8000`.
- The dev server runs on `http://localhost:5173`; HTTPS certs are used when present in
  `certs/`.
- The PWA is manifest-only. There is no service worker and no offline cache.
- Firebase config comes from `VITE_FIREBASE_*` environment variables.
