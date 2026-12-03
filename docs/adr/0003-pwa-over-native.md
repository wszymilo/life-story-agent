# PWA over a native app

The app targets an elderly Android user but ships as a Progressive Web App so there is one codebase, no app-store approval, and instant updates, while the MediaRecorder API covers audio capture. The trade-off accepted is limited offline capability and no push notifications, both out of scope for v1.

## Considered Options

- **Native Android app**: rejected for the extra build, store, and release overhead versus the features actually needed.
