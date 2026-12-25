/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

/** This build's id (vite.config.ts): the device copy of the app's answers is only read by the build that wrote it. */
declare const __BUILD_ID__: string

// Safari's native switch (shared/ui/HapticInput.tsx): an attribute React's types don't know yet.
declare namespace React {
  interface InputHTMLAttributes<T> { switch?: '' }
}
